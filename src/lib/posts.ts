import type pg from "pg";
import { config } from "./config";
import { getConnection } from "./connections";
import { sha256 } from "./crypto";
import { db, transaction } from "./db";
import { AppError } from "./errors";
import type { Provider, Scenario } from "./linkedin/types";
import { log } from "./log";

export type PostStatus = "scheduled" | "processing" | "published" | "failed";
export type EventLevel = "info" | "success" | "warn" | "error";

export type PostRow = {
  id: string;
  workspace_id: string;
  provider: Provider;
  author_sub: string;
  content: string;
  content_hash: string;
  scheduled_at: Date;
  status: PostStatus;
  attempt_count: number;
  max_attempts: number;
  next_attempt_at: Date;
  lock_token: string | null;
  lock_expires_at: Date | null;
  send_started_at: Date | null;
  outcome_unknown: boolean;
  linkedin_post_urn: string | null;
  published_at: Date | null;
  last_error_code: string | null;
  last_error_message: string | null;
  idempotency_key: string;
  simulate_scenario: Scenario | null;
  created_at: Date;
};

export const MAX_CONTENT_LENGTH = 3000;
const MAX_PENDING_PER_WORKSPACE = 25;

export const normalizeContent = (content: string) => content.replace(/\r\n/g, "\n").trim();

/** Whitespace-insensitive, so trivial edits do not slip past duplicate checks. */
export const contentHash = (content: string) => sha256(content.normalize("NFC").replace(/\s+/g, " ").trim());

export async function addEvent(
  client: pg.Pool | pg.PoolClient,
  postId: string,
  type: string,
  level: EventLevel,
  message: string,
  data: Record<string, unknown> = {},
) {
  await client.query("INSERT INTO post_events (post_id, type, level, message, data) VALUES ($1, $2, $3, $4, $5)", [
    postId,
    type,
    level,
    message,
    JSON.stringify(data),
  ]);
}

async function findByIdempotencyKey(workspaceId: string, key: string) {
  const { rows } = await db().query<PostRow>("SELECT * FROM posts WHERE workspace_id = $1 AND idempotency_key = $2", [
    workspaceId,
    key,
  ]);
  return rows[0] ?? null;
}

async function requireUsableConnection(workspaceId: string, notBefore: Date) {
  const connection = await getConnection(workspaceId);
  if (!connection) throw new AppError(409, "NOT_CONNECTED", "Connect an account before scheduling.");
  if (connection.token_expires_at <= notBefore) {
    throw new AppError(409, "TOKEN_EXPIRES_FIRST", "Your LinkedIn access expires before then. Reconnect first.");
  }
  return connection;
}

export async function createPost(input: {
  workspaceId: string;
  content: string;
  scheduledAt: Date;
  idempotencyKey: string;
  scenario?: Scenario | null;
}): Promise<{ post: PostRow; replayed: boolean }> {
  const replay = await findByIdempotencyKey(input.workspaceId, input.idempotencyKey);
  if (replay) return { post: replay, replayed: true };

  const content = normalizeContent(input.content);
  if (!content) throw new AppError(400, "EMPTY_CONTENT", "Write something to publish.");
  if (content.length > MAX_CONTENT_LENGTH) {
    throw new AppError(400, "TOO_LONG", `Keep the post under ${MAX_CONTENT_LENGTH} characters.`);
  }
  if (input.scheduledAt.getTime() < Date.now() - 60_000) {
    throw new AppError(400, "IN_THE_PAST", "Pick a time that has not passed.");
  }
  if (input.scheduledAt.getTime() > Date.now() + 365 * 86_400_000) {
    throw new AppError(400, "TOO_FAR", "Pick a time within the next year.");
  }

  const connection = await requireUsableConnection(input.workspaceId, input.scheduledAt);
  const hash = contentHash(content);

  const { rows: counts } = await db().query<{ pending: number; recent: number }>(
    `SELECT
       count(*) FILTER (WHERE status IN ('scheduled', 'processing'))::int AS pending,
       count(*) FILTER (WHERE status = 'published' AND content_hash = $3
                          AND published_at > now() - interval '24 hours')::int AS recent
     FROM posts WHERE workspace_id = $1 AND author_sub = $2`,
    [input.workspaceId, connection.member_sub, hash],
  );
  if (counts[0]!.recent > 0) {
    throw new AppError(409, "DUPLICATE_POST", "You published this exact text in the last 24 hours.");
  }
  if (counts[0]!.pending >= MAX_PENDING_PER_WORKSPACE) {
    throw new AppError(429, "TOO_MANY_PENDING", "Too many posts are waiting. Cancel one first.");
  }

  try {
    const post = await transaction(async (client) => {
      const { rows } = await client.query<PostRow>(
        `INSERT INTO posts (workspace_id, provider, author_sub, content, content_hash, scheduled_at,
                            next_attempt_at, max_attempts, idempotency_key, simulate_scenario)
         VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9) RETURNING *`,
        [
          input.workspaceId,
          connection.provider,
          connection.member_sub,
          content,
          hash,
          input.scheduledAt,
          config.retry.maxAttempts,
          input.idempotencyKey,
          connection.provider === "simulator" ? (input.scenario ?? "success") : null,
        ],
      );
      const created = rows[0]!;
      await addEvent(client, created.id, "scheduled", "info", "Post scheduled", {
        scheduledAt: input.scheduledAt.toISOString(),
      });
      return created;
    });
    log.info("post.scheduled", { postId: post.id, scheduledAt: input.scheduledAt.toISOString() });
    return { post, replayed: false };
  } catch (error) {
    if ((error as { code?: string }).code !== "23505") throw error;
    // A concurrent copy of this same request may have won the race.
    const existing = await findByIdempotencyKey(input.workspaceId, input.idempotencyKey);
    if (existing) return { post: existing, replayed: true };
    throw new AppError(409, "DUPLICATE_POST", "This exact text is already queued or awaiting your review.");
  }
}

/** Removes a post that has not gone out: cancel a scheduled one, dismiss a failed one. */
export async function deletePost(workspaceId: string, postId: string) {
  const { rowCount } = await db().query(
    "DELETE FROM posts WHERE id = $1 AND workspace_id = $2 AND status IN ('scheduled', 'failed')",
    [postId, workspaceId],
  );
  if (!rowCount) throw new AppError(409, "NOT_CANCELLABLE", "This post can no longer be removed.");
  log.info("post.removed", { postId });
}

export async function retryPost(workspaceId: string, postId: string, confirmedNotPosted: boolean) {
  const { rows } = await db().query<PostRow>("SELECT * FROM posts WHERE id = $1 AND workspace_id = $2", [
    postId,
    workspaceId,
  ]);
  const post = rows[0];
  if (!post || post.status !== "failed") throw new AppError(409, "NOT_RETRYABLE", "Only failed posts can be retried.");
  if (post.outcome_unknown && !confirmedNotPosted) {
    throw new AppError(409, "CONFIRMATION_REQUIRED", "Check LinkedIn first, then confirm the post is not there.");
  }
  const connection = await requireUsableConnection(workspaceId, new Date());
  if (connection.member_sub !== post.author_sub) {
    throw new AppError(409, "ACCOUNT_CHANGED", "This post was written for a different account.");
  }

  try {
    await transaction(async (client) => {
      // attempt_count keeps climbing so history stays unambiguous.
      const { rowCount } = await client.query(
        `UPDATE posts SET status = 'scheduled', next_attempt_at = now(), max_attempts = attempt_count + $2,
                outcome_unknown = false, send_started_at = NULL, last_error_code = NULL,
                last_error_message = NULL, updated_at = now()
         WHERE id = $1 AND status = 'failed'`,
        [postId, config.retry.maxAttempts],
      );
      if (rowCount) await addEvent(client, postId, "manual_retry", "info", "Retry requested by you");
    });
  } catch (error) {
    if ((error as { code?: string }).code !== "23505") throw error;
    throw new AppError(409, "DUPLICATE_POST", "The same text is already queued.");
  }
  log.info("post.manual_retry", { postId });
}

/** The user checked LinkedIn and found the post: close it without re-sending. */
export async function markPublished(workspaceId: string, postId: string) {
  await transaction(async (client) => {
    const { rowCount } = await client.query(
      `UPDATE posts SET status = 'published', published_at = send_started_at, outcome_unknown = false,
              last_error_code = NULL, last_error_message = NULL, updated_at = now()
       WHERE id = $1 AND workspace_id = $2 AND status = 'failed' AND outcome_unknown`,
      [postId, workspaceId],
    );
    if (!rowCount) throw new AppError(409, "NOT_PENDING_REVIEW", "This post is not awaiting review.");
    await addEvent(client, postId, "confirmed_published", "success", "You confirmed it is live on LinkedIn");
  });
}

export type PostEvent = { type: string; level: EventLevel; message: string; created_at: Date };

export async function listPosts(workspaceId: string) {
  const { rows: posts } = await db().query<PostRow>(
    "SELECT * FROM posts WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 30",
    [workspaceId],
  );
  const { rows: events } = await db().query<PostEvent & { post_id: string }>(
    "SELECT post_id, type, level, message, created_at FROM post_events WHERE post_id = ANY($1) ORDER BY id",
    [posts.map((post) => post.id)],
  );
  const byPost = new Map<string, PostEvent[]>();
  for (const { post_id, ...event } of events) {
    byPost.set(post_id, [...(byPost.get(post_id) ?? []), event]);
  }
  return posts.map((post) => ({ post, events: byPost.get(post.id) ?? [] }));
}
