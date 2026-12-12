import { createHash } from "node:crypto";
import { getConnection, isExpired, readAccessToken } from "./connections";
import { db } from "./db";
import { log } from "./log";
import {
  EngagementError,
  facebookEngagement,
  type EngagementComment,
  type FacebookEngagement,
} from "./platforms/facebook";
import type { PostRow } from "./posts";

export type EngagementView =
  | {
      state: "ready";
      source: "live" | "demo";
      reactions: number;
      comments: number;
      shares: number;
      recent: EngagementComment[];
      commentsVisible: boolean;
      commentsKnown: boolean;
      reactionsKnown: boolean;
      updatedAt: string;
      note: string | null;
    }
  | { state: "pending" }
  | { state: "unavailable"; reason: string };

export const LINKEDIN_UNAVAILABLE =
  "LinkedIn only shares likes and comments with approved partner apps, so they can't be shown here. Open the post on LinkedIn to see them.";

// ---------------------------------------------------------------- demo data

const NAMES = ["Priya S.", "Daniel K.", "Maya R.", "Arjun M.", "Sofia L.", "Tom W.", "Isha P.", "Noah B."];
const COMMENTS = [
  "Love this. Sharing with my team.",
  "Great point, thanks for putting it so clearly.",
  "Congrats on shipping!",
  "This is exactly what we needed this week.",
  "Bookmarking this for later.",
  "Curious how you handled the edge cases. Any write-up?",
  "Well said.",
  "Needed to read this today.",
];

/**
 * Plausible, repeatable numbers for demo posts: they grow quickly at first and
 * then settle, so a demo shows the counters moving. Nothing here is real.
 */
export function demoEngagement(
  post: { id: string; published_at: Date | null },
  now = new Date(),
): Extract<EngagementView, { state: "ready" }> {
  const seed = createHash("sha256").update(post.id).digest();
  const publishedAt = post.published_at ?? now;
  const minutes = Math.max(0, (now.getTime() - publishedAt.getTime()) / 60_000);
  const growth = 1 - Math.exp(-minutes / 1.5);

  const reactions = Math.round((14 + (seed[0]! % 40)) * growth);
  const comments = Math.min(COMMENTS.length, Math.round((2 + (seed[1]! % 6)) * growth));
  const shares = Math.round((seed[2]! % 6) * growth);

  const recent = Array.from({ length: comments }, (_, index) => ({
    author: NAMES[(seed[3]! + index * 3) % NAMES.length]!,
    text: COMMENTS[(seed[4]! + index * 5) % COMMENTS.length]!,
    at: new Date(publishedAt.getTime() + (index + 1) * 90_000).toISOString(),
  })).reverse();

  return {
    state: "ready",
    source: "demo",
    reactions,
    comments,
    shares,
    recent,
    commentsVisible: true,
    commentsKnown: true,
    reactionsKnown: true,
    updatedAt: now.toISOString(),
    note: null,
  };
}

// --------------------------------------------------------------- live data

type MetricsRow = {
  post_id: string;
  reactions: number;
  comments: number;
  shares: number;
  recent_comments: EngagementComment[];
  comments_visible: boolean;
  comments_known: boolean;
  reactions_known: boolean;
  note: string | null;
  fetched_at: Date;
};

export async function engagementFor(posts: PostRow[]): Promise<Map<string, EngagementView>> {
  const views = new Map<string, EngagementView>();
  const live = posts.filter((post) => post.status === "published" && post.mode === "live" && post.platform === "facebook");
  const { rows } = live.length
    ? await db().query<MetricsRow>("SELECT * FROM post_metrics WHERE post_id = ANY($1)", [live.map((post) => post.id)])
    : { rows: [] as MetricsRow[] };
  const stored = new Map(rows.map((row) => [row.post_id, row]));

  for (const post of posts) {
    if (post.status !== "published") continue;
    if (post.mode === "demo") {
      views.set(post.id, demoEngagement(post));
    } else if (post.platform === "linkedin") {
      views.set(post.id, { state: "unavailable", reason: LINKEDIN_UNAVAILABLE });
    } else {
      const row = stored.get(post.id);
      views.set(
        post.id,
        row
          ? {
              state: "ready",
              source: "live",
              reactions: row.reactions,
              comments: row.comments,
              shares: row.shares,
              recent: row.recent_comments,
              commentsVisible: row.comments_visible,
              commentsKnown: row.comments_known,
              reactionsKnown: row.reactions_known,
              updatedAt: row.fetched_at.toISOString(),
              note: row.note,
            }
          : { state: "pending" },
      );
    }
  }
  return views;
}

async function save(postId: string, result: FacebookEngagement | { error: string }) {
  if ("error" in result) {
    // Keep the numbers we already have; just record why this refresh failed.
    await db().query(
      `INSERT INTO post_metrics (post_id, note) VALUES ($1, $2)
       ON CONFLICT (post_id) DO UPDATE SET note = EXCLUDED.note, fetched_at = now()`,
      [postId, result.error],
    );
    return;
  }
  await db().query(
    `INSERT INTO post_metrics (post_id, reactions, comments, shares, recent_comments, comments_visible, comments_known, reactions_known, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL)
     ON CONFLICT (post_id) DO UPDATE SET
       reactions = EXCLUDED.reactions, comments = EXCLUDED.comments, shares = EXCLUDED.shares,
       recent_comments = EXCLUDED.recent_comments, comments_visible = EXCLUDED.comments_visible,
       comments_known = EXCLUDED.comments_known, reactions_known = EXCLUDED.reactions_known, note = NULL, fetched_at = now()`,
    [postId, result.reactions, result.comments, result.shares, JSON.stringify(result.recent), result.commentsVisible, result.commentsKnown, result.reactionsKnown],
  );
}

/** Reads fresh numbers for one live Facebook post. Returns the problem, if any. */
export async function refreshPostEngagement(post: PostRow): Promise<string | null> {
  if (post.mode !== "live" || post.platform !== "facebook" || post.status !== "published" || !post.remote_post_id) {
    return null;
  }
  const connection = await getConnection(post.workspace_id, "facebook");
  if (!connection || connection.account_id !== post.author_id || isExpired(connection)) {
    const problem = "Reconnect your Facebook Page to see these numbers.";
    await save(post.id, { error: problem });
    return problem;
  }
  try {
    await save(post.id, await facebookEngagement(post.remote_post_id, readAccessToken(connection)));
    return null;
  } catch (error) {
    const problem = error instanceof EngagementError ? error.message : "Could not read numbers from Facebook.";
    if (!(error instanceof EngagementError)) log.error("engagement.failed", { postId: post.id, error });
    await save(post.id, { error: problem });
    return problem;
  }
}

/** Newer posts refresh often, older ones rarely. */
export async function refreshDueEngagement(limit = 10): Promise<number> {
  const { rows } = await db().query<PostRow>(
    `SELECT p.* FROM posts p LEFT JOIN post_metrics m ON m.post_id = p.id
     WHERE p.status = 'published' AND p.mode = 'live' AND p.platform = 'facebook'
       AND p.remote_post_id IS NOT NULL AND p.published_at > now() - interval '14 days'
       AND (m.fetched_at IS NULL OR m.fetched_at < now() -
            CASE WHEN p.published_at > now() - interval '1 day' THEN interval '5 minutes' ELSE interval '1 hour' END)
     ORDER BY m.fetched_at NULLS FIRST LIMIT $1`,
    [limit],
  );
  for (const post of rows) await refreshPostEngagement(post);
  if (rows.length) log.info("engagement.refreshed", { posts: rows.length });
  return rows.length;
}
