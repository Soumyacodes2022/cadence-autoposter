import type { PublishResult } from "./types";

/** Errors that happen before a single byte of the request reaches the service. */
const NEVER_SENT = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

export function classifyNetworkError(error: unknown, service = "the service"): PublishResult {
  const err = error as { name?: string; code?: string; cause?: { code?: string } };
  const code = err?.cause?.code ?? err?.code;

  if (code && NEVER_SENT.has(code)) {
    return { kind: "retryable", code, message: `Could not reach ${service}. Nothing was sent.` };
  }
  return {
    kind: "unknown",
    code: code ?? err?.name ?? "NETWORK_ERROR",
    message: "The connection dropped after the request was sent, so the post may or may not be live.",
  };
}

export function parseRetryAfter(header: string | null, now = Date.now()): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, Math.ceil((date - now) / 1000));
}
