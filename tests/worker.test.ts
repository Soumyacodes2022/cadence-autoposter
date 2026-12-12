import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, deleteConnection, saveConnection } from "@/lib/connections";
import { closeDb, db, migrate } from "@/lib/db";
import type { PublishResult, Publisher } from "@/lib/platforms/types";
import { acceptImage } from "@/lib/media";
import { createPosts, deletePost, markPublished, retryPost, type PostRow } from "@/lib/posts";
import { claimNextPost, processPost, runDuePosts, type Publishers } from "@/worker/engine";

beforeAll(migrate);
afterAll(closeDb);
beforeEach(async () => {
  await db().query("TRUNCATE workspaces CASCADE");
});

const published: PublishResult = { kind: "published", urn: "urn:li:share:1" };
const busy: PublishResult = { kind: "retryable", code: "HTTP_503", message: "Busy.", httpStatus: 503 };

/** A publisher that returns the given results in order and counts its calls. */
function fake(...results: PublishResult[]) {
  const calls: string[] = [];
  const publish: Publisher = async ({ content, beforeSend }) => {
    calls.push(content);
    await beforeSend();
    await new Promise((resolve) => setTimeout(resolve, 20));
    return results[Math.min(calls.length, results.length) - 1]!;
  };
  return { calls, publishers: { linkedin: publish, facebook: publish, demo: publish } as Publishers };
}

async function connectedWorkspace() {
  const workspaceId = await createWorkspace();
  await saveConnection({
    workspaceId,
    platform: "linkedin",
    mode: "live",
    accountId: `member-${workspaceId}`,
    displayName: "Test",
    avatarUrl: null,
    accessToken: "token",
    scopes: "w_member_social",
    expiresInSeconds: 86_400,
  });
  return workspaceId;
}

const schedule = async (workspaceId: string, content = "Hello", idempotencyKey: string = randomUUID()) => {
  const { posts } = await createPosts({
    workspaceId,
    platforms: ["linkedin"],
    content,
    scheduledAt: new Date(Date.now() - 1000),
    idempotencyKey,
  });
  return { post: posts[0]! };
};

async function load(id: string) {
  const { rows } = await db().query<PostRow>("SELECT * FROM posts WHERE id = $1", [id]);
  return rows[0]!;
}

/** Skips the backoff wait instead of sleeping through it. */
const makeDue = (id: string) => db().query("UPDATE posts SET next_attempt_at = now() WHERE id = $1", [id]);
const expireLease = (id: string) =>
  db().query("UPDATE posts SET lock_expires_at = now() - interval '1 second' WHERE id = $1", [id]);

describe("publishing", () => {
  it("publishes a due post exactly once", async () => {
    const { post } = await schedule(await connectedWorkspace());
    const { calls, publishers } = fake(published);

    await runDuePosts(publishers);
    await runDuePosts(publishers);

    expect(calls).toHaveLength(1);
    expect(await load(post.id)).toMatchObject({
      status: "published",
      remote_post_id: "urn:li:share:1",
      attempt_count: 1,
      lock_token: null,
    });
  });

  it("leaves future posts alone", async () => {
    const workspaceId = await connectedWorkspace();
    await createPosts({
      workspaceId,
      platforms: ["linkedin"],
      content: "Later",
      scheduledAt: new Date(Date.now() + 3_600_000),
      idempotencyKey: randomUUID(),
    });
    const { calls, publishers } = fake(published);
    await runDuePosts(publishers);
    expect(calls).toHaveLength(0);
  });

  it("never lets concurrent workers send the same post twice", async () => {
    const workspaceId = await connectedWorkspace();
    for (let i = 0; i < 10; i++) await schedule(workspaceId, `Post ${i}`);
    const { calls, publishers } = fake(published);

    await Promise.all(Array.from({ length: 5 }, () => runDuePosts(publishers)));

    expect(calls).toHaveLength(10);
    expect(new Set(calls).size).toBe(10);
  });
});

describe("retries", () => {
  it("backs off after temporary errors, then succeeds", async () => {
    const { post } = await schedule(await connectedWorkspace());
    const { calls, publishers } = fake(busy, busy, published);
    const waits: number[] = [];

    for (let i = 0; i < 2; i++) {
      await runDuePosts(publishers);
      const row = await load(post.id);
      expect(row.status).toBe("scheduled");
      waits.push(row.next_attempt_at.getTime() - Date.now());
      await runDuePosts(publishers); // not due yet
      await makeDue(post.id);
    }
    await runDuePosts(publishers);

    expect(waits[1]!).toBeGreaterThan(waits[0]! * 1.5);
    expect(calls).toHaveLength(3);
    expect((await load(post.id)).status).toBe("published");
  });

  it("gives up after the attempt limit and can be retried by hand", async () => {
    const workspaceId = await connectedWorkspace();
    const { post } = await schedule(workspaceId);
    const { calls, publishers } = fake(busy);

    for (let i = 0; i < 8; i++) {
      await makeDue(post.id);
      await runDuePosts(publishers);
    }
    expect(calls).toHaveLength(5);
    expect(await load(post.id)).toMatchObject({ status: "failed", outcome_unknown: false });

    await retryPost(workspaceId, post.id, false);
    await runDuePosts(fake(published).publishers);
    expect(await load(post.id)).toMatchObject({ status: "published", attempt_count: 6 });
  });

  it("does not retry a permanent rejection", async () => {
    const { post } = await schedule(await connectedWorkspace());
    const { calls, publishers } = fake({ kind: "permanent", code: "HTTP_422", message: "No." });
    await runDuePosts(publishers);
    await runDuePosts(publishers);
    expect(calls).toHaveLength(1);
    expect((await load(post.id)).status).toBe("failed");
  });

  it("fails cleanly when the account was disconnected", async () => {
    const workspaceId = await connectedWorkspace();
    const { post } = await schedule(workspaceId);
    await deleteConnection(workspaceId, "linkedin");
    const { calls, publishers } = fake(published);
    await runDuePosts(publishers);
    expect(calls).toHaveLength(0);
    expect(await load(post.id)).toMatchObject({ status: "failed", last_error_code: "NOT_CONNECTED" });
  });
});

describe("duplicate protection", () => {
  it("treats a repeated submit as the same post", async () => {
    const workspaceId = await connectedWorkspace();
    const key = randomUUID();
    const [a, b] = await Promise.all([schedule(workspaceId, "Once", key), schedule(workspaceId, "Once", key)]);
    expect(a.post.id).toBe(b.post.id);
  });

  it("refuses the same text while it is queued or just published", async () => {
    const workspaceId = await connectedWorkspace();
    await schedule(workspaceId, "Same  words");
    await expect(schedule(workspaceId, "Same words")).rejects.toMatchObject({ code: "DUPLICATE_POST" });
    await runDuePosts(fake(published).publishers);
    await expect(schedule(workspaceId, "Same words")).rejects.toMatchObject({ code: "DUPLICATE_POST" });
  });

  it("holds an unknown outcome for a human", async () => {
    const workspaceId = await connectedWorkspace();
    const { post } = await schedule(workspaceId);
    const { calls, publishers } = fake({ kind: "unknown", code: "TimeoutError", message: "No answer." });
    await runDuePosts(publishers);
    await runDuePosts(publishers);

    expect(calls).toHaveLength(1);
    expect(await load(post.id)).toMatchObject({ status: "failed", outcome_unknown: true });
    await expect(schedule(workspaceId)).rejects.toMatchObject({ code: "DUPLICATE_POST" });
    await expect(retryPost(workspaceId, post.id, false)).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });

    await markPublished(workspaceId, post.id);
    expect(await load(post.id)).toMatchObject({ status: "published", outcome_unknown: false });
  });

  it("will not cancel a post that is being sent", async () => {
    const workspaceId = await connectedWorkspace();
    const { post } = await schedule(workspaceId);
    await claimNextPost();
    await expect(deletePost(workspaceId, post.id)).rejects.toMatchObject({ code: "NOT_CANCELLABLE" });
  });
});

describe("crashed workers", () => {
  it("re-queues a post that was claimed but never sent", async () => {
    const { post } = await schedule(await connectedWorkspace());
    await claimNextPost();
    await expireLease(post.id);

    const { calls, publishers } = fake(published);
    await runDuePosts(publishers);

    expect(calls).toHaveLength(1);
    expect((await load(post.id)).status).toBe("published");
  });

  it("does not re-send when the worker died after sending", async () => {
    const { post } = await schedule(await connectedWorkspace());
    await claimNextPost();
    await db().query("UPDATE posts SET send_started_at = now() WHERE id = $1", [post.id]);
    await expireLease(post.id);

    const { calls, publishers } = fake(published);
    await runDuePosts(publishers);

    expect(calls).toHaveLength(0);
    expect(await load(post.id)).toMatchObject({
      status: "failed",
      outcome_unknown: true,
      last_error_code: "WORKER_LOST_AFTER_SEND",
    });
  });

  it("stops a worker that lost its lease before it sends", async () => {
    const { post } = await schedule(await connectedWorkspace());
    const stale = await claimNextPost();
    await expireLease(post.id);

    const { calls, publishers } = fake(published);
    await runDuePosts(publishers); // another worker recovers and publishes
    await processPost(stale!, publishers); // the stalled one wakes up

    expect(calls).toHaveLength(1);
  });
});

describe("posts with pictures", () => {
  const picture = acceptImage(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("pic")]), "pic.png");
  const withPicture = (workspaceId: string) =>
    createPosts({
      workspaceId,
      platforms: ["linkedin"],
      content: "Look at this",
      scheduledAt: new Date(Date.now() - 1000),
      idempotencyKey: randomUUID(),
      images: [picture],
    }).then(({ posts }) => posts[0]!);

  const sendMark = async (id: string) =>
    (await db().query("SELECT send_started_at FROM posts WHERE id = $1", [id])).rows[0].send_started_at as Date | null;

  it("hands the pictures over and marks the send only when the publisher says it is about to create the post", async () => {
    const post = await withPicture(await connectedWorkspace());
    const seen: { images: number; markedBefore: boolean; markedAfter: boolean } = { images: 0, markedBefore: true, markedAfter: false };
    const publish: Publisher = async ({ images, beforeSend }) => {
      seen.images = images.length;
      seen.markedBefore = (await sendMark(post.id)) !== null;
      await beforeSend();
      seen.markedAfter = (await sendMark(post.id)) !== null;
      return published;
    };

    await runDuePosts({ linkedin: publish, facebook: publish, demo: publish });

    expect(seen).toEqual({ images: 1, markedBefore: false, markedAfter: true });
    expect((await load(post.id)).status).toBe("published");
  });

  it("simply retries when something breaks while the pictures are still being prepared", async () => {
    const post = await withPicture(await connectedWorkspace());
    const crash: Publisher = async () => {
      throw new Error("disk exploded");
    };

    await runDuePosts({ linkedin: crash, facebook: crash, demo: crash });

    // Nothing could have been posted yet, so it is queued again, not held for review.
    expect(await load(post.id)).toMatchObject({ status: "scheduled", outcome_unknown: false, send_started_at: null });
  });

  it("holds the post for review if it breaks after the point of no return", async () => {
    const post = await withPicture(await connectedWorkspace());
    const crashAfter: Publisher = async ({ beforeSend }) => {
      await beforeSend();
      throw new Error("connection reset");
    };

    await runDuePosts({ linkedin: crashAfter, facebook: crashAfter, demo: crashAfter });

    expect(await load(post.id)).toMatchObject({ status: "failed", outcome_unknown: true });
  });
});
