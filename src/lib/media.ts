import { createHash } from "node:crypto";
import { db } from "./db";
import { AppError } from "./errors";

export const MAX_IMAGES = 4;
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // under Facebook's 10 MB limit

export type ImageMime = "image/jpeg" | "image/png" | "image/gif";
export type StoredImage = { data: Buffer; mime: ImageMime; sha256: string };

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Decides what a file really is from its first bytes, not from its name or claimed type. */
export function sniffImage(bytes: Uint8Array): ImageMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && PNG.every((byte, index) => bytes[index] === byte)) return "image/png";
  const head = Buffer.from(bytes.subarray(0, 6)).toString("latin1");
  if (head === "GIF87a" || head === "GIF89a") return "image/gif";
  return null;
}

export function acceptImage(buffer: Buffer, name = "An image"): StoredImage {
  if (buffer.length === 0) throw new AppError(400, "BAD_IMAGE", `${name} is empty.`);
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new AppError(400, "IMAGE_TOO_LARGE", `${name} is larger than ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`);
  }
  const mime = sniffImage(buffer);
  if (!mime) throw new AppError(400, "BAD_IMAGE", `${name} must be a JPG, PNG or GIF picture.`);
  return { data: buffer, mime, sha256: createHash("sha256").update(buffer).digest("hex") };
}

export const extensionFor = (mime: string) => (mime === "image/png" ? "png" : mime === "image/gif" ? "gif" : "jpg");

/** The pictures of a post, in the order the person arranged them. */
export async function loadPostImages(postId: string): Promise<StoredImage[]> {
  const { rows } = await db().query<{ data: Buffer; mime: ImageMime; sha256: string }>(
    `SELECT m.data, m.mime, m.sha256 FROM post_media pm JOIN media m ON m.id = pm.media_id
     WHERE pm.post_id = $1 ORDER BY pm.position`,
    [postId],
  );
  return rows;
}

/** Drops pictures that no remaining post uses. */
export async function removeUnusedMedia(workspaceId: string) {
  await db().query(
    `DELETE FROM media m WHERE m.workspace_id = $1
       AND NOT EXISTS (SELECT 1 FROM post_media pm WHERE pm.media_id = m.id)`,
    [workspaceId],
  );
}
