import { z } from "zod";
import { config } from "./config";
import { AppError } from "./errors";
import { log } from "./log";
import { readWorkspaceId } from "./session";

/** Rejects cross-site writes; backs up the SameSite cookie. */
function assertSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const originHost = new URL(origin).host;
  if (originHost !== host && originHost !== new URL(config.appUrl).host) {
    throw new AppError(403, "BAD_ORIGIN", "Request blocked.");
  }
}

export async function requireWorkspace(): Promise<string> {
  const id = await readWorkspaceId();
  if (!id) throw new AppError(401, "NO_SESSION", "Your session expired. Refresh the page.");
  return id;
}

export async function parseBody<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) throw new AppError(400, "INVALID_INPUT", parsed.error.issues[0]?.message ?? "Invalid input");
  return parsed.data;
}

type Context<P> = { params: Promise<P> };

/** Uniform error handling: known errors reach the user, others are only logged. */
export function route<P = Record<string, never>>(
  handler: (request: Request, params: P) => Promise<unknown>,
) {
  return async (request: Request, context: Context<P>): Promise<Response> => {
    try {
      if (request.method !== "GET") assertSameOrigin(request);
      const result = await handler(request, await context.params);
      return result instanceof Response ? result : Response.json(result ?? { ok: true });
    } catch (error) {
      if (error instanceof AppError) {
        return Response.json({ error: { code: error.code, message: error.message } }, { status: error.status });
      }
      log.error("http.unhandled", { path: new URL(request.url).pathname, error });
      return Response.json(
        { error: { code: "INTERNAL", message: "Something went wrong on our side." } },
        { status: 500 },
      );
    }
  };
}

export const uuidParam = (value: string) => {
  if (!z.uuid().safeParse(value).success) throw new AppError(404, "NOT_FOUND", "Not found");
  return value;
};
