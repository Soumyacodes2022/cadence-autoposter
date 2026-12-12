import { z } from "zod";
import { AppError } from "@/lib/errors";
import { parseBody, route } from "@/lib/http";
import { beginOAuth } from "@/lib/oauth";
import { isPlatform } from "@/lib/platforms/types";
import { ensureWorkspaceId } from "@/lib/session";

const schema = z.object({
  clientId: z.string().trim().max(200).optional(),
  clientSecret: z.string().trim().max(400).optional(),
});

export const POST = route<{ platform: string }>(async (request, { platform }) => {
  if (!isPlatform(platform)) throw new AppError(404, "NOT_FOUND", "Unknown platform.");
  const { clientId, clientSecret } = await parseBody(request, schema);
  const workspaceId = await ensureWorkspaceId();
  const custom = clientId && clientSecret ? { clientId, clientSecret } : undefined;
  return { url: await beginOAuth(workspaceId, platform, custom) };
});
