"use client";

import { LockKeyhole, RefreshCcw, ShieldCheck } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { PLATFORM_LABEL } from "@/lib/platforms/types";
import { BrandLogo, CadenceMark } from "./brand";
import { useAppState, useNow } from "./client";
import { Composer } from "./composer";
import { Connectors, PageChooser } from "./connectors";
import { fireConfetti } from "./confetti";
import { Totals } from "./engagement";
import { EASE, Float, Reveal, Stagger, StaggerItem } from "./motion";
import { PostCard } from "./post-card";

type Toast = { id: number; message: string; tone: "ok" | "error" };

export function Studio({ brandLogo }: { brandLogo: string | null }) {
  const { state, offline, refresh } = useAppState();
  const now = useNow();
  const [toast, setToast] = useState<Toast | null>(null);
  const [choiceDismissed, setChoiceDismissed] = useState(false);

  const notify = useCallback(
    (message: string, tone: Toast["tone"] = "ok") => setToast({ id: Date.now(), message, tone }),
    [],
  );
  const fail = useCallback((message: string) => notify(message, "error"), [notify]);
  const say = useCallback((message: string) => notify(message), [notify]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  // Surface the result of an OAuth redirect, then tidy the address bar.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const error = params.get("error");
    const connected = params.get("connected");
    if (error) fail(error);
    else if (connected) say(`${PLATFORM_LABEL[connected as keyof typeof PLATFORM_LABEL] ?? "Account"} connected.`);
    else if (!params.has("choose")) return;
    window.history.replaceState(null, "", "/");
  }, [fail, say]);

  // A post that goes live while you watch earns a small celebration.
  const seen = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    if (!state) return;
    const next = new Map(state.posts.map((post) => [post.id, post.status]));
    if (seen.current) {
      const arrived = state.posts.filter((post) => {
        const before = seen.current!.get(post.id);
        return before && before !== "published" && post.status === "published";
      });
      if (arrived.length) {
        fireConfetti();
        say(`Published to ${arrived.map((post) => PLATFORM_LABEL[post.platform]).join(" and ")}.`);
      }
    }
    seen.current = next;
  }, [state, say]);

  useEffect(() => {
    if (!state?.pageChoice) setChoiceDismissed(false);
  }, [state?.pageChoice]);

  const hasConnections = Boolean(state?.connections.length);
  const shared = state && { state, refresh, notify: say, fail };

  return (
    <div className="mx-auto max-w-6xl px-4 pb-28 sm:px-6">
      <header className="flex flex-wrap items-center gap-3.5 py-5">
        <BrandLogo src={brandLogo} />
        <CadenceMark />
        <div>
          <p className="font-display text-2xl leading-none">Cadence</p>
          <p className="mt-1 text-xs text-faint">Schedule · Publish · Grow</p>
        </div>
        {state && (
          <motion.span
            initial={{ opacity: 0, x: 8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.5, ease: EASE }}
            className="glass ml-auto flex items-center gap-2 rounded-full border border-line px-3.5 py-1.5 text-xs text-quiet"
            title="The background worker publishes due posts"
          >
            <span className="relative flex size-2">
              {state.workerOnline && !offline && (
                <span className="animate-ping-soft absolute inline-flex size-full rounded-full bg-sage-ink opacity-60" />
              )}
              <span className={cn("relative size-2 rounded-full", state.workerOnline && !offline ? "bg-sage-ink" : "bg-rose-ink")} />
            </span>
            {offline ? "Reconnecting" : state.workerOnline ? "Worker live" : "Worker offline"}
          </motion.span>
        )}
      </header>

      <main>
        {!state || !shared ? (
          <div className="grid gap-4 pt-16 md:grid-cols-2" aria-label="Loading">
            <div className="skeleton h-56 rounded-card" />
            <div className="skeleton h-56 rounded-card" />
          </div>
        ) : (
          <AnimatePresence mode="wait" initial={false}>
            {hasConnections ? (
              <motion.div
                key="workspace"
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.5, ease: EASE }}
              >
                <Stagger gap={0.06}>
                  <Connectors compact {...shared} />
                </Stagger>
                <Reveal delay={0.12} className="mt-6">
                  <Composer
                    connections={state.connections}
                    onError={fail}
                    onScheduled={async (message) => {
                      say(message);
                      await refresh();
                    }}
                  />
                </Reveal>
                <Queue posts={state.posts} now={now} refresh={refresh} fail={fail} />
              </motion.div>
            ) : (
              <motion.div
                key="welcome"
                exit={{ opacity: 0, y: -12 }}
                transition={{ duration: 0.4, ease: EASE }}
              >
                <Welcome />
                <Stagger delay={0.35}>
                  <Connectors compact={false} {...shared} />
                </Stagger>
                <Reveal delay={0.9} className="mt-8 text-center text-xs text-faint">
                  <p className="inline-flex items-center gap-2">
                    <LockKeyhole className="size-3.5" /> Tokens are encrypted at rest and never reach your browser.
                  </p>
                </Reveal>
              </motion.div>
            )}
          </AnimatePresence>
        )}
      </main>

      <AnimatePresence>
        {state?.pageChoice && !choiceDismissed && shared && (
          <PageChooser
            pages={state.pageChoice}
            refresh={refresh}
            notify={say}
            fail={fail}
            onClose={() => setChoiceDismissed(true)}
          />
        )}
      </AnimatePresence>

      <div className="pointer-events-none fixed inset-x-0 bottom-6 z-40 flex justify-center px-4" aria-live="polite">
        <AnimatePresence mode="wait">
          {toast && (
            <motion.p
              key={toast.id}
              initial={{ opacity: 0, y: 24, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.97 }}
              transition={{ duration: 0.4, ease: EASE }}
              className={cn(
                "pointer-events-auto max-w-md rounded-2xl border px-5 py-3 text-sm font-medium shadow-pop",
                toast.tone === "error" ? "border-rose bg-rose text-rose-ink" : "border-line bg-paper text-ink",
              )}
            >
              {toast.message}
            </motion.p>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

function Welcome() {
  return (
    <section className="grid items-center gap-8 pt-6 pb-10 md:grid-cols-[1.2fr_1fr] md:pt-12 md:pb-14">
      <Stagger gap={0.1}>
        <StaggerItem>
          <span className="inline-flex items-center gap-2 rounded-full bg-evergreen-50 px-3.5 py-1.5 text-xs font-semibold text-evergreen">
            <ShieldCheck className="size-3.5" /> Retries automatically. Never posts twice.
          </span>
        </StaggerItem>
        <StaggerItem>
          <h1 className="font-display mt-5 text-[2.9rem] leading-[1.02] sm:text-7xl">
            Write it once.
            <br />
            <em className="text-evergreen">Publish it on time.</em>
          </h1>
        </StaggerItem>
        <StaggerItem>
          <p className="mt-5 max-w-lg text-lg text-quiet">
            Connect LinkedIn and Facebook, schedule a post, and watch every step of its delivery. If a service hiccups,
            Cadence waits and tries again, without ever creating a duplicate.
          </p>
        </StaggerItem>
        <StaggerItem>
          <ul className="mt-6 flex flex-wrap gap-2.5 text-sm text-quiet">
            {["Live status", "Smart retries", "Duplicate protection"].map((item) => (
              <li key={item} className="flex items-center gap-2 rounded-full border border-line bg-paper px-3.5 py-1.5">
                <RefreshCcw className="size-3.5 text-evergreen-600" /> {item}
              </li>
            ))}
          </ul>
        </StaggerItem>
      </Stagger>

      <Reveal delay={0.2} className="relative mx-auto hidden w-full max-w-sm md:block">
        <Float amplitude={14} duration={8} rotate={2}>
          {/* The artwork has a white backdrop; multiply lets the page show through. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/assets/art/orb.webp" alt="" width={620} height={620} className="w-full mix-blend-multiply [mask-image:radial-gradient(closest-side,black_72%,transparent)]" />
        </Float>
      </Reveal>
    </section>
  );
}

function Queue({
  posts,
  now,
  refresh,
  fail,
}: {
  posts: NonNullable<ReturnType<typeof useAppState>["state"]>["posts"];
  now: number;
  refresh: () => Promise<void>;
  fail: (message: string) => void;
}) {
  return (
    <section className="mt-12" aria-label="Your posts">
      <div className="mb-5 flex items-baseline gap-3">
        <h2 className="font-display text-3xl">Queue and history</h2>
        <span className="flex items-center gap-1.5 text-xs text-faint">
          <span className="animate-pulse-soft size-1.5 rounded-full bg-sage-ink" /> Updates live
        </span>
      </div>

      <Totals posts={posts} />

      {posts.length === 0 ? (
        <Reveal className="grid place-items-center rounded-card border border-dashed border-line-strong bg-paper/60 px-6 py-12 text-center">
          <Float amplitude={8} duration={6}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/assets/art/lens.png" alt="" width={120} height={120} className="mx-auto w-28 mix-blend-multiply" />
          </Float>
          <p className="font-display mt-2 text-2xl">Nothing queued yet</p>
          <p className="mt-1 text-sm text-quiet">Write a post above and it will show up here, step by step.</p>
        </Reveal>
      ) : (
        <motion.div layout className="grid items-start gap-4 md:grid-cols-2">
          <AnimatePresence mode="popLayout" initial={false}>
            {posts.map((post, index) => (
              <motion.div
                key={post.id}
                layout
                initial={{ opacity: 0, y: 24, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ duration: 0.5, ease: EASE }}
              >
                <PostCard post={post} now={now} defaultOpen={index < 2} onChange={refresh} onError={fail} />
              </motion.div>
            ))}
          </AnimatePresence>
        </motion.div>
      )}
    </section>
  );
}
