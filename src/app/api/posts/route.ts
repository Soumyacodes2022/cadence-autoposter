import { z } from "zod";
import { AppError } from "@/lib/errors";
import { requireWorkspace, route } from "@/lib/http";
import { acceptImage, MAX_IMAGE_BYTES, MAX_IMAGES } from "@/lib/media";
import { PLATFORMS, SCENARIOS } from "@/lib/platforms/types";
import { createPosts } from "@/lib/posts";

const schema = z.object({
  content: z.string().max(10_000),
  platforms: z.array(z.enum(PLATFORMS)).min(1, "Choose where to publish."),
  scheduledAt: z.iso.datetime({ offset: true, message: "Pick a valid date and time." }),
  idempotencyKey: z.uuid(),
  scenario: z.enum(SCENARIOS).optional(),
});

/**
 * Accepts either JSON (text only) or multipart form data: a `payload` field with
 * the JSON above plus up to four `images` files.
 */
async function readRequest(request: Request) {
  let raw: unknown = null;
  let files: File[] = [];

  if ((request.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    if (!form) throw new AppError(400, "INVALID_INPUT", "The upload could not be read.");
    try {
      raw = JSON.parse(String(form.get("payload") ?? ""));
    } catch {
      raw = null;
    }
    files = form.getAll("images").filter((value): value is File => typeof value !== "string");
  } else {
    raw = await request.json().catch(() => null);
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new AppError(400, "INVALID_INPUT", parsed.error.issues[0]?.message ?? "Invalid input");
  return { input: parsed.data, files };
}

export const POST = route(async (request) => {
  const workspaceId = await requireWorkspace();
  const { input, files } = await readRequest(request);

  if (files.length > MAX_IMAGES) throw new AppError(400, "TOO_MANY_IMAGES", `Attach at most ${MAX_IMAGES} images.`);
  // Check sizes before reading any bytes into memory.
  for (const file of files) {
    if (file.size > MAX_IMAGE_BYTES) {
      throw new AppError(400, "IMAGE_TOO_LARGE", `${file.name || "An image"} is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`);
    }
  }
  const images = await Promise.all(files.map(async (file) => acceptImage(Buffer.from(await file.arrayBuffer()), file.name || "An image")));

  const { posts, replayed } = await createPosts({
    workspaceId,
    platforms: input.platforms,
    content: input.content,
    scheduledAt: new Date(input.scheduledAt),
    idempotencyKey: input.idempotencyKey,
    scenario: input.scenario,
    images,
  });
  return Response.json({ ids: posts.map((post) => post.id), replayed }, { status: replayed ? 200 : 201 });
});
