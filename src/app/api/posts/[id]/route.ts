import { z } from "zod";
import { parseBody, requireWorkspace, route, uuidParam } from "@/lib/http";
import { deletePost, markPublished, retryPost } from "@/lib/posts";

type Params = { id: string };

const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("retry"), confirmedNotPosted: z.boolean().default(false) }),
  z.object({ action: z.literal("mark_published") }),
]);

export const POST = route<Params>(async (request, { id }) => {
  const workspaceId = await requireWorkspace();
  const input = await parseBody(request, action);
  if (input.action === "retry") await retryPost(workspaceId, uuidParam(id), input.confirmedNotPosted);
  else await markPublished(workspaceId, uuidParam(id));
});

export const DELETE = route<Params>(async (_request, { id }) => {
  await deletePost(await requireWorkspace(), uuidParam(id));
});
