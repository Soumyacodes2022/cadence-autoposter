import { config } from "@/lib/config";
import { getConnection } from "@/lib/connections";
import { db } from "@/lib/db";
import { route } from "@/lib/http";
import { listPosts } from "@/lib/posts";
import { readWorkspaceId } from "@/lib/session";
import type { AppState } from "@/lib/view";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  const workspaceId = await readWorkspaceId();
  const connection = workspaceId ? await getConnection(workspaceId) : null;
  const posts = workspaceId ? await listPosts(workspaceId) : [];
  const { rowCount } = await db().query(
    "SELECT 1 FROM worker_heartbeats WHERE last_seen_at > now() - interval '15 seconds' LIMIT 1",
  );

  const state: AppState = {
    connection: connection && {
      provider: connection.provider,
      name: connection.display_name,
      avatarUrl: connection.avatar_url,
      expiresAt: connection.token_expires_at.toISOString(),
      expired: connection.token_expires_at <= new Date(),
    },
    posts: posts.map(({ post, events }) => ({
      id: post.id,
      provider: post.provider,
      content: post.content,
      status: post.status,
      scheduledAt: post.scheduled_at.toISOString(),
      nextAttemptAt: post.next_attempt_at.toISOString(),
      publishedAt: post.published_at?.toISOString() ?? null,
      attemptCount: post.attempt_count,
      maxAttempts: post.max_attempts,
      outcomeUnknown: post.outcome_unknown,
      url:
        post.provider === "linkedin" && post.linkedin_post_urn
          ? `https://www.linkedin.com/feed/update/${post.linkedin_post_urn}/`
          : null,
      urn: post.linkedin_post_urn,
      error: post.last_error_message,
      scenario: post.simulate_scenario,
      events: events.map((event) => ({
        type: event.type,
        level: event.level,
        message: event.message,
        at: event.created_at.toISOString(),
      })),
    })),
    workerOnline: Boolean(rowCount),
    settings: {
      simulatorEnabled: config.simulatorEnabled,
      hasServerApp: Boolean(config.linkedinClientId && config.linkedinClientSecret),
      redirectUri: config.redirectUri,
    },
    now: new Date().toISOString(),
  };
  return Response.json(state, { headers: { "Cache-Control": "no-store" } });
});
