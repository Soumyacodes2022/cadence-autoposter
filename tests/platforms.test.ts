import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkspace, getConnection, readAccessToken, saveConnection } from "@/lib/connections";
import { closeDb, db, migrate } from "@/lib/db";
import { engagementFor, refreshPostEngagement } from "@/lib/engagement";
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
  it("asks for permission to read reactions and comments only when switched on", async () => {
    process.env.FACEBOOK_READ_ENGAGEMENT = "true";
    try {
      const url = new URL(await beginOAuth(await createWorkspace(), "facebook", credentials));
      expect(url.searchParams.get("scope")).toContain("pages_read_user_content");
    } finally {
      delete process.env.FACEBOOK_READ_ENGAGEMENT;
    }
  });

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

describe("reading engagement back from Facebook", () => {
  async function publishedFacebookPost() {
    const workspaceId = await createWorkspace();
    await saveConnection({
      workspaceId,
      platform: "facebook",
      mode: "live",
      accountId: "111",
      displayName: "Acme",
      avatarUrl: null,
      accessToken: "page-token",
      scopes: "",
      expiresInSeconds: null,
    });
    const { posts } = await createPosts({
      workspaceId,
      platforms: ["facebook"],
      content: "Numbers please",
      scheduledAt: new Date(Date.now() + 60_000),
      idempotencyKey: crypto.randomUUID(),
    });
    await db().query(
      "UPDATE posts SET status = 'published', remote_post_id = '111_222', published_at = now() WHERE id = $1",
      [posts[0]!.id],
    );
    const { rows } = await db().query("SELECT * FROM posts WHERE id = $1", [posts[0]!.id]);
    return rows[0];
  }

  it("stores counts and comments, using the Page token", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      calls.push(String(url));
      return Response.json({
        shares: { count: 1 },
        reactions: { summary: { total_count: 7 } },
        comments: { summary: { total_count: 1 }, data: [{ message: "Great", from: { name: "Ada" } }] },
      });
    });
    const post = await publishedFacebookPost();

    expect(await refreshPostEngagement(post)).toBeNull();

    const { rows } = await db().query("SELECT * FROM post_metrics WHERE post_id = $1", [post.id]);
    expect(rows[0]).toMatchObject({ reactions: 7, comments: 1, shares: 1, comments_visible: true });
    expect(rows[0].recent_comments).toEqual([{ author: "Ada", text: "Great", at: null }]);
    expect(calls[0]).toContain("graph.facebook.com/v27.0/111_222");
    expect(calls[0]).toContain("access_token=page-token");
  });

  it("still shows the share count when Facebook blocks reactions and comments", async () => {
    // Real behaviour seen with a Page token that lacks pages_read_user_content.
    const requested: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      requested.push(decodeURIComponent(String(url)));
      return /reactions|comments/.test(String(url))
        ? Response.json({ error: { code: 10, message: "needs pages_read_user_content" } }, { status: 403 })
        : Response.json({ shares: { count: 1 } });
    });
    const post = await publishedFacebookPost();

    expect(await refreshPostEngagement(post)).toBeNull();

    const { rows } = await db().query("SELECT * FROM post_metrics WHERE post_id = $1", [post.id]);
    expect(rows[0]).toMatchObject({
      shares: 1,
      reactions_known: false,
      comments_known: false,
      comments_visible: false,
      note: null,
    });
    expect(requested).toHaveLength(2); // the blocked attempt, then shares only
    expect(requested[1]).not.toMatch(/reactions|comments/);
  });

  it("falls back to the comment count when only the detailed request fails", async () => {
    let call = 0;
    vi.stubGlobal("fetch", async () => {
      call += 1;
      return call === 1
        ? Response.json({ error: { code: 100, message: "bad field" } }, { status: 400 })
        : Response.json({ reactions: { summary: { total_count: 4 } }, comments: { summary: { total_count: 2 } } });
    });
    const post = await publishedFacebookPost();

    expect(await refreshPostEngagement(post)).toBeNull();

    const { rows } = await db().query("SELECT * FROM post_metrics WHERE post_id = $1", [post.id]);
    expect(rows[0]).toMatchObject({ reactions: 4, comments: 2, comments_visible: false, comments_known: true, reactions_known: true });
  });

  it("keeps the old numbers and records why a refresh failed", async () => {
    const post = await publishedFacebookPost();
    vi.stubGlobal("fetch", async () => Response.json({ reactions: { summary: { total_count: 5 } } }));
    await refreshPostEngagement(post);

    vi.stubGlobal("fetch", async () => Response.json({ error: { code: 190, message: "expired" } }, { status: 400 }));
    expect(await refreshPostEngagement(post)).toMatch(/Reconnect your Page/);

    const { rows } = await db().query("SELECT * FROM post_metrics WHERE post_id = $1", [post.id]);
    expect(rows[0]).toMatchObject({ reactions: 5 });
    expect(rows[0].note).toMatch(/Reconnect/);
  });

  it("only refreshes live Facebook posts", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("should not be called");
    });
    const post = await publishedFacebookPost();
    expect(await refreshPostEngagement({ ...post, platform: "linkedin" })).toBeNull();
    expect(await refreshPostEngagement({ ...post, mode: "demo" })).toBeNull();
  });
});

describe("what each kind of post shows for engagement", () => {
  it("explains LinkedIn, waits for Facebook, and simulates demo posts", async () => {
    const workspaceId = await createWorkspace();
    const base = {
      workspace_id: workspaceId,
      status: "published",
      author_id: "a",
      content: "x",
      scheduled_at: new Date(),
      published_at: new Date(Date.now() - 600_000),
      remote_post_id: "id",
    };
    const make = (id: string, platform: string, mode: string) => ({ ...base, id, platform, mode }) as never;

    const views = await engagementFor([
      make("00000000-0000-0000-0000-000000000001", "linkedin", "live"),
      make("00000000-0000-0000-0000-000000000002", "facebook", "live"),
      make("00000000-0000-0000-0000-000000000003", "linkedin", "demo"),
    ]);

    expect(views.get("00000000-0000-0000-0000-000000000001")).toMatchObject({ state: "unavailable" });
    expect(views.get("00000000-0000-0000-0000-000000000002")).toEqual({ state: "pending" });
    expect(views.get("00000000-0000-0000-0000-000000000003")).toMatchObject({ state: "ready", source: "demo" });
  });
});
