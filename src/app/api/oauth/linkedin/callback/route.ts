import { config } from "@/lib/config";
import { AppError } from "@/lib/errors";
import { log } from "@/lib/log";
import { completeOAuth } from "@/lib/oauth";
import { readWorkspaceId, setWorkspaceId } from "@/lib/session";

export const dynamic = "force-dynamic";

const back = (query: string) => Response.redirect(`${config.appUrl}/?${query}`, 303);

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const fail = (message: string) => back(`error=${encodeURIComponent(message)}`);

  if (params.get("error")) return fail("LinkedIn sign-in was cancelled.");

  const code = params.get("code");
  const state = params.get("state");
  const workspaceId = await readWorkspaceId();
  if (!code || !state || !workspaceId) return fail("That sign-in link expired. Try connecting again.");

  try {
    await setWorkspaceId(await completeOAuth(workspaceId, code, state));
    return back("connected=1");
  } catch (error) {
    // Never log the code or the provider response.
    log.error("oauth.callback_failed", { error });
    return fail(error instanceof AppError ? error.message : "Could not connect to LinkedIn. Check your app settings.");
  }
}
