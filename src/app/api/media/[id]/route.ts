import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { requireWorkspace, route, uuidParam } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Serves a picture back to the person who attached it, for previews and thumbnails. */
export const GET = route<{ id: string }>(async (_request, { id }) => {
  const workspaceId = await requireWorkspace();
  const { rows } = await db().query<{ data: Buffer; mime: string }>(
    "SELECT data, mime FROM media WHERE id = $1 AND workspace_id = $2",
    [uuidParam(id), workspaceId],
  );
  const image = rows[0];
  if (!image) throw new AppError(404, "NOT_FOUND", "Image not found.");
  return new Response(new Uint8Array(image.data), {
    headers: {
      "Content-Type": image.mime, // only ever jpeg, png or gif: checked when it was uploaded
      "Cache-Control": "private, max-age=86400, immutable",
    },
  });
});
