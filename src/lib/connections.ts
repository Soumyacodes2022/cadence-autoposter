import { decrypt, encrypt } from "./crypto";
import { db } from "./db";
import type { Provider } from "./linkedin/types";

export type Connection = {
  workspace_id: string;
  provider: Provider;
  member_sub: string;
  display_name: string;
  avatar_url: string | null;
  access_token_enc: string;
  token_expires_at: Date;
};

const tokenContext = (workspaceId: string) => `${workspaceId}:access_token`;

export async function createWorkspace(): Promise<string> {
  const { rows } = await db().query<{ id: string }>("INSERT INTO workspaces DEFAULT VALUES RETURNING id");
  return rows[0]!.id;
}

export async function workspaceExists(id: string) {
  const { rowCount } = await db().query("SELECT 1 FROM workspaces WHERE id = $1", [id]);
  return rowCount === 1;
}

export async function getConnection(workspaceId: string): Promise<Connection | null> {
  const { rows } = await db().query<Connection>("SELECT * FROM connections WHERE workspace_id = $1", [workspaceId]);
  return rows[0] ?? null;
}

export async function findWorkspaceByMember(memberSub: string): Promise<string | null> {
  const { rows } = await db().query<{ workspace_id: string }>(
    "SELECT workspace_id FROM connections WHERE provider = 'linkedin' AND member_sub = $1",
    [memberSub],
  );
  return rows[0]?.workspace_id ?? null;
}

export async function saveConnection(input: {
  workspaceId: string;
  provider: Provider;
  memberSub: string;
  displayName: string;
  avatarUrl: string | null;
  accessToken: string;
  scopes: string;
  expiresInSeconds: number;
}) {
  await db().query(
    `INSERT INTO connections
       (workspace_id, provider, member_sub, display_name, avatar_url, access_token_enc, scopes, token_expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(secs => $8))
     ON CONFLICT (workspace_id) DO UPDATE SET
       provider = EXCLUDED.provider, member_sub = EXCLUDED.member_sub, display_name = EXCLUDED.display_name,
       avatar_url = EXCLUDED.avatar_url, access_token_enc = EXCLUDED.access_token_enc,
       scopes = EXCLUDED.scopes, token_expires_at = EXCLUDED.token_expires_at, updated_at = now()`,
    [
      input.workspaceId,
      input.provider,
      input.memberSub,
      input.displayName,
      input.avatarUrl,
      encrypt(input.accessToken, tokenContext(input.workspaceId)),
      input.scopes,
      input.expiresInSeconds,
    ],
  );
}

export function readAccessToken(connection: Connection): string {
  return decrypt(connection.access_token_enc, tokenContext(connection.workspace_id));
}

export async function deleteConnection(workspaceId: string) {
  await db().query("DELETE FROM connections WHERE workspace_id = $1", [workspaceId]);
}
