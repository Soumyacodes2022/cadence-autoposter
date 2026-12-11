import { config } from "./config";
import { findWorkspaceByMember, saveConnection } from "./connections";
import { decrypt, encrypt, randomToken, sha256 } from "./crypto";
import { db } from "./db";
import { AppError } from "./errors";
import { authorizationUrl, exchangeCode, fetchProfile } from "./linkedin/client";
import { log } from "./log";

const secretContext = (workspaceId: string) => `${workspaceId}:client_secret`;

/** Starts the authorization code flow with the server's app or the user's own. */
export async function beginOAuth(workspaceId: string, custom?: { clientId: string; clientSecret: string }) {
  const clientId = custom?.clientId ?? config.linkedinClientId;
  if (!clientId || (!custom && !config.linkedinClientSecret)) {
    throw new AppError(400, "NO_LINKEDIN_APP", "Enter your LinkedIn app's Client ID and Client Secret.");
  }
  const state = randomToken();
  await db().query("DELETE FROM oauth_states WHERE expires_at < now()");
  await db().query(
    `INSERT INTO oauth_states (state_hash, workspace_id, client_id, client_secret_enc, expires_at)
     VALUES ($1, $2, $3, $4, now() + interval '10 minutes')`,
    [
      sha256(state),
      workspaceId,
      clientId,
      custom ? encrypt(custom.clientSecret, secretContext(workspaceId)) : null,
    ],
  );
  return authorizationUrl(clientId, state);
}

/**
 * Completes the flow. The state must exist, be unexpired, unused and belong to
 * this browser's session. Returns the workspace the session should now use.
 */
export async function completeOAuth(workspaceId: string, code: string, state: string): Promise<string> {
  const { rows } = await db().query<{ client_id: string; client_secret_enc: string | null }>(
    `DELETE FROM oauth_states WHERE state_hash = $1 AND workspace_id = $2 AND expires_at > now()
     RETURNING client_id, client_secret_enc`,
    [sha256(state), workspaceId],
  );
  const pending = rows[0];
  if (!pending) throw new AppError(400, "BAD_STATE", "That sign-in link expired. Try connecting again.");

  const clientSecret = pending.client_secret_enc
    ? decrypt(pending.client_secret_enc, secretContext(workspaceId))
    : config.linkedinClientSecret!;

  const token = await exchangeCode(code, pending.client_id, clientSecret);
  if (!token.scope.includes("w_member_social")) {
    throw new AppError(400, "MISSING_SCOPE", "Add the 'Share on LinkedIn' product to your LinkedIn app.");
  }
  const profile = await fetchProfile(token.accessToken);
  const target = (await findWorkspaceByMember(profile.sub)) ?? workspaceId;

  await saveConnection({
    workspaceId: target,
    provider: "linkedin",
    memberSub: profile.sub,
    displayName: profile.name,
    avatarUrl: profile.picture,
    accessToken: token.accessToken,
    scopes: token.scope,
    expiresInSeconds: token.expiresIn,
  });
  log.info("oauth.connected", { workspaceId: target });
  return target;
}
