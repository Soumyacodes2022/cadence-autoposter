"use client";

import { AudioLines, LoaderCircle, LogOut } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, formatWhen, useAppState, useNow } from "./client";
import { Composer } from "./composer";
import { Connect } from "./connect";
import { PostCard } from "./post-card";
import { Avatar, ConfirmButton } from "./ui";

type Toast = { id: number; message: string; tone: "ok" | "error" };

export function Studio() {
  const { state, offline, refresh } = useAppState();
  const now = useNow();
  const [toast, setToast] = useState<Toast | null>(null);

  const notify = useCallback(
    (message: string, tone: Toast["tone"] = "ok") => setToast({ id: Date.now(), message, tone }),
    [],
  );
  const fail = useCallback((message: string) => notify(message, "error"), [notify]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  // Surface the result of the OAuth redirect, then tidy the address bar.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const error = params.get("error");
    if (error) fail(error);
    else if (params.has("connected")) notify("LinkedIn connected.");
    else return;
    window.history.replaceState(null, "", "/");
  }, [fail, notify]);

  async function disconnect() {
    try {
      await api("/api/connection", "DELETE");
      await refresh();
    } catch (error) {
      fail((error as Error).message);
    }
  }

  const connection = state?.connection;

  return (
    <div className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
      <header className="flex flex-wrap items-center gap-3 py-5">
        <span className="grid size-9 place-items-center rounded-xl bg-gradient-to-br from-indigo-300 to-indigo-500 text-ink">
          <AudioLines className="size-5" />
        </span>
        <div>
          <p className="font-semibold tracking-tight text-zinc-50">Cadence</p>
          <p className="text-xs text-zinc-500">Scheduled publishing</p>
        </div>

        <div className="ml-auto flex items-center gap-3">
          {state && (
            <span
              className="flex items-center gap-2 rounded-full border border-white/8 px-3 py-1.5 text-xs text-zinc-400"
              title="The background worker publishes due posts"
            >
              <span className="relative flex size-2">
                {state.workerOnline && !offline && (
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                )}
                <span
                  className={`relative size-2 rounded-full ${state.workerOnline && !offline ? "bg-emerald-400" : "bg-rose-400"}`}
                />
              </span>
              {offline ? "Reconnecting" : state.workerOnline ? "Worker live" : "Worker offline"}
            </span>
          )}
          {connection && (
            <div className="flex items-center gap-2 rounded-full border border-white/8 py-1 pr-1 pl-1.5">
              <Avatar name={connection.name} url={connection.avatarUrl} size={24} />
              <span className="hidden max-w-40 truncate text-xs sm:inline">
                {connection.name}
                {connection.provider === "simulator" && <span className="text-teal-300/80"> · Demo</span>}
              </span>
              <ConfirmButton
                label={<LogOut className="size-3.5" aria-label="Disconnect" />}
                confirmLabel="Disconnect?"
                onConfirm={disconnect}
              />
            </div>
          )}
        </div>
      </header>

      <main>
        {!state ? (
          <div className="grid place-items-center py-40 text-zinc-500">
            <LoaderCircle className="size-6 animate-spin" aria-label="Loading" />
          </div>
        ) : (
          <>
            {connection ? (
              <>
                {connection.expired && (
                  <p className="card mb-5 !border-amber-300/30 p-4 text-sm text-amber-100">
                    LinkedIn access expired on {formatWhen(connection.expiresAt)}. Disconnect and connect again.
                  </p>
                )}
                <Composer
                  connection={connection}
                  onError={fail}
                  onScheduled={async (message) => {
                    notify(message);
                    await refresh();
                  }}
                />
              </>
            ) : (
              <Connect settings={state.settings} onChange={refresh} onError={fail} />
            )}

            {(connection || state.posts.length > 0) && (
              <section className="mt-10" aria-label="Your posts">
                <div className="mb-4 flex items-baseline gap-3">
                  <h2 className="text-lg font-semibold tracking-tight text-zinc-100">Queue and history</h2>
                  <span className="text-xs text-zinc-500">Updates live</span>
                </div>
                {state.posts.length === 0 ? (
                  <div className="card grid place-items-center p-12 text-center text-sm text-zinc-500">
                    Nothing queued yet. Schedule your first post above.
                  </div>
                ) : (
                  <div className="grid items-start gap-4 md:grid-cols-2">
                    {state.posts.map((post, index) => (
                      <PostCard
                        key={post.id}
                        post={post}
                        now={now}
                        defaultOpen={index === 0}
                        onChange={refresh}
                        onError={fail}
                      />
                    ))}
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </main>

      <div className="pointer-events-none fixed inset-x-0 bottom-5 z-10 flex justify-center px-4" aria-live="polite">
        {toast && (
          <p
            key={toast.id}
            className={`animate-rise pointer-events-auto max-w-md rounded-xl border px-4 py-3 text-sm shadow-2xl backdrop-blur ${
              toast.tone === "error"
                ? "border-rose-300/30 bg-rose-950/90 text-rose-100"
                : "border-white/10 bg-panel/95 text-zinc-100"
            }`}
          >
            {toast.message}
          </p>
        )}
      </div>
    </div>
  );
}
