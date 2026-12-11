import { config } from "@/lib/config";
import { deleteConnection, getConnection, saveConnection } from "@/lib/connections";
import { randomToken } from "@/lib/crypto";
import { AppError } from "@/lib/errors";
import { requireWorkspace, route } from "@/lib/http";
import { log } from "@/lib/log";
import { ensureWorkspaceId } from "@/lib/session";

/** Connects the simulator. Real LinkedIn goes through /api/oauth. */
export const POST = route(async () => {
  if (!config.simulatorEnabled) throw new AppError(404, "NOT_FOUND", "Demo mode is turned off.");
  const workspaceId = await ensureWorkspaceId();
  if ((await getConnection(workspaceId))?.provider === "linkedin") {
    throw new AppError(409, "ALREADY_CONNECTED", "Disconnect LinkedIn before switching to demo mode.");
  }
  await saveConnection({
    workspaceId,
    provider: "simulator",
    memberSub: `sim-${workspaceId}`,
    displayName: "Demo Author",
    avatarUrl: null,
    // Not a real credential, but it takes the same encrypted path as one.
    accessToken: randomToken(),
    scopes: "simulated",
    expiresInSeconds: 400 * 86_400,
  });
  log.info("connection.simulator", { workspaceId });
});

export const DELETE = route(async () => {
  const workspaceId = await requireWorkspace();
  await deleteConnection(workspaceId);
  log.info("connection.removed", { workspaceId });
});
