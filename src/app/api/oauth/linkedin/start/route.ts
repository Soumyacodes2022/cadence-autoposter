import { z } from "zod";
import { parseBody, route } from "@/lib/http";
import { beginOAuth } from "@/lib/oauth";
import { ensureWorkspaceId } from "@/lib/session";

const schema = z.object({
  clientId: z.string().trim().max(200).optional(),
  clientSecret: z.string().trim().max(400).optional(),
});

export const POST = route(async (request) => {
  const { clientId, clientSecret } = await parseBody(request, schema);
  const workspaceId = await ensureWorkspaceId();
  const custom = clientId && clientSecret ? { clientId, clientSecret } : undefined;
  return { url: await beginOAuth(workspaceId, custom) };
});
