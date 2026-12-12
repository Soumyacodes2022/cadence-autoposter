import { config } from "./config";
import { saveConnection } from "./connections";
import { decrypt, encrypt, randomToken, sha256 } from "./crypto";
import { db } from "./db";
import { AppError } from "./errors";
import { log } from "./log";
import {
  facebookAuthorizationUrl,
  facebookExchangeCode,
  facebookGrantedScopes,
  facebookPages,
  type FacebookPage,
} from "./platforms/facebook";
import { linkedinAuthorizationUrl, linkedinExchangeCode, linkedinProfile } from "./platforms/linkedin";
import { PLATFORM_LABEL, type Platform } from "./platforms/types";

const secretContext = (workspaceId: string, platform: Platform) => `${workspaceId}:${platform}:client_secret`;
const choiceContext = (workspaceId: string) => `${workspaceId}:facebook:choices`;

export type OAuthOutcome = "connected" | "choose";

/** Starts the authorization code flow with the server's app or the user's own. */
export async function beginOAuth(
  workspaceId: string,
  platform: Platform,
  custom?: { clientId: string; clientSecret: string },
) {
  const app = custom ?? config.platformApp(platform);
  if (!app) {
    throw new AppError(400, "NO_APP", `Enter your ${PLATFORM_LABEL[platform]} app's ID and secret first.`);
  }
  const state = randomToken();
  await db().query("DELETE FROM oauth_states WHERE expires_at < now()");
  await db().query(
    `INSERT INTO oauth_states (state_hash, workspace_id, platform, client_id, client_secret_enc, expires_at)
     VALUES ($1, $2, $3, $4, $5, now() + interval '10 minutes')`,
    [
      sha256(state),
      workspaceId,
      platform,
      app.clientId,
      custom ? encrypt(custom.clientSecret, secretContext(workspaceId, platform)) : null,
    ],
  );
  return platform === "linkedin"
    ? linkedinAuthorizationUrl(app.clientId, state)
    : facebookAuthorizationUrl(app.clientId, state);
}

/**
 * Completes the flow. The state must exist, be unexpired, unused, belong to
 * this browser's session and to this platform.
 */
export async function completeOAuth(
  workspaceId: string,
  platform: Platform,
  code: string,
  state: string,
): Promise<OAuthOutcome> {
  const { rows } = await db().query<{ client_id: string; client_secret_enc: string | null }>(
    `DELETE FROM oauth_states WHERE state_hash = $1 AND workspace_id = $2 AND platform = $3 AND expires_at > now()
     RETURNING client_id, client_secret_enc`,
    [sha256(state), workspaceId, platform],
  );
  const pending = rows[0];
  if (!pending) throw new AppError(400, "BAD_STATE", "That sign-in link expired. Try connecting again.");

  const clientSecret = pending.client_secret_enc
    ? decrypt(pending.client_secret_enc, secretContext(workspaceId, platform))
    : config.platformApp(platform)?.clientSecret;
  if (!clientSecret) throw new AppError(400, "NO_APP", "The app secret is missing. Try connecting again.");

  try {
    return platform === "linkedin"
      ? await finishLinkedIn(workspaceId, code, pending.client_id, clientSecret)
      : await finishFacebook(workspaceId, code, pending.client_id, clientSecret);
  } catch (error) {
    if (error instanceof AppError) throw error;
    // The messages thrown by the platform clients never contain secrets.
    throw new AppError(400, "OAUTH_FAILED", (error as Error).message);
  }
}

async function finishLinkedIn(workspaceId: string, code: string, clientId: string, clientSecret: string) {
  const token = await linkedinExchangeCode(code, clientId, clientSecret);
  if (!token.scope.includes("w_member_social")) {
    throw new AppError(400, "MISSING_SCOPE", "Add the 'Share on LinkedIn' product to your LinkedIn app.");
  }
  const profile = await linkedinProfile(token.accessToken);
  await saveConnection({
    workspaceId,
    platform: "linkedin",
    mode: "live",
    accountId: profile.sub,
    displayName: profile.name,
    avatarUrl: profile.picture,
    accessToken: token.accessToken,
    scopes: token.scope,
    expiresInSeconds: token.expiresIn,
  });
  log.info("oauth.connected", { workspaceId, platform: "linkedin" });
  return "connected" as const;
}

async function finishFacebook(workspaceId: string, code: string, clientId: string, clientSecret: string) {
  const userToken = await facebookExchangeCode(code, clientId, clientSecret);
  const granted = await facebookGrantedScopes(userToken);
  if (!granted.includes("pages_manage_posts")) {
    throw new AppError(400, "MISSING_SCOPE", "Allow Cadence to post to your Page when Facebook asks.");
  }
  const pages = await facebookPages(userToken);
  if (!pages.length) {
    throw new AppError(
      400,
      "NO_PAGES",
      "No Facebook Page found. Create a Page (free), then choose it in the Facebook permission screen.",
    );
  }
  if (pages.length === 1) {
    await saveFacebookPage(workspaceId, pages[0]!);
    return "connected" as const;
  }
  await db().query(
    `INSERT INTO pending_choices (workspace_id, platform, payload_enc, expires_at)
     VALUES ($1, 'facebook', $2, now() + interval '15 minutes')
     ON CONFLICT (workspace_id, platform) DO UPDATE SET payload_enc = EXCLUDED.payload_enc, expires_at = EXCLUDED.expires_at`,
    [workspaceId, encrypt(JSON.stringify(pages), choiceContext(workspaceId))],
  );
  return "choose" as const;
}

async function saveFacebookPage(workspaceId: string, page: FacebookPage) {
  await saveConnection({
    workspaceId,
    platform: "facebook",
    mode: "live",
    accountId: page.id,
    displayName: page.name,
    avatarUrl: page.picture,
    accessToken: page.token,
    scopes: "pages_manage_posts",
    expiresInSeconds: null, // Page tokens from a long-lived login do not expire
  });
  log.info("oauth.connected", { workspaceId, platform: "facebook" });
}

async function readChoices(workspaceId: string): Promise<FacebookPage[] | null> {
  const { rows } = await db().query<{ payload_enc: string }>(
    "SELECT payload_enc FROM pending_choices WHERE workspace_id = $1 AND platform = 'facebook' AND expires_at > now()",
    [workspaceId],
  );
  return rows[0] ? (JSON.parse(decrypt(rows[0].payload_enc, choiceContext(workspaceId))) as FacebookPage[]) : null;
}

/** The Pages waiting for a choice, without their tokens. */
export async function pendingPageChoice(workspaceId: string) {
  const pages = await readChoices(workspaceId);
  return pages?.map(({ id, name, picture }) => ({ id, name, picture })) ?? null;
}

export async function choosePage(workspaceId: string, pageId: string) {
  const page = (await readChoices(workspaceId))?.find((candidate) => candidate.id === pageId);
  if (!page) throw new AppError(400, "CHOICE_EXPIRED", "That choice expired. Connect Facebook again.");
  await saveFacebookPage(workspaceId, page);
  await db().query("DELETE FROM pending_choices WHERE workspace_id = $1 AND platform = 'facebook'", [workspaceId]);
}
