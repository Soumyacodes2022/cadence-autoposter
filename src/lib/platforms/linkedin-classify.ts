import { parseRetryAfter } from "./shared";
import type { PublishResult } from "./types";

/** Turns a LinkedIn HTTP answer into the three outcomes the worker understands. */
export function classifyResponse(
  status: number,
  headers: Headers,
  body: string,
  attempt: number,
  service = "LinkedIn",
  options: { hadImages?: boolean } = {},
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
    return error("permanent", "DUPLICATE_CONTENT", `${service} says this exact content has already been posted.`);
  }

  // A just-uploaded picture can still be processing. The post was refused, so trying again is safe.
  if (
    options.hadImages &&
    status >= 400 &&
    status < 500 &&
    /image|media/i.test(body) &&
    /process|not (yet )?available|not ready/i.test(body)
  ) {
    return error("retryable", "IMAGE_PROCESSING", `${service} is still processing the image.`);
  }

  // 409, 429, 500 and 503 are the statuses LinkedIn documents as "retry".
  if (status === 429) {
    return {
      ...error("retryable", "RATE_LIMITED", `${service} rate limit reached.`),
      retryAfterSeconds: parseRetryAfter(headers.get("retry-after")),
    };
  }
  if (status === 409 || status === 500 || status === 503) {
    return {
      ...error("retryable", `HTTP_${status}`, `${service} had a temporary problem (${detail}).`),
      retryAfterSeconds: parseRetryAfter(headers.get("retry-after")),
    };
  }
  // A gateway lost track of the request. The origin may well have processed it.
  if (status >= 500 || status === 408) {
    return error("unknown", `HTTP_${status}`, `${service} did not confirm the result (HTTP ${status}).`);
  }
  if (status === 401) {
    return error("permanent", "UNAUTHORIZED", `${service} rejected the access token. Reconnect your account.`);
  }
  if (status === 403) {
    return error("permanent", "FORBIDDEN", `This app lacks permission to post to ${service}.`);
  }
  if (status >= 200 && status < 300) {
    return error("unknown", `HTTP_${status}`, `${service} replied with an unexpected success status.`);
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
