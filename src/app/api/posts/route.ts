import { z } from "zod";
import { parseBody, requireWorkspace, route } from "@/lib/http";
import { SCENARIOS } from "@/lib/linkedin/types";
import { createPost } from "@/lib/posts";

const schema = z.object({
  content: z.string().max(10_000),
  scheduledAt: z.iso.datetime({ offset: true, message: "Pick a valid date and time." }),
  idempotencyKey: z.uuid(),
  scenario: z.enum(SCENARIOS).optional(),
});

export const POST = route(async (request) => {
  const workspaceId = await requireWorkspace();
  const input = await parseBody(request, schema);
  const { post, replayed } = await createPost({
    workspaceId,
    content: input.content,
    scheduledAt: new Date(input.scheduledAt),
    idempotencyKey: input.idempotencyKey,
    scenario: input.scenario,
  });
  return Response.json({ id: post.id, replayed }, { status: replayed ? 200 : 201 });
});
