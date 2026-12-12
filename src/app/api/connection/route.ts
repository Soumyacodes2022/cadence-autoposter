import { z } from "zod";
import { config } from "@/lib/config";
import { deleteConnection, saveConnection } from "@/lib/connections";
import { randomToken } from "@/lib/crypto";
import { AppError } from "@/lib/errors";
import { parseBody, requireWorkspace, route } from "@/lib/http";
import { log } from "@/lib/log";
import { PLATFORMS, PLATFORM_LABEL, isPlatform } from "@/lib/platforms/types";
import { ensureWorkspaceId } from "@/lib/session";

/** Connects a demo account. Real accounts go through /api/oauth. */
export const POST = route(async (request) => {
  if (!config.simulatorEnabled) throw new AppError(404, "NOT_FOUND", "Demo mode is turned off.");
  const { platform } = await parseBody(request, z.object({ platform: z.enum(PLATFORMS) }));
  const workspaceId = await ensureWorkspaceId();
  await saveConnection({
    workspaceId,
    platform,
    mode: "demo",
    accountId: `demo-${platform}-${workspaceId}`,
    displayName: platform === "linkedin" ? "Demo Author" : "Demo Page",
    avatarUrl: null,
    // Not a real credential, but it takes the same encrypted path as one.
    accessToken: randomToken(),
    scopes: "demo",
    expiresInSeconds: 400 * 86_400,
  });
  log.info("connection.demo", { workspaceId, platform: PLATFORM_LABEL[platform] });
});

export const DELETE = route(async (request) => {
  const workspaceId = await requireWorkspace();
  const platform = new URL(request.url).searchParams.get("platform") ?? "";
  if (!isPlatform(platform)) throw new AppError(400, "INVALID_INPUT", "Unknown platform.");
  await deleteConnection(workspaceId, platform);
  log.info("connection.removed", { workspaceId, platform });
});
