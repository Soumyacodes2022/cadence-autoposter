/**
 * Exponential backoff with jitter: base, 2x, 4x, 8x … capped. A server-sent
 * Retry-After is treated as a minimum.
 */
export function retryDelaySeconds(options: {
  attempt: number;
  baseSeconds: number;
  maxSeconds: number;
  retryAfterSeconds?: number;
  random?: () => number;
}): number {
  const { attempt, baseSeconds, maxSeconds, retryAfterSeconds = 0, random = Math.random } = options;
  const exponential = Math.min(maxSeconds, baseSeconds * 2 ** (attempt - 1));
  // Jitter of up to +20% keeps many failed posts from retrying in lockstep.
  const jittered = exponential * (1 + random() * 0.2);
  return Math.ceil(Math.max(jittered, retryAfterSeconds));
}
