import type { PublishResult } from "./types";

// Codes from Meta's error reference:
// https://developers.facebook.com/docs/graph-api/guides/error-handling
const TEMPORARY = new Set([1, 2]); // "wait and retry"
const THROTTLED = new Set([4, 17, 32, 341, 613]); // too many calls: nothing was posted
const DUPLICATE = 506;
const TOKEN_REJECTED = 190;
const PERMISSION = new Set([10, 492]);

const isThrottle = (code: number) => THROTTLED.has(code) || (code >= 80001 && code <= 80014);
const isPermission = (code: number) => PERMISSION.has(code) || (code >= 200 && code <= 299);

/** Turns a Graph API answer for POST /{page-id}/feed into a worker outcome. */
export function classifyFacebookResponse(status: number, body: string, attempt: number): PublishResult {
  let parsed: { id?: string; error?: { code?: number; error_subcode?: number; message?: string } } = {};
  try {
    parsed = JSON.parse(body);
  } catch {
    // Not JSON: judged by status alone below.
  }

  if (status >= 200 && status < 300 && parsed.id) return { kind: "published", urn: parsed.id };

  const error = parsed.error;
  const fail = (kind: "retryable" | "permanent" | "unknown", code: string, message: string): PublishResult => ({
    kind,
    code,
    message,
    httpStatus: status,
  });

  if (!error || typeof error.code !== "number") {
    return status >= 500 || status === 408
      ? fail("unknown", `HTTP_${status}`, `Facebook did not confirm the result (HTTP ${status}).`)
      : fail("permanent", `HTTP_${status}`, `Facebook refused the post (HTTP ${status}).`);
  }

  const { code } = error;
  const detail = (error.message ?? "").slice(0, 200);

  // Facebook refuses repeated identical text. On a retry that means an earlier
  // attempt got through, even though its reply was lost.
  if (code === DUPLICATE) {
    return attempt > 1
      ? { kind: "published", urn: null, reconciled: true }
      : fail("permanent", "DUPLICATE_CONTENT", "Facebook says this exact text was just posted. Change it a little.");
  }
  if (code === TOKEN_REJECTED || error.error_subcode === 463 || error.error_subcode === 467) {
    return fail("permanent", "TOKEN_REJECTED", "Facebook rejected the access token. Reconnect your Page.");
  }
  if (isThrottle(code)) {
    return fail("retryable", "RATE_LIMITED", "Facebook is limiting requests right now.");
  }
  if (TEMPORARY.has(code)) {
    return fail("retryable", `FB_${code}`, `Facebook had a temporary problem (${detail || `code ${code}`}).`);
  }
  if (isPermission(code)) {
    return fail("permanent", "FORBIDDEN", "This app is not allowed to post to that Page. Reconnect and allow posting.");
  }
  return status >= 500
    ? fail("unknown", `FB_${code}`, `Facebook did not confirm the result (code ${code}).`)
    : fail("permanent", `FB_${code}`, detail || `Facebook refused the post (code ${code}).`);
}
