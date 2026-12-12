import { config } from "@/lib/config";
import { AppError } from "@/lib/errors";
import { log } from "@/lib/log";
import { completeOAuth } from "@/lib/oauth";
import { isPlatform, PLATFORM_LABEL } from "@/lib/platforms/types";
import { readWorkspaceId } from "@/lib/session";

export const dynamic = "force-dynamic";

const back = (query: string) => Response.redirect(`${config.appUrl}/?${query}`, 303);

export async function GET(request: Request, context: { params: Promise<{ platform: string }> }) {
  const { platform } = await context.params;
  if (!isPlatform(platform)) return back("error=Unknown+platform");

  const params = new URL(request.url).searchParams;
  const fail = (message: string) => back(`error=${encodeURIComponent(message)}`);
  const label = PLATFORM_LABEL[platform];

  if (params.get("error")) return fail(`${label} sign-in was cancelled.`);

  const code = params.get("code");
  const state = params.get("state");
  const workspaceId = await readWorkspaceId();
  if (!code || !state || !workspaceId) return fail("That sign-in link expired. Try connecting again.");

  try {
    const outcome = await completeOAuth(workspaceId, platform, code, state);
    return back(outcome === "choose" ? `choose=${platform}` : `connected=${platform}`);
  } catch (error) {
    // Never log the code or the provider response.
    log.error("oauth.callback_failed", { platform, error });
    return fail(error instanceof AppError ? error.message : `Could not connect to ${label}. Check your app settings.`);
  }
}
