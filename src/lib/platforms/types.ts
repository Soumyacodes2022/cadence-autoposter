export const PLATFORMS = ["linkedin", "facebook"] as const;
export type Platform = (typeof PLATFORMS)[number];

/** "demo" talks to a simulator instead of the real service. */
export type Mode = "live" | "demo";

export const PLATFORM_LABEL: Record<Platform, string> = { linkedin: "LinkedIn", facebook: "Facebook" };

export const isPlatform = (value: string): value is Platform => (PLATFORMS as readonly string[]).includes(value);

export const SCENARIOS = ["success", "flaky", "rate_limited", "outage", "rejected", "timeout"] as const;
export type Scenario = (typeof SCENARIOS)[number];

/**
 * The only distinction that matters for duplicate safety:
 *  retryable  the service definitely did not create the post
 *  permanent  it did not, and trying again cannot help
 *  unknown    it may have; a human has to look before anything is re-sent
 */
export type PublishResult =
  | { kind: "published"; urn: string | null; reconciled?: boolean }
  | { kind: "retryable"; code: string; message: string; httpStatus?: number; retryAfterSeconds?: number }
  | { kind: "permanent"; code: string; message: string; httpStatus?: number }
  | { kind: "unknown"; code: string; message: string; httpStatus?: number }
  /** The worker lost its lease before the point of no return, so nothing was posted. */
  | { kind: "aborted" };

/** A result that says something happened to the post (everything except "aborted"). */
export type SettledResult = Exclude<PublishResult, { kind: "aborted" }>;

export type PublishImage = { data: Buffer; mime: string };

export type PublishInput = {
  platform: Platform;
  accessToken: string;
  /** LinkedIn member id, or Facebook Page id. */
  accountId: string;
  content: string;
  scenario: Scenario | null;
  attempt: number;
  images: PublishImage[];
  /**
   * Call this immediately before the request that creates the post. Everything
   * before it (such as uploading pictures) is safe to repeat; after it, the post
   * may be live. Returns false if the worker no longer owns this post.
   */
  beforeSend: () => Promise<boolean>;
};

export type Publisher = (input: PublishInput) => Promise<PublishResult>;
