import { z } from "zod";
import { AppError } from "@/lib/errors";
import { refreshPostEngagement } from "@/lib/engagement";
import { db } from "@/lib/db";
import { parseBody, requireWorkspace, route, uuidParam } from "@/lib/http";
import { deletePost, markPublished, retryPost, type PostRow } from "@/lib/posts";

type Params = { id: string };

const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("retry"), confirmedNotPosted: z.boolean().default(false) }),
  z.object({ action: z.literal("mark_published") }),
  z.object({ action: z.literal("refresh_metrics") }),
]);

export const POST = route<Params>(async (request, { id }) => {
  const workspaceId = await requireWorkspace();
  const input = await parseBody(request, action);
  if (input.action === "retry") await retryPost(workspaceId, uuidParam(id), input.confirmedNotPosted);
  else if (input.action === "mark_published") await markPublished(workspaceId, uuidParam(id));
  else {
    const { rows } = await db().query<PostRow>("SELECT * FROM posts WHERE id = $1 AND workspace_id = $2", [
      uuidParam(id),
      workspaceId,
    ]);
    if (!rows[0]) throw new AppError(404, "NOT_FOUND", "Post not found.");
    const problem = await refreshPostEngagement(rows[0]);
    if (problem) throw new AppError(502, "ENGAGEMENT_FAILED", problem);
  }
});

export const DELETE = route<Params>(async (_request, { id }) => {
  await deletePost(await requireWorkspace(), uuidParam(id));
});
