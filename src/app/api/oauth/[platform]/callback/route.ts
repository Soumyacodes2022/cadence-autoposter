import { config } from "@/lib/config";
import { AppError } from "@/lib/errors";
import { log } from "@/lib/log";
import { completeOAuth } from "@/lib/oauth";
import { isPlatform, PLATFORM_LABEL } from "@/lib/platforms/types";
import { readWorkspaceId } from "@/lib/session";

export const dynamic = "force-dynamic";

const back = (query: string) => Response.redirect(`${config.appUrl}/?${query}`, 303);

const CANCELLED = new Set(["access_denied", "user_cancelled_login", "user_cancelled_authorize"]);

/**
 * Turns the error a platform sends back into advice. Only codes we recognise
 * are explained; anything else shows just the code, never arbitrary text.
 */
function explainProviderError(platform: "linkedin" | "facebook", params: URLSearchParams): string {
  const label = PLATFORM_LABEL[platform];
  const code = params.get("error") ?? "";
  if (CANCELLED.has(code)) return `${label} sign-in was cancelled.`;

  if (code === "unauthorized_scope_error") {
    const scope = params.get("error_description")?.match(/Scope\s+(?:"|&quot;)?([a-z_]+)/i)?.[1];
    return platform === "linkedin"
      ? `LinkedIn blocked the permission "${scope ?? "requested"}". In your LinkedIn app's Products tab, add "Sign In with LinkedIn using OpenID Connect" and "Share on LinkedIn", then connect again.`
      : `Facebook blocked the permission "${scope ?? "requested"}". Add it to your app, then connect again.`;
  }
  return `${label} returned an error (${code.replace(/[^a-z_]/gi, "").slice(0, 40) || "unknown"}). Check your app settings and try again.`;
}

export async function GET(request: Request, context: { params: Promise<{ platform: string }> }) {
  const { platform } = await context.params;
  if (!isPlatform(platform)) return back("error=Unknown+platform");

  const params = new URL(request.url).searchParams;
  const fail = (message: string) => back(`error=${encodeURIComponent(message)}`);
  const label = PLATFORM_LABEL[platform];

  if (params.get("error")) return fail(explainProviderError(platform, params));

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
