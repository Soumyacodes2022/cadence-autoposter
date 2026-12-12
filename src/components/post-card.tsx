"use client";

import { ChevronDown, Clock3, ExternalLink, LoaderCircle, RotateCw, Trash2, TriangleAlert, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { PLATFORM_LABEL } from "@/lib/platforms/types";
import type { PostView } from "@/lib/view";
import { PlatformMark } from "./brand";
import { api, formatClock, formatCountdown, formatWhen } from "./client";
import { EngagementPanel } from "./engagement";
import { Gallery } from "./gallery";
import { EASE } from "./motion";
import { Button, ConfirmButton } from "./ui";

const TONE = {
  scheduled: "bg-ice text-ice-ink",
  retrying: "bg-sand text-sand-ink",
  processing: "bg-sand text-sand-ink",
  published: "bg-sage text-sage-ink",
  failed: "bg-rose text-rose-ink",
} as const;

const DOT = { info: "bg-line-strong", success: "bg-sage-ink", warn: "bg-sand-ink", error: "bg-rose-ink" };

export function PostCard({
  post,
  now,
  defaultOpen,
  onChange,
  onError,
}: {
  post: PostView;
  now: number;
  defaultOpen: boolean;
  onChange: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [busy, setBusy] = useState(false);

  const retrying = post.status === "scheduled" && post.attemptCount > 0;
  const target = new Date(retrying ? post.nextAttemptAt : post.scheduledAt).getTime();
  const label = PLATFORM_LABEL[post.platform];

  async function run(method: "POST" | "DELETE", body?: unknown) {
    setBusy(true);
    try {
      await api(`/api/posts/${post.id}`, method, body);
      await onChange();
    } catch (error) {
      onError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="relative h-full overflow-hidden rounded-card border border-line bg-paper p-5 shadow-soft transition-shadow duration-300 hover:shadow-lift">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <PlatformMark platform={post.platform} className="size-7" />
        <StatusPill post={post} retrying={retrying} />
        {post.mode === "demo" && (
          <span className="rounded-full bg-lilac px-2 py-0.5 text-[11px] font-medium text-plum">Demo</span>
        )}
        <span className="ml-auto text-xs text-quiet tabular-nums" suppressHydrationWarning>
          {post.status === "published" && post.publishedAt ? (
            `Published ${formatWhen(post.publishedAt)}`
          ) : post.status === "scheduled" ? (
            target > now ? (
              <>
                {retrying ? "Next attempt" : formatWhen(target)} in{" "}
                <span className="font-mono font-medium text-ink">{formatCountdown(target - now)}</span>
              </>
            ) : (
              "Due now"
            )
          ) : (
            `Due ${formatWhen(post.scheduledAt)}`
          )}
        </span>
      </div>

      <p className="mt-3.5 line-clamp-3 text-sm leading-relaxed break-words whitespace-pre-wrap">{post.content}</p>
      <Gallery urls={post.images} variant="strip" />

      <Rail post={post} />
      {retrying && <RetryBar post={post} now={now} target={target} />}
      <EngagementPanel post={post} now={now} onChange={onChange} onError={onError} />

      <AnimatePresence initial={false}>
        {post.status === "failed" && post.error && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.4, ease: EASE }}
            className="overflow-hidden"
          >
            <div
              className={cn(
                "mt-4 rounded-2xl p-3.5 text-sm",
                post.outcomeUnknown ? "bg-sand text-sand-ink" : "bg-rose text-rose-ink",
              )}
            >
              <p className="flex gap-2">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                <span>{post.error}</span>
              </p>
              {post.outcomeUnknown && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span className="mr-auto text-xs opacity-80">Check {label}, then choose:</span>
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => run("POST", { action: "mark_published" })}>
                    It is there
                  </Button>
                  <ConfirmButton
                    label="It is not there, send again"
                    confirmLabel="Confirm: send again"
                    onConfirm={() => run("POST", { action: "retry", confirmedNotPosted: true })}
                  />
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="flex items-center gap-1 text-xs text-quiet transition-colors hover:text-ink"
        >
          <ChevronDown className={cn("size-3.5 transition-transform duration-300", open && "rotate-180")} />
          Activity · {post.attemptCount} of {post.maxAttempts} attempts
        </button>
        <div className="ml-auto flex items-center gap-1">
          {post.url && (
            <a
              href={post.url}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1.5 px-2 text-xs font-medium text-evergreen hover:underline"
            >
              View on {label} <ExternalLink className="size-3" />
            </a>
          )}
          {post.status === "failed" && !post.outcomeUnknown && (
            <Button size="sm" busy={busy} onClick={() => run("POST", { action: "retry" })} icon={<RotateCw className="size-3.5" />}>
              Retry
            </Button>
          )}
          {(post.status === "scheduled" || post.status === "failed") && (
            <ConfirmButton
              label={
                <span className="flex items-center gap-1.5">
                  <Trash2 className="size-3.5" /> {post.status === "scheduled" ? "Cancel" : "Dismiss"}
                </span>
              }
              confirmLabel={post.status === "scheduled" ? "Confirm cancel" : "Confirm dismiss"}
              onConfirm={() => run("DELETE")}
            />
          )}
        </div>
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.ol
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.4, ease: EASE }}
            className="mt-3 space-y-2.5 overflow-hidden border-t border-line pt-3"
          >
            {post.events.map((event, index) => (
              <motion.li
                key={index}
                initial={{ opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.35, delay: Math.min(index, 8) * 0.04, ease: EASE }}
                className="flex items-start gap-3 text-xs"
              >
                <time className="w-[5.75rem] shrink-0 font-mono whitespace-nowrap text-faint" dateTime={event.at}>
                  {formatClock(event.at)}
                </time>
                <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", DOT[event.level])} />
                <span className="text-quiet">{event.message}</span>
              </motion.li>
            ))}
            {post.remoteId && post.mode === "live" && (
              <li className="font-mono text-[11px] break-all text-faint">{post.remoteId}</li>
            )}
          </motion.ol>
        )}
      </AnimatePresence>
    </article>
  );
}

function StatusPill({ post, retrying }: { post: PostView; retrying: boolean }) {
  const key = retrying ? "retrying" : post.status;
  const text = { scheduled: "Scheduled", retrying: "Retrying", processing: "Sending", published: "Published", failed: "Failed" }[key];
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.span
        key={key}
        data-status={post.status}
        initial={{ opacity: 0, y: 6, scale: 0.94 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -6, scale: 0.94 }}
        transition={{ duration: 0.25, ease: EASE }}
        className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold", TONE[key])}
      >
        <StatusIcon status={key} />
        {text}
      </motion.span>
    </AnimatePresence>
  );
}

function StatusIcon({ status }: { status: keyof typeof TONE }) {
  if (status === "processing") return <LoaderCircle className="size-3.5 animate-spin" />;
  if (status === "retrying") return <RotateCw className="size-3.5" />;
  if (status === "failed") return <X className="size-3.5" />;
  if (status === "published") {
    // The tick draws itself.
    return (
      <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
        <motion.path d="M5 12.5l4.5 4.5L19 7.5" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.5, delay: 0.15, ease: EASE }} />
      </svg>
    );
  }
  return <Clock3 className="size-3.5" />;
}

/** Scheduled, Sending, Live: the bar fills as the post moves through them. */
function Rail({ post }: { post: PostView }) {
  const step = post.status === "scheduled" ? 0 : post.status === "published" ? 2 : 1;
  const fill = [5, 52, 100][step]!;
  const failed = post.status === "failed";
  const steps = ["Scheduled", post.status === "failed" ? "Failed" : "Sending", "Live"];
  return (
    <div className="mt-4" aria-hidden>
      <div className="relative h-1.5 overflow-hidden rounded-full bg-slate">
        <motion.div
          className="absolute inset-y-0 left-0 rounded-full"
          initial={false}
          animate={{
            width: `${fill}%`,
            backgroundColor: failed ? "#d9708a" : post.status === "published" ? "#2b6a4e" : "#7ea6d3",
          }}
          transition={{ duration: 0.9, ease: EASE }}
        />
        {post.status === "processing" && (
          <span className="animate-sweep absolute inset-y-0 left-0 w-1/4 bg-gradient-to-r from-transparent via-white/70 to-transparent" />
        )}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] font-medium">
        {steps.map((name, index) => (
          <span
            key={name}
            className={cn(
              "transition-colors duration-500",
              index <= step ? (failed && index === 1 ? "text-rose-ink" : "text-ink") : "text-faint",
              index === 1 && "text-center",
              index === 2 && "text-right",
            )}
          >
            {name}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Shrinks to empty as the next attempt approaches. */
function RetryBar({ post, now, target }: { post: PostView; now: number; target: number }) {
  const start = post.events.findLast((event) => event.type === "retry_scheduled");
  const from = start ? new Date(start.at).getTime() : target - 30_000;
  const remaining = Math.max(0, Math.min(1, (target - now) / Math.max(1, target - from)));
  return (
    <div className="mt-3 h-1 overflow-hidden rounded-full bg-sand" aria-hidden>
      <div
        className="h-full rounded-full bg-sand-ink/45 transition-[width] duration-1000 ease-linear"
        style={{ width: `${remaining * 100}%` }}
      />
    </div>
  );
}
