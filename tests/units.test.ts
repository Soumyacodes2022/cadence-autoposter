import { describe, expect, it } from "vitest";
import { decrypt, encrypt, sign, unsign } from "@/lib/crypto";
import { demoEngagement } from "@/lib/engagement";
import { parseFacebookEngagement } from "@/lib/platforms/facebook";
import { classifyFacebookResponse } from "@/lib/platforms/facebook-classify";
import { classifyResponse } from "@/lib/platforms/linkedin-classify";
import { escapeCommentary } from "@/lib/platforms/linkedin-format";
import { classifyNetworkError, parseRetryAfter } from "@/lib/platforms/shared";
import { redact } from "@/lib/log";
import { acceptImage, MAX_IMAGE_BYTES, sniffImage } from "@/lib/media";
import { contentHash } from "@/lib/posts";
import { retryDelaySeconds } from "@/lib/retry";

describe("token storage", () => {
  it("round-trips without keeping plaintext", () => {
    const sealed = encrypt("secret-token", "workspace-a");
    expect(sealed).not.toContain("secret-token");
    expect(decrypt(sealed, "workspace-a")).toBe("secret-token");
  });

  it("rejects tampering and use in another workspace", () => {
    const sealed = encrypt("secret-token", "workspace-a");
    const [version, iv, tag, body] = sealed.split(".");
    const flipped = Buffer.from(body!, "base64url");
    flipped[0]! ^= 1;
    expect(() => decrypt([version, iv, tag, flipped.toString("base64url")].join("."), "workspace-a")).toThrow();
    expect(() => decrypt(sealed, "workspace-b")).toThrow();
  });

  it("detects a forged session cookie", () => {
    const cookie = sign("abc");
    expect(unsign(cookie)).toBe("abc");
    expect(unsign(cookie.replace("abc", "abd"))).toBeNull();
  });

  it("keeps secrets out of logs", () => {
    expect(redact({ accessToken: "x", nested: { client_secret: "y", ok: 1 } })).toEqual({
      accessToken: "[redacted]",
      nested: { client_secret: "[redacted]", ok: 1 },
    });
  });
});

describe("retry delays", () => {
  const delay = (attempt: number, retryAfterSeconds?: number) =>
    retryDelaySeconds({ attempt, baseSeconds: 30, maxSeconds: 900, retryAfterSeconds, random: () => 0 });

  it("doubles each time and stops at the cap", () => {
    expect([1, 2, 3, 4, 5, 10].map((n) => delay(n))).toEqual([30, 60, 120, 240, 480, 900]);
  });

  it("never retries sooner than Retry-After", () => {
    expect(delay(1, 600)).toBe(600);
  });

  it("reads both Retry-After formats", () => {
    expect(parseRetryAfter("12")).toBe(12);
    expect(parseRetryAfter(new Date(10_000).toUTCString(), 4_000)).toBe(6);
    expect(parseRetryAfter(null)).toBeUndefined();
  });
});

describe("classifying LinkedIn's answers", () => {
  const classify = (status: number, body = "{}", attempt = 1, headers: Record<string, string> = {}) =>
    classifyResponse(status, new Headers(headers), body, attempt);

  it("reads the post id from a 201", () => {
    expect(classify(201, "", 1, { "x-restli-id": "urn:li:share:1" })).toEqual({
      kind: "published",
      urn: "urn:li:share:1",
    });
  });

  it.each([409, 429, 500, 503])("retries HTTP %i", (status) => {
    expect(classify(status).kind).toBe("retryable");
  });

  it.each([400, 401, 403, 422])("fails HTTP %i for good", (status) => {
    expect(classify(status).kind).toBe("permanent");
  });

  it.each([408, 502, 504])("does not guess after HTTP %i", (status) => {
    expect(classify(status).kind).toBe("unknown");
  });

  it("treats a duplicate rejection on a retry as proof it is live", () => {
    const body = JSON.stringify({ message: "Content is a duplicate of urn:li:share:99" });
    expect(classify(422, body, 2)).toMatchObject({ kind: "published", urn: "urn:li:share:99", reconciled: true });
    expect(classify(422, body, 1)).toMatchObject({ kind: "permanent", code: "DUPLICATE_CONTENT" });
  });

  it("separates 'never sent' from 'sent but unanswered'", () => {
    expect(classifyNetworkError({ cause: { code: "ECONNREFUSED" } }).kind).toBe("retryable");
    expect(classifyNetworkError({ cause: { code: "ECONNRESET" } }).kind).toBe("unknown");
    expect(classifyNetworkError({ name: "TimeoutError" }).kind).toBe("unknown");
  });
});

describe("post text", () => {
  it("escapes LinkedIn's reserved characters but keeps hashtags", () => {
    expect(escapeCommentary("Shipped (v2) *today* #build_in_public")).toBe(
      "Shipped \\(v2\\) \\*today\\* #build_in_public",
    );
    expect(escapeCommentary("a\\b [x] {y} <z> @me ~ | # end_")).toBe(
      "a\\\\b \\[x\\] \\{y\\} \\<z\\> \\@me \\~ \\| \\# end\\_",
    );
  });

  it("ignores whitespace when comparing content", () => {
    expect(contentHash("hello  world\n")).toBe(contentHash("hello world"));
    expect(contentHash("hello world!")).not.toBe(contentHash("hello world"));
  });
});

describe("classifying Facebook's answers", () => {
  const classify = (status: number, error?: object, attempt = 1) =>
    classifyFacebookResponse(status, JSON.stringify(error ? { error } : { id: "123_456" }), attempt);

  it("reads the post id", () => {
    expect(classify(200)).toEqual({ kind: "published", urn: "123_456" });
  });

  it.each([1, 2])("retries temporary error %i", (code) => {
    expect(classify(500, { code, message: "x" }).kind).toBe("retryable");
  });

  it.each([4, 17, 32, 613, 80001])("retries throttling code %i", (code) => {
    expect(classify(400, { code, message: "x" }).kind).toBe("retryable");
  });

  it("stops on a rejected token or missing permission", () => {
    expect(classify(400, { code: 190, message: "x" })).toMatchObject({ kind: "permanent", code: "TOKEN_REJECTED" });
    expect(classify(403, { code: 200, message: "x" })).toMatchObject({ kind: "permanent", code: "FORBIDDEN" });
  });

  it("treats a duplicate rejection on a retry as proof it is live", () => {
    expect(classify(400, { code: 506, message: "Duplicate status message" }, 2)).toMatchObject({
      kind: "published",
      reconciled: true,
    });
    expect(classify(400, { code: 506, message: "Duplicate status message" }, 1)).toMatchObject({
      kind: "permanent",
      code: "DUPLICATE_CONTENT",
    });
  });

  it("does not guess when Facebook gives no verdict", () => {
    expect(classifyFacebookResponse(502, "<html>Bad gateway</html>", 1).kind).toBe("unknown");
    expect(classifyFacebookResponse(404, "{}", 1).kind).toBe("permanent");
  });
});

describe("engagement numbers", () => {
  const node = {
    shares: { count: 2 },
    reactions: { summary: { total_count: 9 } },
    comments: {
      summary: { total_count: 3 },
      data: [
        { message: "Nice one", created_time: "2026-12-12T10:00:00+0000", from: { name: "Ada" } },
        { created_time: "2026-12-12T10:01:00+0000" }, // no text: skipped
        { message: "No author shown" },
      ],
    },
  };

  it("reads counts and comments from a Facebook post", () => {
    expect(parseFacebookEngagement(node, "full")).toEqual({
      reactions: 9,
      comments: 3,
      shares: 2,
      commentsVisible: true,
      commentsKnown: true,
      reactionsKnown: true,
      recent: [
        { author: "Ada", text: "Nice one", at: "2026-12-12T10:00:00+0000" },
        { author: null, text: "No author shown", at: null },
      ],
    });
  });

  it("treats missing fields as zero", () => {
    expect(parseFacebookEngagement({}, "shares")).toMatchObject({
      reactions: 0,
      comments: 0,
      shares: 0,
      recent: [],
      reactionsKnown: false,
      commentsKnown: false,
    });
  });

  it("makes demo numbers repeatable, growing, then steady", () => {
    const published_at = new Date("2026-12-12T10:00:00Z");
    const at = (minutes: number) => demoEngagement({ id: "post-1", published_at }, new Date(published_at.getTime() + minutes * 60_000));
    expect(at(10)).toEqual(at(10));
    expect(at(0).reactions).toBe(0);
    expect(at(2).reactions).toBeLessThan(at(10).reactions);
    expect(at(10).reactions).toBeLessThanOrEqual(at(120).reactions);
    expect(at(120).comments).toBe(at(120).recent.length);
    expect(at(120).source).toBe("demo");
  });
});

describe("pictures", () => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32)]);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
  const gif = Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(32)]);

  it("recognises pictures by their contents, not their names", () => {
    expect(sniffImage(jpeg)).toBe("image/jpeg");
    expect(sniffImage(png)).toBe("image/png");
    expect(sniffImage(gif)).toBe("image/gif");
    expect(sniffImage(Buffer.from("<svg onload=alert(1)>"))).toBeNull();
    expect(sniffImage(Buffer.from("%PDF-1.7"))).toBeNull();
  });

  it("accepts good pictures and explains what is wrong with bad ones", () => {
    expect(acceptImage(png, "a.png")).toMatchObject({ mime: "image/png", sha256: expect.any(String) });
    expect(() => acceptImage(Buffer.alloc(0), "empty.png")).toThrow(/empty/);
    expect(() => acceptImage(Buffer.from("not a picture"), "x.jpg")).toThrow(/JPG, PNG or GIF/);
    expect(() => acceptImage(Buffer.concat([jpeg, Buffer.alloc(MAX_IMAGE_BYTES)]), "big.jpg")).toThrow(/larger than 8 MB/);
  });

  it("treats the same words with different pictures as different posts", () => {
    expect(contentHash("hello", ["a"])).not.toBe(contentHash("hello"));
    expect(contentHash("hello", ["a"])).not.toBe(contentHash("hello", ["b"]));
    expect(contentHash("hello", ["a", "b"])).not.toBe(contentHash("hello", ["b", "a"]));
    expect(contentHash("hello  world", ["a"])).toBe(contentHash("hello world", ["a"]));
    expect(contentHash("hello")).toBe(contentHash("hello", [])); // text-only posts are unchanged
  });
});
