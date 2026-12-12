import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkspace, getConnection, readAccessToken, saveConnection } from "@/lib/connections";
import { closeDb, db, migrate } from "@/lib/db";
import { beginOAuth, choosePage, completeOAuth, pendingPageChoice } from "@/lib/oauth";
import { publishToFacebook } from "@/lib/platforms/facebook";
import { publishToLinkedIn } from "@/lib/platforms/linkedin";
import type { Platform } from "@/lib/platforms/types";
import { createPosts } from "@/lib/posts";

// LinkedIn and Facebook are stubbed: these pin down exactly what we send them.
beforeAll(async () => {
  process.env.APP_URL = "http://localhost:3000";
  await migrate();
});
afterAll(closeDb);
beforeEach(async () => {
  await db().query("TRUNCATE workspaces CASCADE");
});
afterEach(() => vi.unstubAllGlobals());

const credentials = { clientId: "client-1", clientSecret: "secret-1" };
const stateOf = (url: string) => new URL(url).searchParams.get("state")!;

type Call = { url: string; init?: RequestInit };

function stubPlatforms(options: { scope?: string; pages?: object[]; granted?: string[] } = {}) {
  const calls: Call[] = [];
  const pages = options.pages ?? [
    { id: "111", name: "Acme Studio", access_token: "page-token", picture: { data: { url: "https://x/y.png" } } },
  ];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith("/oauth/v2/accessToken")) {
      return Response.json({
        access_token: "linkedin-token",
        expires_in: 5_184_000,
        scope: options.scope ?? "openid,profile,w_member_social",
      });
    }
    if (url.endsWith("/userinfo")) return Response.json({ sub: "abc123", name: "Ada" });
    if (url.includes("/rest/posts")) {
      return new Response(null, { status: 201, headers: { "x-restli-id": "urn:li:share:7" } });
    }
    if (url.includes("/oauth/access_token")) return Response.json({ access_token: "user-token" });
    if (url.includes("/me/permissions")) {
      const granted = options.granted ?? ["pages_manage_posts", "pages_show_list"];
      return Response.json({ data: granted.map((permission) => ({ permission, status: "granted" })) });
    }
    if (url.includes("/me/accounts")) return Response.json({ data: pages });
    if (url.endsWith("/feed")) return Response.json({ id: "111_222" });
    throw new Error(`Unexpected request: ${url}`);
  });
  return calls;
}

describe("LinkedIn OAuth", () => {
  it("builds the authorization URL without leaking the secret", async () => {
    const url = new URL(await beginOAuth(await createWorkspace(), "linkedin", credentials));
    expect(url.origin + url.pathname).toBe("https://www.linkedin.com/oauth/v2/authorization");
    expect(url.searchParams.get("scope")).toBe("openid profile w_member_social");
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:3000/api/oauth/linkedin/callback");
    expect(url.toString()).not.toContain("secret-1");
  });

  it("stores the token encrypted and forgets the client secret", async () => {
    const workspaceId = await createWorkspace();
    const state = stateOf(await beginOAuth(workspaceId, "linkedin", credentials));
    stubPlatforms();

    expect(await completeOAuth(workspaceId, "linkedin", "code", state)).toBe("connected");

    const connection = (await getConnection(workspaceId, "linkedin"))!;
    expect(connection).toMatchObject({ account_id: "abc123", mode: "live" });
    expect(connection.access_token_enc).not.toContain("linkedin-token");
    expect(readAccessToken(connection)).toBe("linkedin-token");
    expect((await db().query("SELECT 1 FROM oauth_states")).rowCount).toBe(0);
  });

  it("accepts a state once, only from its own session and platform", async () => {
    const workspaceId = await createWorkspace();
    const state = stateOf(await beginOAuth(workspaceId, "linkedin", credentials));
    stubPlatforms();

    await expect(completeOAuth(await createWorkspace(), "linkedin", "code", state)).rejects.toMatchObject({
      code: "BAD_STATE",
    });
    await expect(completeOAuth(workspaceId, "facebook", "code", state)).rejects.toMatchObject({ code: "BAD_STATE" });
    await completeOAuth(workspaceId, "linkedin", "code", state);
    await expect(completeOAuth(workspaceId, "linkedin", "code", state)).rejects.toMatchObject({ code: "BAD_STATE" });
  });

  it("refuses a token that cannot post", async () => {
    const workspaceId = await createWorkspace();
    const state = stateOf(await beginOAuth(workspaceId, "linkedin", credentials));
    stubPlatforms({ scope: "openid,profile" });
    await expect(completeOAuth(workspaceId, "linkedin", "code", state)).rejects.toMatchObject({
      code: "MISSING_SCOPE",
    });
  });

  it("moves an account, with its posts, to the browser that just proved ownership", async () => {
    stubPlatforms();
    const first = await createWorkspace();
    await completeOAuth(first, "linkedin", "code", stateOf(await beginOAuth(first, "linkedin", credentials)));
    const { posts } = await createPosts({
      workspaceId: first,
      platforms: ["linkedin"],
      content: "Hello",
      scheduledAt: new Date(Date.now() + 3_600_000),
      idempotencyKey: crypto.randomUUID(),
    });

    const second = await createWorkspace();
    await completeOAuth(second, "linkedin", "code", stateOf(await beginOAuth(second, "linkedin", credentials)));

    expect(await getConnection(first, "linkedin")).toBeNull();
    expect(await getConnection(second, "linkedin")).not.toBeNull();
    const { rows } = await db().query("SELECT workspace_id FROM posts WHERE id = $1", [posts[0]!.id]);
    expect(rows[0].workspace_id).toBe(second);
  });
});

describe("Facebook OAuth", () => {
  it("asks only for what posting to a Page needs", async () => {
    const url = new URL(await beginOAuth(await createWorkspace(), "facebook", credentials));
    expect(url.origin + url.pathname).toBe("https://www.facebook.com/v27.0/dialog/oauth");
    expect(url.searchParams.get("scope")).toBe("pages_show_list,pages_manage_posts,pages_read_engagement");
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:3000/api/oauth/facebook/callback");
  });

  it("connects a single Page and keeps its token encrypted and non-expiring", async () => {
    const workspaceId = await createWorkspace();
    const state = stateOf(await beginOAuth(workspaceId, "facebook", credentials));
    const calls = stubPlatforms();

    expect(await completeOAuth(workspaceId, "facebook", "code", state)).toBe("connected");

    const connection = (await getConnection(workspaceId, "facebook"))!;
    expect(connection).toMatchObject({ account_id: "111", display_name: "Acme Studio", token_expires_at: null });
    expect(connection.access_token_enc).not.toContain("page-token");
    expect(readAccessToken(connection)).toBe("page-token");
    // The login code is exchanged, then upgraded to a long-lived token.
    expect(calls.filter((c) => c.url.includes("/oauth/access_token"))).toHaveLength(2);
    expect(calls.some((c) => c.url.includes("fb_exchange_token"))).toBe(true);
  });

  it("lets the person choose when they manage several Pages", async () => {
    const workspaceId = await createWorkspace();
    const state = stateOf(await beginOAuth(workspaceId, "facebook", credentials));
    stubPlatforms({
      pages: [
        { id: "111", name: "Acme Studio", access_token: "token-a" },
        { id: "222", name: "Acme Labs", access_token: "token-b" },
      ],
    });

    expect(await completeOAuth(workspaceId, "facebook", "code", state)).toBe("choose");
    expect(await getConnection(workspaceId, "facebook")).toBeNull();

    const choices = await pendingPageChoice(workspaceId);
    expect(choices?.map((page) => page.name)).toEqual(["Acme Studio", "Acme Labs"]);
    expect(JSON.stringify(choices)).not.toContain("token-");

    await choosePage(workspaceId, "222");
    expect(readAccessToken((await getConnection(workspaceId, "facebook"))!)).toBe("token-b");
    expect(await pendingPageChoice(workspaceId)).toBeNull();
  });

  it("explains an empty Page list and a missing permission", async () => {
    const workspaceId = await createWorkspace();
    stubPlatforms({ pages: [] });
    await expect(
      completeOAuth(workspaceId, "facebook", "code", stateOf(await beginOAuth(workspaceId, "facebook", credentials))),
    ).rejects.toMatchObject({ code: "NO_PAGES" });

    stubPlatforms({ granted: ["pages_show_list"] });
    await expect(
      completeOAuth(workspaceId, "facebook", "code", stateOf(await beginOAuth(workspaceId, "facebook", credentials))),
    ).rejects.toMatchObject({ code: "MISSING_SCOPE" });
  });
});

describe("publish requests", () => {
  const input = (platform: Platform, content: string) => ({
    platform,
    accessToken: `${platform}-token`,
    accountId: platform === "linkedin" ? "abc123" : "111",
    content,
    scenario: null,
    attempt: 1,
  });

  it("matches the LinkedIn Posts API contract", async () => {
    const calls = stubPlatforms();
    const result = await publishToLinkedIn(input("linkedin", "Done (finally) #shipping"));

    expect(result).toEqual({ kind: "published", urn: "urn:li:share:7" });
    expect(calls[0]!.url).toBe("https://api.linkedin.com/rest/posts");
    expect(calls[0]!.init!.headers).toMatchObject({
      Authorization: "Bearer linkedin-token",
      "LinkedIn-Version": "202611",
      "X-Restli-Protocol-Version": "2.0.0",
    });
    expect(JSON.parse(calls[0]!.init!.body as string)).toMatchObject({
      author: "urn:li:person:abc123",
      commentary: "Done \\(finally\\) #shipping",
      visibility: "PUBLIC",
      lifecycleState: "PUBLISHED",
    });
  });

  it("matches the Facebook Page feed contract, sending the text unescaped", async () => {
    const calls = stubPlatforms();
    const result = await publishToFacebook(input("facebook", "Done (finally) #shipping"));

    expect(result).toEqual({ kind: "published", urn: "111_222" });
    expect(calls[0]!.url).toBe("https://graph.facebook.com/v27.0/111/feed");
    const body = new URLSearchParams(calls[0]!.init!.body as URLSearchParams);
    expect(body.get("message")).toBe("Done (finally) #shipping");
    expect(body.get("access_token")).toBe("facebook-token");
    expect(calls[0]!.url).not.toContain("facebook-token");
  });
});

describe("scheduling to several platforms", () => {
  async function connect(workspaceId: string, platform: Platform) {
    await saveConnection({
      workspaceId,
      platform,
      mode: "live",
      accountId: `${platform}-${workspaceId}`,
      displayName: platform,
      avatarUrl: null,
      accessToken: "t",
      scopes: "",
      expiresInSeconds: platform === "facebook" ? null : 86_400,
    });
  }
  const schedule = (workspaceId: string, platforms: Platform[], key = crypto.randomUUID()) =>
    createPosts({
      workspaceId,
      platforms,
      content: "Both places",
      scheduledAt: new Date(Date.now() + 60_000),
      idempotencyKey: key,
    });

  it("creates one independent post per platform, and replays safely", async () => {
    const workspaceId = await createWorkspace();
    await connect(workspaceId, "linkedin");
    await connect(workspaceId, "facebook");

    const key = crypto.randomUUID();
    const first = await schedule(workspaceId, ["linkedin", "facebook"], key);
    expect(first.posts.map((post) => post.platform).sort()).toEqual(["facebook", "linkedin"]);

    const again = await schedule(workspaceId, ["linkedin", "facebook"], key);
    expect(again.replayed).toBe(true);
    expect(again.posts.map((post) => post.id).sort()).toEqual(first.posts.map((post) => post.id).sort());
  });

  it("creates nothing when one platform is not connected", async () => {
    const workspaceId = await createWorkspace();
    await connect(workspaceId, "linkedin");
    await expect(schedule(workspaceId, ["linkedin", "facebook"])).rejects.toMatchObject({ code: "NOT_CONNECTED" });
    expect((await db().query("SELECT 1 FROM posts")).rowCount).toBe(0);
  });
});
