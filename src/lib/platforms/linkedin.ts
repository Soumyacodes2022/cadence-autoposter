import { config } from "../config";
import { escapeCommentary } from "./linkedin-format";
import { classifyResponse } from "./linkedin-classify";
import { classifyNetworkError, classifyUploadError, classifyUploadStatus } from "./shared";
import type { PublishImage, PublishResult, Publisher } from "./types";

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

const REST = "https://api.linkedin.com/rest";
const UPLOAD_TIMEOUT_MS = 60_000;

const restHeaders = (accessToken: string) => ({
  Authorization: `Bearer ${accessToken}`,
  "Content-Type": "application/json",
  "LinkedIn-Version": config.linkedinApiVersion,
  "X-Restli-Protocol-Version": "2.0.0",
});

type Uploaded = { ok: true; urn: string } | { ok: false; result: PublishResult };

/** Registers an image with LinkedIn, then sends its bytes. Safe to repeat: no post exists yet. */
async function uploadImage(accessToken: string, owner: string, image: PublishImage): Promise<Uploaded> {
  try {
    const init = await fetch(`${REST}/images?action=initializeUpload`, {
      method: "POST",
      headers: restHeaders(accessToken),
      body: JSON.stringify({ initializeUploadRequest: { owner } }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!init.ok) return { ok: false, result: classifyUploadStatus(init.status, init.headers, "LinkedIn") };
    const { value } = (await init.json()) as { value?: { uploadUrl?: string; image?: string } };
    if (!value?.uploadUrl || !value.image) {
      return { ok: false, result: { kind: "retryable", code: "BAD_UPLOAD_REPLY", message: "LinkedIn gave no upload address. Nothing was posted." } };
    }

    const put = await fetch(value.uploadUrl, {
      method: "PUT",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: new Uint8Array(image.data),
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    });
    if (!put.ok) return { ok: false, result: classifyUploadStatus(put.status, put.headers, "LinkedIn") };
    return { ok: true, urn: value.image };
  } catch (error) {
    return { ok: false, result: classifyUploadError(error, "LinkedIn") };
  }
}

export const publishToLinkedIn: Publisher = async ({ accessToken, accountId, content, attempt, images, beforeSend }) => {
  try {
    const owner = `urn:li:person:${accountId}`;

    const imageUrns: string[] = [];
    for (const image of images) {
      const uploaded = await uploadImage(accessToken, owner, image);
      if (!uploaded.ok) return uploaded.result;
      imageUrns.push(uploaded.urn);
    }
    // LinkedIn needs a moment to process what was just uploaded.
    if (imageUrns.length) await new Promise((resolve) => setTimeout(resolve, Number(process.env.LINKEDIN_IMAGE_SETTLE_MS ?? 1500)));

    const media =
      imageUrns.length === 1
        ? { media: { id: imageUrns[0] } }
        : imageUrns.length > 1
          ? { multiImage: { images: imageUrns.map((id) => ({ id })) } }
          : undefined;

    // From here on the post may exist, so nothing below is retried blindly.
    if (!(await beforeSend())) return { kind: "aborted" };

    const response = await fetch(POSTS_URL, {
      method: "POST",
      headers: restHeaders(accessToken),
      body: JSON.stringify({
        author: owner,
        commentary: escapeCommentary(content),
        visibility: "PUBLIC",
        distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
        ...(media ? { content: media } : {}),
        lifecycleState: "PUBLISHED",
        isReshareDisabledByAuthor: false,
      }),
      signal: AbortSignal.timeout(PUBLISH_TIMEOUT_MS),
      redirect: "error",
    });
    // The status line is what decides; a body that fails to arrive must not
    // turn a confirmed 201 into "unknown".
    const body = await response.text().catch(() => "");
    return classifyResponse(response.status, response.headers, body, attempt, "LinkedIn", { hadImages: imageUrns.length > 0 });
  } catch (error) {
    return classifyNetworkError(error, "LinkedIn");
  }
};
