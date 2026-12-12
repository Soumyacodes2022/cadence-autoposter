import type { SettledResult } from "./types";

/** Errors that happen before a single byte of the request reaches the service. */
const NEVER_SENT = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

export function classifyNetworkError(error: unknown, service = "the service"): SettledResult {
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

/**
 * A picture upload that failed. No post exists yet, so a retry can never create a
 * duplicate: connection trouble and server errors are simply tried again.
 */
export function classifyUploadError(error: unknown, service: string): SettledResult {
  const err = error as { name?: string; code?: string; cause?: { code?: string } };
  return {
    kind: "retryable",
    code: err?.cause?.code ?? err?.code ?? err?.name ?? "UPLOAD_ERROR",
    message: `Could not upload the image to ${service}. Nothing was posted.`,
  };
}

export function classifyUploadStatus(status: number, headers: Headers, service: string): SettledResult {
  if (status === 429 || status === 408 || status >= 500) {
    return {
      kind: "retryable",
      code: `HTTP_${status}`,
      message: `${service} could not take the image right now (HTTP ${status}). Nothing was posted.`,
      httpStatus: status,
      retryAfterSeconds: parseRetryAfter(headers.get("retry-after")),
    };
  }
  if (status === 401) {
    return { kind: "permanent", code: "UNAUTHORIZED", message: `${service} rejected the access token. Reconnect your account.`, httpStatus: status };
  }
  if (status === 403) {
    return { kind: "permanent", code: "FORBIDDEN", message: `This app is not allowed to upload images to ${service}.`, httpStatus: status };
  }
  return { kind: "permanent", code: `HTTP_${status}`, message: `${service} refused the image (HTTP ${status}).`, httpStatus: status };
}
