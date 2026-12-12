import { config } from "@/lib/config";
import { isExpired, listConnections } from "@/lib/connections";
import { db } from "@/lib/db";
import { engagementFor } from "@/lib/engagement";
import { route } from "@/lib/http";
import { pendingPageChoice } from "@/lib/oauth";
import { PLATFORMS } from "@/lib/platforms/types";
import { listPosts, type PostRow } from "@/lib/posts";
import { readWorkspaceId } from "@/lib/session";
import type { AppState } from "@/lib/view";

export const dynamic = "force-dynamic";

/** Where to look at the post once it is live. Demo posts have nowhere to go. */
function postUrl(post: PostRow): string | null {
  if (post.mode === "demo" || !post.remote_post_id) return null;
  return post.platform === "linkedin"
    ? `https://www.linkedin.com/feed/update/${post.remote_post_id}/`
    : `https://www.facebook.com/${post.remote_post_id}`;
}

export const GET = route(async () => {
  const workspaceId = await readWorkspaceId();
  const connections = workspaceId ? await listConnections(workspaceId) : [];
  const posts = workspaceId ? await listPosts(workspaceId) : [];
  const pageChoice = workspaceId ? await pendingPageChoice(workspaceId) : null;
  const engagement = await engagementFor(posts.map(({ post }) => post));
  const { rowCount } = await db().query(
    "SELECT 1 FROM worker_heartbeats WHERE last_seen_at > now() - interval '15 seconds' LIMIT 1",
  );

  const state: AppState = {
    connections: connections.map((connection) => ({
      platform: connection.platform,
      mode: connection.mode,
      name: connection.display_name,
      avatarUrl: connection.avatar_url,
      expiresAt: connection.token_expires_at?.toISOString() ?? null,
      expired: isExpired(connection),
    })),
    pageChoice,
    posts: posts.map(({ post, events, mediaIds }) => ({
      id: post.id,
      platform: post.platform,
      mode: post.mode,
      content: post.content,
      status: post.status,
      scheduledAt: post.scheduled_at.toISOString(),
      nextAttemptAt: post.next_attempt_at.toISOString(),
      publishedAt: post.published_at?.toISOString() ?? null,
      attemptCount: post.attempt_count,
      maxAttempts: post.max_attempts,
      outcomeUnknown: post.outcome_unknown,
      url: postUrl(post),
      remoteId: post.remote_post_id,
      error: post.last_error_message,
      scenario: post.simulate_scenario,
      images: mediaIds.map((id) => `/api/media/${id}`),
      engagement: engagement.get(post.id) ?? null,
      events: events.map((event) => ({
        type: event.type,
        level: event.level,
        message: event.message,
        at: event.created_at.toISOString(),
      })),
    })),
    workerOnline: Boolean(rowCount),
    settings: {
      demoEnabled: config.simulatorEnabled,
      platforms: Object.fromEntries(
        PLATFORMS.map((platform) => [
          platform,
          { hasServerApp: Boolean(config.platformApp(platform)), redirectUri: config.redirectUri(platform) },
        ]),
      ) as AppState["settings"]["platforms"],
    },
    now: new Date().toISOString(),
  };
  return Response.json(state, { headers: { "Cache-Control": "no-store" } });
});
