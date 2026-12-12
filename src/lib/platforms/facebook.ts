import { config } from "../config";
import { classifyFacebookResponse } from "./facebook-classify";
import { classifyNetworkError } from "./shared";
import type { Publisher } from "./types";

/** Posting to a Page needs these. Personal timelines cannot be posted to by API. */
export const FACEBOOK_SCOPES = ["pages_show_list", "pages_manage_posts", "pages_read_engagement"];
export const PUBLISH_TIMEOUT_MS = 20_000;

const graph = () => `https://graph.facebook.com/${config.facebookApiVersion}`;

export type FacebookPage = { id: string; name: string; token: string; picture: string | null };

export function facebookAuthorizationUrl(clientId: string, state: string): string {
  const url = new URL(`https://www.facebook.com/${config.facebookApiVersion}/dialog/oauth`);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: config.redirectUri("facebook"),
    state,
    scope: FACEBOOK_SCOPES.join(","),
    response_type: "code",
  }).toString();
  return url.toString();
}

async function graphGet<T>(path: string, params: Record<string, string>): Promise<T> {
  const response = await fetch(`${graph()}${path}?${new URLSearchParams(params)}`, {
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await response.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
  if (!response.ok || !data || data.error) {
    // Only Facebook's own message is kept; the request URL (with secrets) never is.
    throw new Error(`Facebook: ${data?.error?.message ?? `HTTP ${response.status}`}`);
  }
  return data;
}

/** Code -> short-lived user token -> long-lived (about 60 day) user token. */
export async function facebookExchangeCode(code: string, clientId: string, clientSecret: string) {
  const short = await graphGet<{ access_token: string }>("/oauth/access_token", {
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: config.redirectUri("facebook"),
    code,
  });
  const long = await graphGet<{ access_token: string }>("/oauth/access_token", {
    grant_type: "fb_exchange_token",
    client_id: clientId,
    client_secret: clientSecret,
    fb_exchange_token: short.access_token,
  });
  return long.access_token;
}

export async function facebookGrantedScopes(userToken: string): Promise<string[]> {
  const data = await graphGet<{ data: { permission: string; status: string }[] }>("/me/permissions", {
    access_token: userToken,
  });
  return data.data.filter((p) => p.status === "granted").map((p) => p.permission);
}

/**
 * The Pages this person manages. Page tokens fetched with a long-lived user
 * token do not expire, so the connection does not need refreshing.
 */
export async function facebookPages(userToken: string): Promise<FacebookPage[]> {
  const data = await graphGet<{
    data: { id: string; name: string; access_token?: string; picture?: { data?: { url?: string } } }[];
  }>("/me/accounts", {
    access_token: userToken,
    fields: "id,name,access_token,picture{url}",
    limit: "50",
  });
  return data.data
    .filter((page) => page.access_token)
    .map((page) => ({
      id: page.id,
      name: page.name,
      token: page.access_token!,
      picture: page.picture?.data?.url ?? null,
    }));
}

export const publishToFacebook: Publisher = async ({ accessToken, accountId, content, attempt }) => {
  try {
    const response = await fetch(`${graph()}/${encodeURIComponent(accountId)}/feed`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ message: content, access_token: accessToken }),
      signal: AbortSignal.timeout(PUBLISH_TIMEOUT_MS),
      redirect: "error",
    });
    const body = await response.text().catch(() => "");
    return classifyFacebookResponse(response.status, body, attempt);
  } catch (error) {
    return classifyNetworkError(error, "Facebook");
  }
};
