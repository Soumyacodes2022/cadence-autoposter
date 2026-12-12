import { z } from "zod";
import { parseBody, requireWorkspace, route } from "@/lib/http";
import { choosePage } from "@/lib/oauth";

export const POST = route(async (request) => {
  const workspaceId = await requireWorkspace();
  const { pageId } = await parseBody(request, z.object({ pageId: z.string().min(1).max(64) }));
  await choosePage(workspaceId, pageId);
});
