import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkspace, getConnection, readAccessToken } from "@/lib/connections";
import { closeDb, db, migrate } from "@/lib/db";
import { publishToLinkedIn } from "@/lib/linkedin/client";
import { beginOAuth, completeOAuth } from "@/lib/oauth";

// LinkedIn itself is stubbed: these pin down exactly what we send it.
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

function stubLinkedIn(scope = "openid,profile,w_member_social") {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith("/accessToken")) {
      return Response.json({ access_token: "linkedin-token", expires_in: 5_184_000, scope });
    }
    if (String(url).endsWith("/userinfo")) return Response.json({ sub: "abc123", name: "Ada" });
    return new Response(null, { status: 201, headers: { "x-restli-id": "urn:li:share:7" } });
  });
  return calls;
}

const stateOf = (url: string) => new URL(url).searchParams.get("state")!;

describe("OAuth", () => {
  it("builds the authorization URL without leaking the secret", async () => {
    const url = new URL(await beginOAuth(await createWorkspace(), credentials));
    expect(url.origin + url.pathname).toBe("https://www.linkedin.com/oauth/v2/authorization");
    expect(url.searchParams.get("scope")).toBe("openid profile w_member_social");
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:3000/api/oauth/linkedin/callback");
    expect(url.toString()).not.toContain("secret-1");
  });

  it("stores the token encrypted and forgets the client secret", async () => {
    const workspaceId = await createWorkspace();
    const state = stateOf(await beginOAuth(workspaceId, credentials));
    stubLinkedIn();

    expect(await completeOAuth(workspaceId, "code", state)).toBe(workspaceId);

    const connection = (await getConnection(workspaceId))!;
    expect(connection.access_token_enc).not.toContain("linkedin-token");
    expect(readAccessToken(connection)).toBe("linkedin-token");
    expect((await db().query("SELECT 1 FROM oauth_states")).rowCount).toBe(0);
  });

  it("accepts a state once, and only from the session that started it", async () => {
    const workspaceId = await createWorkspace();
    const state = stateOf(await beginOAuth(workspaceId, credentials));
    stubLinkedIn();

    await expect(completeOAuth(await createWorkspace(), "code", state)).rejects.toMatchObject({ code: "BAD_STATE" });
    await completeOAuth(workspaceId, "code", state);
    await expect(completeOAuth(workspaceId, "code", state)).rejects.toMatchObject({ code: "BAD_STATE" });
  });

  it("returns a member to their earlier workspace", async () => {
    stubLinkedIn();
    const first = await createWorkspace();
    await completeOAuth(first, "code", stateOf(await beginOAuth(first, credentials)));
    const second = await createWorkspace();
    expect(await completeOAuth(second, "code", stateOf(await beginOAuth(second, credentials)))).toBe(first);
  });

  it("refuses a token that cannot post", async () => {
    const workspaceId = await createWorkspace();
    const state = stateOf(await beginOAuth(workspaceId, credentials));
    stubLinkedIn("openid,profile");
    await expect(completeOAuth(workspaceId, "code", state)).rejects.toMatchObject({ code: "MISSING_SCOPE" });
  });
});

describe("publish request", () => {
  it("matches the Posts API contract", async () => {
    const calls = stubLinkedIn();
    const result = await publishToLinkedIn({
      accessToken: "linkedin-token",
      authorSub: "abc123",
      content: "Done (finally) #shipping",
      scenario: null,
      attempt: 1,
    });

    expect(result).toEqual({ kind: "published", urn: "urn:li:share:7" });
    expect(calls[0]!.url).toBe("https://api.linkedin.com/rest/posts");
    expect(calls[0]!.init.headers).toMatchObject({
      Authorization: "Bearer linkedin-token",
      "LinkedIn-Version": "202611",
      "X-Restli-Protocol-Version": "2.0.0",
    });
    expect(JSON.parse(calls[0]!.init.body as string)).toMatchObject({
      author: "urn:li:person:abc123",
      commentary: "Done \\(finally\\) #shipping",
      visibility: "PUBLIC",
      lifecycleState: "PUBLISHED",
    });
  });
});
