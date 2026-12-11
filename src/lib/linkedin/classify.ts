import type { PublishResult } from "./types";

/** Errors that happen before a single byte of the request reaches LinkedIn. */
const NEVER_SENT = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

export function classifyNetworkError(error: unknown): PublishResult {
  const err = error as { name?: string; message?: string; code?: string; cause?: { code?: string } };
  const code = err?.cause?.code ?? err?.code;

  if (code && NEVER_SENT.has(code)) {
    return { kind: "retryable", code, message: "Could not reach LinkedIn. Nothing was sent." };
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

export function classifyResponse(
  status: number,
  headers: Headers,
  body: string,
  attempt: number,
): PublishResult {
  if (status === 201) return { kind: "published", urn: headers.get("x-restli-id") };

  const detail = extractMessage(body) || `HTTP ${status}`;
  const error = (kind: "retryable" | "permanent" | "unknown", code: string, message: string) => ({
    kind,
    code,
    message,
    httpStatus: status,
  });

  // LinkedIn usually refuses identical content and names the existing post.
  // This is observed, not documented, so it is only a second safety net.
  if (/duplicate/i.test(body)) {
    const urn = body.match(/urn:li:(?:share|ugcPost):\d+/)?.[0];
    if (urn && attempt > 1) return { kind: "published", urn, reconciled: true };
    return error("permanent", "DUPLICATE_CONTENT", "LinkedIn says this exact content has already been posted.");
  }

  // 409, 429, 500 and 503 are the statuses LinkedIn documents as "retry".
  if (status === 429) {
    return {
      ...error("retryable", "RATE_LIMITED", "LinkedIn rate limit reached."),
      retryAfterSeconds: parseRetryAfter(headers.get("retry-after")),
    };
  }
  if (status === 409 || status === 500 || status === 503) {
    return {
      ...error("retryable", `HTTP_${status}`, `LinkedIn had a temporary problem (${detail}).`),
      retryAfterSeconds: parseRetryAfter(headers.get("retry-after")),
    };
  }
  // A gateway lost track of the request. The origin may well have processed it.
  if (status >= 500 || status === 408) {
    return error("unknown", `HTTP_${status}`, `LinkedIn did not confirm the result (HTTP ${status}).`);
  }
  if (status === 401) {
    return error("permanent", "UNAUTHORIZED", "LinkedIn rejected the access token. Reconnect your account.");
  }
  if (status === 403) {
    return error("permanent", "FORBIDDEN", "This app lacks permission to post (w_member_social).");
  }
  if (status >= 200 && status < 300) {
    return error("unknown", `HTTP_${status}`, "LinkedIn replied with an unexpected success status.");
  }
  return error("permanent", `HTTP_${status}`, detail);
}

function extractMessage(body: string): string {
  try {
    const parsed = JSON.parse(body) as { message?: unknown };
    return typeof parsed.message === "string" ? parsed.message.slice(0, 300) : "";
  } catch {
    return "";
  }
}
