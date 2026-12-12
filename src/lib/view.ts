import type { EngagementView } from "./engagement";
import type { EventLevel, PostStatus } from "./posts";
import type { Mode, Platform, Scenario } from "./platforms/types";

/** The shape the browser receives. No tokens or internal ids leave the server. */
export type AppState = {
  connections: ConnectionView[];
  /** Facebook Pages waiting for the person to pick one. */
  pageChoice: { id: string; name: string; picture: string | null }[] | null;
  posts: PostView[];
  workerOnline: boolean;
  settings: {
    demoEnabled: boolean;
    platforms: Record<Platform, { hasServerApp: boolean; redirectUri: string }>;
  };
  now: string;
};

export type ConnectionView = {
  platform: Platform;
  mode: Mode;
  name: string;
  avatarUrl: string | null;
  /** null: does not expire */
  expiresAt: string | null;
  expired: boolean;
};

export type PostView = {
  id: string;
  platform: Platform;
  mode: Mode;
  content: string;
  status: PostStatus;
  scheduledAt: string;
  nextAttemptAt: string;
  publishedAt: string | null;
  attemptCount: number;
  maxAttempts: number;
  outcomeUnknown: boolean;
  url: string | null;
  remoteId: string | null;
  error: string | null;
  scenario: Scenario | null;
  /** Addresses of the attached pictures, in order. */
  images: string[];
  /** Likes, comments and shares. null until the post is published. */
  engagement: EngagementView | null;
  events: { type: string; level: EventLevel; message: string; at: string }[];
};
