import type { EventLevel, PostStatus } from "./posts";
import type { Provider, Scenario } from "./linkedin/types";

/** The shape the browser receives. No tokens or internal ids leave the server. */
export type AppState = {
  connection: {
    provider: Provider;
    name: string;
    avatarUrl: string | null;
    expiresAt: string;
    expired: boolean;
  } | null;
  posts: PostView[];
  workerOnline: boolean;
  settings: { simulatorEnabled: boolean; hasServerApp: boolean; redirectUri: string };
  now: string;
};

export type PostView = {
  id: string;
  provider: Provider;
  content: string;
  status: PostStatus;
  scheduledAt: string;
  nextAttemptAt: string;
  publishedAt: string | null;
  attemptCount: number;
  maxAttempts: number;
  outcomeUnknown: boolean;
  url: string | null;
  urn: string | null;
  error: string | null;
  scenario: Scenario | null;
  events: { type: string; level: EventLevel; message: string; at: string }[];
};
