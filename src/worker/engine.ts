import { randomUUID } from "node:crypto";
import { config } from "@/lib/config";
import { getConnection, isExpired, readAccessToken, type Connection } from "@/lib/connections";
import { db, transaction } from "@/lib/db";
import { classifyNetworkError } from "@/lib/platforms/shared";
import { PLATFORM_LABEL, type Platform, type Publisher, type SettledResult } from "@/lib/platforms/types";
import { log } from "@/lib/log";
import { loadPostImages } from "@/lib/media";
import { addEvent, type EventLevel, type PostRow } from "@/lib/posts";
import { retryDelaySeconds } from "@/lib/retry";

/** Comfortably longer than the publish timeout, so a live request keeps its lease. */
export const LEASE_SECONDS = 90;
/** Posts with pictures can take longer to upload, so they hold the lease longer. */
const MEDIA_LEASE_SECONDS = 300;

export type Publishers = Record<Platform | "demo", Publisher>;

/**
 * Atomically takes one due post. SKIP LOCKED lets any number of workers poll
 * the same table without ever receiving the same row.
 */
export async function claimNextPost(): Promise<PostRow | null> {
  const { rows } = await db().query<PostRow>(
    `UPDATE posts SET status = 'processing', lock_token = $1,
            lock_expires_at = now() + make_interval(secs => $2),
            attempt_count = attempt_count + 1, send_started_at = NULL, updated_at = now()
     WHERE id = (
       SELECT id FROM posts WHERE status = 'scheduled' AND next_attempt_at <= now()
       ORDER BY next_attempt_at FOR UPDATE SKIP LOCKED LIMIT 1
     )
     RETURNING *`,
    [randomUUID(), LEASE_SECONDS],
  );
  return rows[0] ?? null;
}

/**
 * Cleans up after workers that died mid-job. If the request had not started,
 * re-queueing is safe. If it had, only a human can know whether it landed.
 */
export async function recoverStalePosts(): Promise<number> {
  return transaction(async (client) => {
    const { rows } = await client.query<PostRow>(
      "SELECT * FROM posts WHERE status = 'processing' AND lock_expires_at < now() FOR UPDATE SKIP LOCKED",
    );
    for (const post of rows) {
      const maybeSent = post.send_started_at !== null;
      const exhausted = post.attempt_count >= post.max_attempts;
      const status = maybeSent || exhausted ? "failed" : "scheduled";
      const code = maybeSent ? "WORKER_LOST_AFTER_SEND" : exhausted ? "ATTEMPTS_EXHAUSTED" : null;
      const message = maybeSent
        ? "The worker stopped while sending. Check LinkedIn before retrying."
        : exhausted
          ? "The worker stopped repeatedly before sending."
          : null;

      await client.query(
        `UPDATE posts SET status = $2, outcome_unknown = $3, last_error_code = $4, last_error_message = $5,
                next_attempt_at = now(), lock_token = NULL, lock_expires_at = NULL, updated_at = now()
         WHERE id = $1`,
        [post.id, status, maybeSent, code, message],
      );
      await addEvent(
        client,
        post.id,
        "recovered",
        status === "failed" ? "error" : "warn",
        message ?? "The worker stopped before sending. Queued again.",
      );
      log.warn("post.recovered", { postId: post.id, status, maybeSent });
    }
    return rows.length;
  });
}

type Preflight = { ok: true; token: string; connection: Connection } | { ok: false; result: SettledResult };

async function preflight(post: PostRow): Promise<Preflight> {
  const fail = (code: string, message: string): Preflight => ({
    ok: false,
    result: { kind: "permanent", code, message },
  });

  const connection = await getConnection(post.workspace_id, post.platform);
  if (!connection) return fail("NOT_CONNECTED", "The account was disconnected before publish time.");
  if (connection.account_id !== post.author_id || connection.mode !== post.mode) {
    return fail("ACCOUNT_CHANGED", "A different account is connected now, so nothing was published.");
  }
  if (isExpired(connection)) {
    return fail("TOKEN_EXPIRED", `${PLATFORM_LABEL[post.platform]} access expired. Reconnect, then retry.`);
  }
  try {
    return { ok: true, token: readAccessToken(connection), connection };
  } catch {
    return fail("TOKEN_UNREADABLE", "The stored token could not be decrypted. Reconnect your account.");
  }
}

export async function processPost(post: PostRow, publishers: Publishers): Promise<void> {
  const ready = await preflight(post);
  if (!ready.ok) return applyResult(post, ready.result);

  const images = await loadPostImages(post.id);

  // Written before the request that creates the post leaves: this is what makes crashes safe.
  // Uploading pictures happens earlier and is safe to repeat, so it is not covered by this mark.
  let sendStarted = false;
  const markSend = async () => {
    const { rowCount } = await db().query(
      `UPDATE posts SET send_started_at = now()
       WHERE id = $1 AND lock_token = $2 AND status = 'processing' AND lock_expires_at > now()`,
      [post.id, post.lock_token],
    );
    sendStarted = Boolean(rowCount);
    return sendStarted;
  };
  if (images.length) {
    await db().query(
      "UPDATE posts SET lock_expires_at = now() + make_interval(secs => $3) WHERE id = $1 AND lock_token = $2",
      [post.id, post.lock_token, MEDIA_LEASE_SECONDS],
    );
  } else if (!(await markSend())) {
    log.warn("post.lease_lost", { postId: post.id });
    return;
  }
  const target = post.mode === "demo" ? "the demo simulator" : PLATFORM_LABEL[post.platform];
  await addEvent(
    db(),
    post.id,
    "attempt",
    "info",
    `Attempt ${post.attempt_count}: ${images.length ? "uploading images and " : ""}sending to ${target}`,
  );
  log.info("post.attempt", { postId: post.id, attempt: post.attempt_count, platform: post.platform, mode: post.mode });

  const result = await publishers[post.mode === "demo" ? "demo" : post.platform]({
    platform: post.platform,
    accessToken: ready.token,
    accountId: post.author_id,
    content: post.content,
    scenario: post.simulate_scenario,
    attempt: post.attempt_count,
    images,
    // Posts without pictures were marked above, so for them this has nothing left to do.
    beforeSend: images.length ? markSend : async () => true,
  }).catch((error): SettledResult =>
    // Before the post is created there is nothing to be unsure about, so just try again.
    images.length && !sendStarted
      ? { kind: "retryable", code: "UPLOAD_CRASH", message: "Something went wrong while preparing the images. Nothing was posted." }
      : classifyNetworkError(error, PLATFORM_LABEL[post.platform]),
  );

  if (result.kind === "aborted") {
    log.warn("post.lease_lost", { postId: post.id });
    return;
  }
  await applyResult(post, result);
}

type Outcome = {
  status: "published" | "scheduled" | "failed";
  level: EventLevel;
  event: string;
  message: string;
  delaySeconds?: number;
};

function decide(post: PostRow, result: SettledResult): Outcome {
  switch (result.kind) {
    case "published":
      return {
        status: "published",
        level: "success",
        event: "published",
        message: result.reconciled ? "Already live from an earlier attempt. Not sent twice." : "Published",
      };
    case "retryable": {
      if (post.attempt_count >= post.max_attempts) {
        return {
          status: "failed",
          level: "error",
          event: "gave_up",
          message: `Gave up after ${post.attempt_count} attempts. ${result.message}`,
        };
      }
      const retry = config.retry;
      const delaySeconds = retryDelaySeconds({
        // Count from the latest manual retry so the delays start small again.
        attempt: post.attempt_count - (post.max_attempts - retry.maxAttempts),
        baseSeconds: post.mode === "demo" ? retry.simulatorBaseSeconds : retry.baseSeconds,
        maxSeconds: retry.maxSeconds,
        retryAfterSeconds: result.retryAfterSeconds,
      });
      return {
        status: "scheduled",
        level: "warn",
        event: "retry_scheduled",
        message: `${result.message} Retrying in ${delaySeconds}s.`,
        delaySeconds,
      };
    }
    case "unknown":
      return {
        status: "failed",
        level: "error",
        event: "outcome_unknown",
        message: `${result.message} Not retrying, to avoid a duplicate.`,
      };
    case "permanent":
      return { status: "failed", level: "error", event: "failed", message: result.message };
  }
}

async function applyResult(post: PostRow, result: SettledResult): Promise<void> {
  const outcome = decide(post, result);
  const urn = result.kind === "published" ? result.urn : null;
  const code = result.kind === "published" ? null : result.code;
  const httpStatus = "httpStatus" in result ? result.httpStatus : undefined;

  await transaction(async (client) => {
    const { rowCount } = await client.query(
      `UPDATE posts SET status = $3, remote_post_id = $4, outcome_unknown = $5,
              published_at = CASE WHEN $3 = 'published' THEN now() END,
              next_attempt_at = now() + make_interval(secs => $6),
              last_error_code = $7, last_error_message = $8,
              send_started_at = CASE WHEN $3 = 'scheduled' THEN NULL ELSE send_started_at END,
              lock_token = NULL, lock_expires_at = NULL, updated_at = now()
       WHERE id = $1 AND status = 'processing' AND lock_token = $2`,
      [
        post.id,
        post.lock_token,
        outcome.status,
        urn,
        result.kind === "unknown",
        outcome.delaySeconds ?? 0,
        code,
        result.kind === "published" ? null : outcome.message,
      ],
    );

    if (!rowCount) {
      // The lease expired and recovery took over. A confirmed success is still
      // the truth, so record it and lift the "needs review" flag.
      if (result.kind !== "published") return;
      const late = await client.query(
        `UPDATE posts SET status = 'published', remote_post_id = $2, published_at = now(), outcome_unknown = false,
                last_error_code = NULL, last_error_message = NULL, updated_at = now()
         WHERE id = $1 AND outcome_unknown`,
        [post.id, urn],
      );
      if (!late.rowCount) return;
    }

    await addEvent(client, post.id, outcome.event, outcome.level, outcome.message, {
      attempt: post.attempt_count,
      httpStatus,
      code,
      urn,
    });
  });

  const record = { postId: post.id, platform: post.platform, attempt: post.attempt_count, status: outcome.status, errorCode: code, httpStatus };
  if (outcome.level === "error") log.error(`post.${outcome.event}`, record);
  else if (outcome.level === "warn") log.warn(`post.${outcome.event}`, record);
  else log.info(`post.${outcome.event}`, record);
}

export async function heartbeat(workerId: string) {
  await db().query(
    `INSERT INTO worker_heartbeats (worker_id) VALUES ($1)
     ON CONFLICT (worker_id) DO UPDATE SET last_seen_at = now()`,
    [workerId],
  );
}

/** One pass of the worker loop. */
export async function runDuePosts(publishers: Publishers, shouldStop: () => boolean = () => false) {
  await recoverStalePosts();
  let handled = 0;
  while (!shouldStop()) {
    const post = await claimNextPost();
    if (!post) break;
    handled += 1;
    // One bad post must not stall the queue. Its lease expires and recovery
    // decides, based on whether the request had started.
    await processPost(post, publishers).catch((error) => log.error("post.crashed", { postId: post.id, error }));
  }
  return handled;
}
