import type pg from "pg";
import { config } from "./config";
import { getConnection, isExpired, type Connection } from "./connections";
import { sha256 } from "./crypto";
import { db, transaction } from "./db";
import { AppError } from "./errors";
import { MAX_IMAGES, removeUnusedMedia, type StoredImage } from "./media";
import { PLATFORM_LABEL, type Mode, type Platform, type Scenario } from "./platforms/types";
import { log } from "./log";

export type PostStatus = "scheduled" | "processing" | "published" | "failed";
export type EventLevel = "info" | "success" | "warn" | "error";

export type PostRow = {
  id: string;
  workspace_id: string;
  platform: Platform;
  mode: Mode;
  author_id: string;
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
  remote_post_id: string | null;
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

/**
 * Whitespace-insensitive, so trivial edits do not slip past duplicate checks.
 * The pictures are part of what makes a post the same or different.
 */
export function contentHash(content: string, imageHashes: string[] = []) {
  const text = content.normalize("NFC").replace(/\s+/g, " ").trim();
  return sha256(imageHashes.length ? `${text}\n--images--\n${imageHashes.join(",")}` : text);
}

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

async function findByKeys(workspaceId: string, keys: string[]) {
  const { rows } = await db().query<PostRow>(
    "SELECT * FROM posts WHERE workspace_id = $1 AND idempotency_key = ANY($2)",
    [workspaceId, keys],
  );
  return rows;
}

async function requireUsableConnection(workspaceId: string, platform: Platform, notBefore: Date) {
  const connection = await getConnection(workspaceId, platform);
  const label = PLATFORM_LABEL[platform];
  if (!connection) throw new AppError(409, "NOT_CONNECTED", `Connect ${label} before scheduling.`);
  if (connection.token_expires_at && connection.token_expires_at <= notBefore) {
    throw new AppError(409, "TOKEN_EXPIRES_FIRST", `Your ${label} access expires before then. Reconnect first.`);
  }
  return connection;
}

/** One post per chosen platform, created together or not at all. */
export async function createPosts(input: {
  workspaceId: string;
  platforms: Platform[];
  content: string;
  scheduledAt: Date;
  idempotencyKey: string;
  scenario?: Scenario | null;
  images?: StoredImage[];
}): Promise<{ posts: PostRow[]; replayed: boolean }> {
  const images = input.images ?? [];
  const platforms = [...new Set(input.platforms)];
  if (!platforms.length) throw new AppError(400, "NO_PLATFORM", "Choose where to publish.");

  const keyFor = (platform: Platform) => `${input.idempotencyKey}:${platform}`;
  const replay = await findByKeys(input.workspaceId, platforms.map(keyFor));
  if (replay.length === platforms.length) return { posts: replay, replayed: true };

  const content = normalizeContent(input.content);
  if (!content) throw new AppError(400, "EMPTY_CONTENT", "Write something to publish.");
  if (content.length > MAX_CONTENT_LENGTH) {
    throw new AppError(400, "TOO_LONG", `Keep the post under ${MAX_CONTENT_LENGTH} characters.`);
  }
  if (images.length > MAX_IMAGES) throw new AppError(400, "TOO_MANY_IMAGES", `Attach at most ${MAX_IMAGES} images.`);
  if (input.scheduledAt.getTime() < Date.now() - 60_000) {
    throw new AppError(400, "IN_THE_PAST", "Pick a time that has not passed.");
  }
  if (input.scheduledAt.getTime() > Date.now() + 365 * 86_400_000) {
    throw new AppError(400, "TOO_FAR", "Pick a time within the next year.");
  }

  const hash = contentHash(content, images.map((image) => image.sha256));
  const targets: { platform: Platform; connection: Connection }[] = [];
  for (const platform of platforms) {
    const connection = await requireUsableConnection(input.workspaceId, platform, input.scheduledAt);
    const label = PLATFORM_LABEL[platform];

    const { rows } = await db().query<{ pending: number; recent: number }>(
      `SELECT
         count(*) FILTER (WHERE status IN ('scheduled', 'processing'))::int AS pending,
         count(*) FILTER (WHERE status = 'published' AND content_hash = $4
                            AND published_at > now() - interval '24 hours')::int AS recent
       FROM posts WHERE workspace_id = $1 AND platform = $2 AND author_id = $3`,
      [input.workspaceId, platform, connection.account_id, hash],
    );
    if (rows[0]!.recent > 0) {
      throw new AppError(409, "DUPLICATE_POST", `You published this exact text to ${label} in the last 24 hours.`);
    }
    if (rows[0]!.pending >= MAX_PENDING_PER_WORKSPACE) {
      throw new AppError(429, "TOO_MANY_PENDING", `Too many ${label} posts are waiting. Cancel one first.`);
    }
    targets.push({ platform, connection });
  }

  try {
    const posts = await transaction(async (client) => {
      // Each distinct picture is stored once and shared by every platform's post.
      const mediaIds: string[] = [];
      for (const image of images) {
        const { rows } = await client.query<{ id: string }>(
          `INSERT INTO media (workspace_id, sha256, mime, bytes, data) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (workspace_id, sha256) DO UPDATE SET sha256 = EXCLUDED.sha256 RETURNING id`,
          [input.workspaceId, image.sha256, image.mime, image.data.length, image.data],
        );
        mediaIds.push(rows[0]!.id);
      }
      const created: PostRow[] = [];
      for (const { platform, connection } of targets) {
        const { rows } = await client.query<PostRow>(
          `INSERT INTO posts (workspace_id, platform, mode, author_id, content, content_hash, scheduled_at,
                              next_attempt_at, max_attempts, idempotency_key, simulate_scenario)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8, $9, $10) RETURNING *`,
          [
            input.workspaceId,
            platform,
            connection.mode,
            connection.account_id,
            content,
            hash,
            input.scheduledAt,
            config.retry.maxAttempts,
            keyFor(platform),
            connection.mode === "demo" ? (input.scenario ?? "success") : null,
          ],
        );
        const post = rows[0]!;
        for (const [position, mediaId] of mediaIds.entries()) {
          await client.query("INSERT INTO post_media (post_id, position, media_id) VALUES ($1, $2, $3)", [
            post.id,
            position,
            mediaId,
          ]);
        }
        await addEvent(
          client,
          post.id,
          "scheduled",
          "info",
          images.length ? `Post scheduled with ${images.length} image${images.length === 1 ? "" : "s"}` : "Post scheduled",
          { scheduledAt: input.scheduledAt.toISOString(), images: images.length },
        );
        created.push(post);
      }
      return created;
    });
    for (const post of posts) {
      log.info("post.scheduled", { postId: post.id, platform: post.platform, scheduledAt: input.scheduledAt.toISOString() });
    }
    return { posts, replayed: false };
  } catch (error) {
    const pg = error as { code?: string; detail?: string };
    if (pg.code !== "23505") throw error;
    // A concurrent copy of this same request may have won the race.
    const existing = await findByKeys(input.workspaceId, platforms.map(keyFor));
    if (existing.length === platforms.length) return { posts: existing, replayed: true };
    const clash = pg.detail?.match(/=\((linkedin|facebook),/)?.[1] as Platform | undefined;
    throw new AppError(
      409,
      "DUPLICATE_POST",
      `This exact text is already queued${clash ? ` for ${PLATFORM_LABEL[clash]}` : ""} or awaiting your review.`,
    );
  }
}

/** Removes a post that has not gone out: cancel a scheduled one, dismiss a failed one. */
export async function deletePost(workspaceId: string, postId: string) {
  const { rowCount } = await db().query(
    "DELETE FROM posts WHERE id = $1 AND workspace_id = $2 AND status IN ('scheduled', 'failed')",
    [postId, workspaceId],
  );
  if (!rowCount) throw new AppError(409, "NOT_CANCELLABLE", "This post can no longer be removed.");
  await removeUnusedMedia(workspaceId);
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
    throw new AppError(409, "CONFIRMATION_REQUIRED", "Check the platform first, then confirm the post is not there.");
  }
  const connection = await requireUsableConnection(workspaceId, post.platform, new Date());
  if (connection.account_id !== post.author_id || connection.mode !== post.mode) {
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

/** The user checked the platform and found the post: close it without re-sending. */
export async function markPublished(workspaceId: string, postId: string) {
  await transaction(async (client) => {
    const { rowCount } = await client.query(
      `UPDATE posts SET status = 'published', published_at = send_started_at, outcome_unknown = false,
              last_error_code = NULL, last_error_message = NULL, updated_at = now()
       WHERE id = $1 AND workspace_id = $2 AND status = 'failed' AND outcome_unknown`,
      [postId, workspaceId],
    );
    if (!rowCount) throw new AppError(409, "NOT_PENDING_REVIEW", "This post is not awaiting review.");
    await addEvent(client, postId, "confirmed_published", "success", "You confirmed it is live");
  });
}

export type PostEvent = { type: string; level: EventLevel; message: string; created_at: Date };

export async function listPosts(workspaceId: string) {
  const { rows: posts } = await db().query<PostRow>(
    "SELECT * FROM posts WHERE workspace_id = $1 ORDER BY created_at DESC, platform LIMIT 30",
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
  const { rows: media } = await db().query<{ post_id: string; media_id: string }>(
    "SELECT post_id, media_id FROM post_media WHERE post_id = ANY($1) ORDER BY position",
    [posts.map((post) => post.id)],
  );
  const imagesByPost = new Map<string, string[]>();
  for (const { post_id, media_id } of media) imagesByPost.set(post_id, [...(imagesByPost.get(post_id) ?? []), media_id]);
  return posts.map((post) => ({ post, events: byPost.get(post.id) ?? [], mediaIds: imagesByPost.get(post.id) ?? [] }));
}

export { isExpired };
