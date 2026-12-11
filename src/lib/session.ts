import { cookies } from "next/headers";
import { createWorkspace, workspaceExists } from "./connections";
import { sign, unsign } from "./crypto";

const COOKIE = "cadence_sid";

export async function readWorkspaceId(): Promise<string | null> {
  const value = (await cookies()).get(COOKIE)?.value;
  const id = value ? unsign(value) : null;
  return id && (await workspaceExists(id)) ? id : null;
}

export async function setWorkspaceId(id: string) {
  (await cookies()).set(COOKIE, sign(id), {
    httpOnly: true,
    // "lax" keeps the cookie on LinkedIn's redirect back, not on cross-site POSTs.
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 90,
  });
}

export async function ensureWorkspaceId(): Promise<string> {
  const existing = await readWorkspaceId();
  if (existing) return existing;
  const id = await createWorkspace();
  await setWorkspaceId(id);
  return id;
}
