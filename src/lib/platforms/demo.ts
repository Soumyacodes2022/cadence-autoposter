import { randomInt } from "node:crypto";
import { classifyResponse } from "./linkedin-classify";
import { classifyNetworkError } from "./shared";
import { PLATFORM_LABEL, type Publisher } from "./types";

/**
 * Stand-in for LinkedIn and Facebook so anyone can watch every failure path
 * without a developer app. Responses go through the same classifier as real ones.
 */
export const publishToDemo: Publisher = async ({ platform, scenario, attempt, images, beforeSend }) => {
  // "Uploading" takes a little while, just like the real thing.
  await new Promise((resolve) => setTimeout(resolve, 500 + images.length * 400));
  if (!(await beforeSend())) return { kind: "aborted" };
  await new Promise((resolve) => setTimeout(resolve, 400));

  const service = PLATFORM_LABEL[platform];
  const respond = (status: number, headers: Record<string, string> = {}, message = "") =>
    classifyResponse(status, new Headers(headers), JSON.stringify({ message }), attempt, service);
  const created = () => respond(201, { "x-restli-id": `urn:demo:${platform}:${randomInt(1e12, 1e13 - 1)}` });

  switch (scenario) {
    case "flaky": // Fails twice, then succeeds.
      return attempt <= 2 ? respond(503, {}, "Service temporarily unavailable") : created();
    case "rate_limited": // Asks us to wait once, then succeeds.
      return attempt === 1 ? respond(429, { "retry-after": "12" }) : created();
    case "outage": // Never recovers; exhausts every attempt.
      return respond(503, {}, "Service temporarily unavailable");
    case "rejected":
      return respond(422, {}, "Content rejected by policy");
    case "timeout": // The dangerous case: sent, never answered.
      return classifyNetworkError(Object.assign(new Error("timed out"), { name: "TimeoutError" }), service);
    default:
      return created();
  }
};
