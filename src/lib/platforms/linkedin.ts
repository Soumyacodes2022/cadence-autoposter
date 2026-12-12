import { config } from "../config";
import { escapeCommentary } from "./linkedin-format";
import { classifyResponse } from "./linkedin-classify";
import { classifyNetworkError } from "./shared";
import type { Publisher } from "./types";

const AUTHORIZE_URL = "https://www.linkedin.com/oauth/v2/authorization";
const TOKEN_URL = "https://www.linkedin.com/oauth/v2/accessToken";
const USERINFO_URL = "https://api.linkedin.com/v2/userinfo";
const POSTS_URL = "https://api.linkedin.com/rest/posts";

export const LINKEDIN_SCOPES = ["openid", "profile", "w_member_social"];
export const PUBLISH_TIMEOUT_MS = 20_000;

export function linkedinAuthorizationUrl(clientId: string, state: string): string {
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: config.redirectUri("linkedin"),
    state,
    scope: LINKEDIN_SCOPES.join(" "),
  }).toString();
  return url.toString();
}

export async function linkedinExchangeCode(code: string, clientId: string, clientSecret: string) {
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: config.redirectUri("linkedin"),
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Token exchange failed (HTTP ${response.status})`);
  const data = (await response.json()) as { access_token: string; expires_in: number; scope?: string };
  return { accessToken: data.access_token, expiresIn: data.expires_in, scope: data.scope ?? "" };
}

export async function linkedinProfile(accessToken: string) {
  const response = await fetch(USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Profile lookup failed (HTTP ${response.status})`);
  const data = (await response.json()) as { sub: string; name?: string; picture?: string };
  return { sub: data.sub, name: data.name ?? "LinkedIn member", picture: data.picture ?? null };
}

export const publishToLinkedIn: Publisher = async ({ accessToken, accountId, content, attempt }) => {
  try {
    const response = await fetch(POSTS_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        "LinkedIn-Version": config.linkedinApiVersion,
        "X-Restli-Protocol-Version": "2.0.0",
      },
      body: JSON.stringify({
        author: `urn:li:person:${accountId}`,
        commentary: escapeCommentary(content),
        visibility: "PUBLIC",
        distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
        lifecycleState: "PUBLISHED",
        isReshareDisabledByAuthor: false,
      }),
      signal: AbortSignal.timeout(PUBLISH_TIMEOUT_MS),
      redirect: "error",
    });
    // The status line is what decides; a body that fails to arrive must not
    // turn a confirmed 201 into "unknown".
    const body = await response.text().catch(() => "");
    return classifyResponse(response.status, response.headers, body, attempt);
  } catch (error) {
    return classifyNetworkError(error, "LinkedIn");
  }
};
