import { config } from "../config";
import { classifyFacebookResponse, classifyFacebookUpload } from "./facebook-classify";
import { classifyNetworkError, classifyUploadError } from "./shared";
import type { PublishImage, Publisher } from "./types";

/** Posting to a Page needs these. Personal timelines cannot be posted to by API. */
export const FACEBOOK_SCOPES = ["pages_show_list", "pages_manage_posts", "pages_read_engagement"];
/**
 * Facebook only shares reactions and comments (other people's content) with apps that
 * hold this permission. Requested only when switched on, because asking for a
 * permission the app does not have breaks sign-in.
 */
export const FACEBOOK_ENGAGEMENT_SCOPE = "pages_read_user_content";
export const PUBLISH_TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 60_000;

const graph = () => `https://graph.facebook.com/${config.facebookApiVersion}`;

export type FacebookPage = { id: string; name: string; token: string; picture: string | null };

export function facebookAuthorizationUrl(clientId: string, state: string): string {
  const url = new URL(`https://www.facebook.com/${config.facebookApiVersion}/dialog/oauth`);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: config.redirectUri("facebook"),
    state,
    scope: (config.facebookReadEngagement ? [...FACEBOOK_SCOPES, FACEBOOK_ENGAGEMENT_SCOPE] : FACEBOOK_SCOPES).join(","),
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
    throw Object.assign(new Error(`Facebook: ${data?.error?.message ?? `HTTP ${response.status}`}`), {
      fbCode: (data as { error?: { code?: number } } | null)?.error?.code,
    });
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

const extension = (mime: string) => (mime === "image/png" ? "png" : mime === "image/gif" ? "gif" : "jpg");

function photoForm(image: PublishImage, fields: Record<string, string>) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  form.append("source", new Blob([new Uint8Array(image.data)], { type: image.mime }), `image.${extension(image.mime)}`);
  return form;
}

export const publishToFacebook: Publisher = async ({ accessToken, accountId, content, attempt, images, beforeSend }) => {
  const page = encodeURIComponent(accountId);
  try {
    // One picture: a single call both uploads it and creates the post.
    if (images.length === 1) {
      if (!(await beforeSend())) return { kind: "aborted" };
      const response = await fetch(`${graph()}/${page}/photos`, {
        method: "POST",
        body: photoForm(images[0]!, { caption: content, published: "true", access_token: accessToken }),
        signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
        redirect: "error",
      });
      return classifyFacebookResponse(response.status, await response.text().catch(() => ""), attempt);
    }

    // Several pictures: upload each unpublished, then create one post that attaches them all.
    const photoIds: string[] = [];
    for (const image of images) {
      const response = await fetch(`${graph()}/${page}/photos`, {
        method: "POST",
        body: photoForm(image, { published: "false", access_token: accessToken }),
        signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
        redirect: "error",
      }).catch((error) => error as Error);
      if (response instanceof Error) return classifyUploadError(response, "Facebook");
      const uploaded = classifyFacebookUpload(response.status, await response.text().catch(() => ""));
      if (!uploaded.ok) return uploaded.result;
      photoIds.push(uploaded.id);
    }

    if (!(await beforeSend())) return { kind: "aborted" };
    const form = new URLSearchParams({ message: content, access_token: accessToken });
    photoIds.forEach((id, index) => form.set(`attached_media[${index}]`, JSON.stringify({ media_fbid: id })));
    const response = await fetch(`${graph()}/${page}/feed`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
      signal: AbortSignal.timeout(PUBLISH_TIMEOUT_MS),
      redirect: "error",
    });
    return classifyFacebookResponse(response.status, await response.text().catch(() => ""), attempt);
  } catch (error) {
    return classifyNetworkError(error, "Facebook");
  }
};

export type EngagementComment = { author: string | null; text: string; at: string | null };
export type FacebookEngagement = {
  reactions: number;
  comments: number;
  shares: number;
  recent: EngagementComment[];
  /** Facebook shared the reaction count */
  reactionsKnown: boolean;
  /** Facebook shared the comment count */
  commentsKnown: boolean;
  /** Facebook shared the comments themselves, not only their number */
  commentsVisible: boolean;
};

/** A problem reading numbers back; the message is safe to show. */
export class EngagementError extends Error {}

type PostNode = {
  shares?: { count?: number };
  reactions?: { summary?: { total_count?: number } };
  comments?: {
    summary?: { total_count?: number };
    data?: { message?: string; created_time?: string; from?: { name?: string } }[];
  };
};

/**
 * How much Facebook was willing to show:
 * full (counts and comments), counts (numbers only), or shares (just the share count).
 */
export type Detail = "full" | "counts" | "shares";

export function parseFacebookEngagement(node: PostNode, detail: Detail): FacebookEngagement {
  return {
    reactions: node.reactions?.summary?.total_count ?? 0,
    comments: node.comments?.summary?.total_count ?? 0,
    shares: node.shares?.count ?? 0,
    reactionsKnown: detail !== "shares",
    commentsKnown: detail !== "shares",
    commentsVisible: detail === "full",
    recent: (node.comments?.data ?? [])
      .filter((comment) => comment.message)
      .map((comment) => ({
        author: comment.from?.name ?? null,
        text: comment.message!.slice(0, 500),
        at: comment.created_time ?? null,
      })),
  };
}

const REACTIONS = "shares,reactions.summary(total_count).limit(0)";
const FIELDS: Record<Detail, string> = {
  full: `${REACTIONS},comments.order(reverse_chronological).limit(10).summary(total_count){id,message,created_time,from{name}}`,
  counts: `${REACTIONS},comments.summary(total_count).limit(0)`,
  shares: "shares",
};

const BUSY = (code?: number) =>
  code !== undefined && ([1, 2, 4, 17, 32, 341, 613].includes(code) || (code >= 80001 && code <= 80014));
/** Facebook is refusing to share other people's content (reactions, comments) with this app. */
const CONTENT_BLOCKED = (code?: number) => code !== undefined && (code === 10 || code === 283 || (code >= 200 && code <= 299));

/**
 * Reads reactions, comments and shares for a Page post with its Page token.
 * Asks for as much as it can and steps down to what Facebook allows.
 */
export async function facebookEngagement(postId: string, token: string): Promise<FacebookEngagement> {
  const read = (detail: Detail) =>
    graphGet<PostNode>(`/${encodeURIComponent(postId)}`, { fields: FIELDS[detail], access_token: token }).then((node) =>
      parseFacebookEngagement(node, detail),
    );

  let lastError: unknown;
  for (const detail of ["full", "counts", "shares"] as const) {
    try {
      return await read(detail);
    } catch (error) {
      const code = (error as { fbCode?: number }).fbCode;
      if (code === 190) throw new EngagementError("Facebook rejected the access token. Reconnect your Page.");
      if (BUSY(code)) throw new EngagementError("Facebook is busy right now. Cadence will try again shortly.");
      lastError = error;
      // Reactions and comments are blocked together, so a smaller version of the same ask would fail too.
      if (detail === "full" && CONTENT_BLOCKED(code)) {
        try {
          return await read("shares");
        } catch (second) {
          lastError = second;
          break;
        }
      }
    }
  }
  throw new EngagementError((lastError as Error).message.slice(0, 200));
}
