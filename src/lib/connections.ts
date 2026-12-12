import { decrypt, encrypt } from "./crypto";
import { db, transaction } from "./db";
import type { Mode, Platform } from "./platforms/types";

export type Connection = {
  workspace_id: string;
  platform: Platform;
  mode: Mode;
  account_id: string;
  display_name: string;
  avatar_url: string | null;
  access_token_enc: string;
  token_expires_at: Date | null;
};

const tokenContext = (workspaceId: string, platform: Platform) => `${workspaceId}:${platform}:access_token`;

export async function createWorkspace(): Promise<string> {
  const { rows } = await db().query<{ id: string }>("INSERT INTO workspaces DEFAULT VALUES RETURNING id");
  return rows[0]!.id;
}

export async function workspaceExists(id: string) {
  const { rowCount } = await db().query("SELECT 1 FROM workspaces WHERE id = $1", [id]);
  return rowCount === 1;
}

export async function getConnection(workspaceId: string, platform: Platform): Promise<Connection | null> {
  const { rows } = await db().query<Connection>(
    "SELECT * FROM connections WHERE workspace_id = $1 AND platform = $2",
    [workspaceId, platform],
  );
  return rows[0] ?? null;
}

export async function listConnections(workspaceId: string): Promise<Connection[]> {
  const { rows } = await db().query<Connection>("SELECT * FROM connections WHERE workspace_id = $1", [workspaceId]);
  return rows;
}

export const isExpired = (connection: Connection, at = new Date()) =>
  connection.token_expires_at !== null && connection.token_expires_at <= at;

/**
 * Connects an account. If this real account was connected from another
 * browser, it moves here, together with its posts: the person who just proved
 * they own it is the one who gets to use it.
 */
export async function saveConnection(input: {
  workspaceId: string;
  platform: Platform;
  mode: Mode;
  accountId: string;
  displayName: string;
  avatarUrl: string | null;
  accessToken: string;
  scopes: string;
  /** null for tokens that never expire */
  expiresInSeconds: number | null;
}) {
  await transaction(async (client) => {
    if (input.mode === "live") {
      const { rows } = await client.query<{ workspace_id: string }>(
        `SELECT workspace_id FROM connections
         WHERE platform = $1 AND account_id = $2 AND mode = 'live' AND workspace_id <> $3 FOR UPDATE`,
        [input.platform, input.accountId, input.workspaceId],
      );
      for (const { workspace_id: previous } of rows) {
        await client.query(
          `UPDATE posts SET workspace_id = $1
           WHERE workspace_id = $2 AND platform = $3 AND author_id = $4 AND mode = 'live'`,
          [input.workspaceId, previous, input.platform, input.accountId],
        );
        await client.query("DELETE FROM connections WHERE workspace_id = $1 AND platform = $2", [
          previous,
          input.platform,
        ]);
      }
    }

    await client.query(
      `INSERT INTO connections
         (workspace_id, platform, mode, account_id, display_name, avatar_url, access_token_enc, scopes, token_expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
               CASE WHEN $9::int IS NULL THEN NULL ELSE now() + make_interval(secs => $9::int) END)
       ON CONFLICT (workspace_id, platform) DO UPDATE SET
         mode = EXCLUDED.mode, account_id = EXCLUDED.account_id, display_name = EXCLUDED.display_name,
         avatar_url = EXCLUDED.avatar_url, access_token_enc = EXCLUDED.access_token_enc,
         scopes = EXCLUDED.scopes, token_expires_at = EXCLUDED.token_expires_at, updated_at = now()`,
      [
        input.workspaceId,
        input.platform,
        input.mode,
        input.accountId,
        input.displayName,
        input.avatarUrl,
        encrypt(input.accessToken, tokenContext(input.workspaceId, input.platform)),
        input.scopes,
        input.expiresInSeconds,
      ],
    );
  });
}

export function readAccessToken(connection: Connection): string {
  return decrypt(connection.access_token_enc, tokenContext(connection.workspace_id, connection.platform));
}

export async function deleteConnection(workspaceId: string, platform: Platform) {
  await db().query("DELETE FROM connections WHERE workspace_id = $1 AND platform = $2", [workspaceId, platform]);
}
