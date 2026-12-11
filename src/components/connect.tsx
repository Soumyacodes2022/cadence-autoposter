"use client";

import { ArrowRight, Check, ChevronDown, Copy, FlaskConical, KeyRound, Link2 } from "lucide-react";
import { useState } from "react";
import type { AppState } from "@/lib/view";
import { api } from "./client";
import { Button } from "./ui";

export function Connect({
  settings,
  onChange,
  onError,
}: {
  settings: AppState["settings"];
  onChange: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const [custom, setCustom] = useState(!settings.hasServerApp);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState<"linkedin" | "demo" | null>(null);
  const [copied, setCopied] = useState(false);

  async function connectLinkedIn(event: React.FormEvent) {
    event.preventDefault();
    setBusy("linkedin");
    try {
      const { url } = await api<{ url: string }>(
        "/api/oauth/linkedin/start",
        "POST",
        custom ? { clientId, clientSecret } : {},
      );
      window.location.assign(url);
    } catch (error) {
      onError((error as Error).message);
      setBusy(null);
    }
  }

  async function startDemo() {
    setBusy("demo");
    try {
      await api("/api/connection", "POST");
      await onChange();
    } catch (error) {
      onError((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const ready = !custom || (clientId.trim() && clientSecret.trim());
  const input =
    "w-full rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 font-mono text-sm outline-none placeholder:text-zinc-600 focus:border-indigo-300/60";

  return (
    <div className="animate-rise mx-auto max-w-3xl pt-8 sm:pt-16">
      <div className="text-center">
        <h1 className="bg-gradient-to-b from-white to-zinc-400 bg-clip-text text-4xl font-semibold tracking-tight text-transparent sm:text-6xl">
          Write it now.
          <br />
          Publish it on time.
        </h1>
        <p className="mx-auto mt-5 max-w-md text-balance text-zinc-400">
          Schedule a LinkedIn post and watch every step of its delivery, with automatic retries and no duplicates.
        </p>
      </div>

      <div className={`mt-10 grid gap-4 ${settings.simulatorEnabled ? "md:grid-cols-[1.35fr_1fr]" : ""}`}>
        <form onSubmit={connectLinkedIn} className="card p-6">
          <div className="flex items-center gap-2 text-sm font-medium text-zinc-100">
            <Link2 className="size-4 text-indigo-300" /> Connect LinkedIn
          </div>
          <p className="mt-2 text-sm text-zinc-400">
            Official OAuth. Your token is encrypted at rest and never reaches the browser.
          </p>

          {settings.hasServerApp && (
            <button
              type="button"
              onClick={() => setCustom(!custom)}
              aria-expanded={custom}
              className="mt-4 flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200"
            >
              <KeyRound className="size-3.5" /> Use my own LinkedIn app
              <ChevronDown className={`size-3.5 transition ${custom ? "rotate-180" : ""}`} />
            </button>
          )}

          {custom && (
            <div className="mt-4 space-y-3">
              <input
                className={input}
                placeholder="Client ID"
                aria-label="LinkedIn Client ID"
                autoComplete="off"
                value={clientId}
                onChange={(event) => setClientId(event.target.value)}
              />
              <input
                className={input}
                placeholder="Client Secret"
                aria-label="LinkedIn Client Secret"
                type="password"
                autoComplete="off"
                value={clientSecret}
                onChange={(event) => setClientSecret(event.target.value)}
              />
              <div className="rounded-xl border border-white/8 bg-black/20 p-3 text-xs text-zinc-500">
                Add this redirect URL to your app:
                <button
                  type="button"
                  className="mt-1 flex w-full items-center justify-between gap-2 text-left font-mono text-[11px] text-zinc-300"
                  onClick={() => {
                    void navigator.clipboard.writeText(settings.redirectUri);
                    setCopied(true);
                  }}
                >
                  <span className="break-all">{settings.redirectUri}</span>
                  {copied ? <Check className="size-3.5 shrink-0 text-emerald-300" /> : <Copy className="size-3.5 shrink-0" />}
                </button>
              </div>
            </div>
          )}

          <Button
            type="submit"
            variant="primary"
            className="mt-5 w-full !py-2.5"
            busy={busy === "linkedin"}
            disabled={!ready}
          >
            Continue with LinkedIn <ArrowRight className="size-4" />
          </Button>
        </form>

        {settings.simulatorEnabled && (
          <div className="card flex flex-col p-6">
            <div className="flex items-center gap-2 text-sm font-medium text-zinc-100">
              <FlaskConical className="size-4 text-teal-300" /> Demo mode
            </div>
            <p className="mt-2 text-sm text-zinc-400">
              No LinkedIn app needed. A simulator stands in for LinkedIn and can fail on purpose, so you can watch the
              retries.
            </p>
            <p className="mt-3 text-xs text-zinc-500">Nothing is posted anywhere.</p>
            <Button className="mt-auto w-full !py-2.5" onClick={startDemo} busy={busy === "demo"}>
              Try the demo
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
