import { z } from "zod";
import { parseBody, requireWorkspace, route } from "@/lib/http";
import { PLATFORMS, SCENARIOS } from "@/lib/platforms/types";
import { createPosts } from "@/lib/posts";

const schema = z.object({
  content: z.string().max(10_000),
  platforms: z.array(z.enum(PLATFORMS)).min(1, "Choose where to publish."),
  scheduledAt: z.iso.datetime({ offset: true, message: "Pick a valid date and time." }),
  idempotencyKey: z.uuid(),
  scenario: z.enum(SCENARIOS).optional(),
});

export const POST = route(async (request) => {
  const workspaceId = await requireWorkspace();
  const input = await parseBody(request, schema);
  const { posts, replayed } = await createPosts({
    workspaceId,
    platforms: input.platforms,
    content: input.content,
    scheduledAt: new Date(input.scheduledAt),
    idempotencyKey: input.idempotencyKey,
    scenario: input.scenario,
  });
  return Response.json({ ids: posts.map((post) => post.id), replayed }, { status: replayed ? 200 : 201 });
});
