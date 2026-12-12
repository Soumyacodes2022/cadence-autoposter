"use client";

import { ChevronDown, ExternalLink, Info, MessageCircle, RefreshCw, Repeat2, ThumbsUp } from "lucide-react";
import { AnimatePresence, animate, motion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import type { PostView } from "@/lib/view";
import { api } from "./client";
import { EASE } from "./motion";
import { Avatar } from "./ui";

/** A number that counts up to its new value instead of jumping. */
export function AnimatedNumber({ value, className }: { value: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const write = (n: number) => {
      shown.current = n;
      el.textContent = Math.round(n).toLocaleString();
    };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return write(value);
    const controls = animate(shown.current, value, { duration: 0.9, ease: EASE, onUpdate: write });
    return () => controls.stop();
  }, [value]);

  return (
    <span ref={ref} className={cn("tabular-nums", className)}>
      0
    </span>
  );
}

function ago(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 10) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes}m ago` : `${Math.round(minutes / 60)}h ago`;
}

export function EngagementPanel({
  post,
  now,
  onChange,
  onError,
}: {
  post: PostView;
  now: number;
  onChange: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const data = post.engagement;
  if (!data) return null;

  if (data.state === "unavailable") {
    return (
      <div className="mt-4 flex gap-2.5 rounded-2xl bg-ivory p-3.5 text-xs text-quiet">
        <Info className="mt-0.5 size-4 shrink-0 text-faint" />
        <p>
          {data.reason}{" "}
          {post.url && (
            <a href={post.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-evergreen hover:underline">
              Open post <ExternalLink className="size-3" />
            </a>
          )}
        </p>
      </div>
    );
  }

  if (data.state === "pending") {
    return (
      <div className="mt-4 rounded-2xl bg-ivory p-3.5" aria-label="Collecting numbers">
        <div className="skeleton h-9 rounded-xl" />
        <p className="mt-2 text-xs text-faint">Collecting numbers from {post.platform === "facebook" ? "Facebook" : "the platform"}…</p>
      </div>
    );
  }

  async function refresh() {
    setBusy(true);
    try {
      await api(`/api/posts/${post.id}`, "POST", { action: "refresh_metrics" });
      await onChange();
    } catch (error) {
      onError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const demo = data.source === "demo";
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease: EASE }}
      className="mt-4 rounded-2xl bg-ivory p-3.5"
    >
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <Stat icon={<ThumbsUp className="size-3.5" />} label="Reactions" value={data.reactionsKnown ? data.reactions : null} />
        <Stat icon={<MessageCircle className="size-3.5" />} label="Comments" value={data.commentsKnown ? data.comments : null} />
        <Stat icon={<Repeat2 className="size-3.5" />} label="Shares" value={data.shares} />
        <div className="ml-auto flex items-center gap-2 text-xs text-faint">
          {demo && <span className="rounded-full bg-lilac px-2 py-0.5 font-medium text-plum">Demo numbers</span>}
          <span suppressHydrationWarning>{demo ? "Live" : ago(now - new Date(data.updatedAt).getTime())}</span>
          {!demo && (
            <button
              type="button"
              onClick={refresh}
              disabled={busy}
              aria-label="Refresh numbers"
              className="rounded-full p-1.5 text-quiet transition hover:bg-white hover:text-ink disabled:opacity-50"
            >
              <RefreshCw className={cn("size-3.5", busy && "animate-spin")} />
            </button>
          )}
        </div>
      </div>

      {data.note && <p className="mt-2.5 text-xs text-rose-ink">Last refresh failed: {data.note}</p>}
      {!data.reactionsKnown && (
        <p className="mt-2.5 text-xs text-quiet">
          Facebook only shares reactions and comments with apps that hold the <b>pages_read_user_content</b> permission.
          Only shares can be shown for now. The README explains how to turn this on.
        </p>
      )}
      {data.reactionsKnown && !data.commentsVisible && data.comments > 0 && (
        <p className="mt-2.5 text-xs text-faint">Facebook shared only the number of comments for this post, not their text.</p>
      )}

      {data.recent.length > 0 && (
        <>
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            className="mt-3 flex items-center gap-1 text-xs font-medium text-evergreen hover:underline"
          >
            <ChevronDown className={cn("size-3.5 transition-transform duration-300", open && "rotate-180")} />
            {open ? "Hide comments" : `Show ${data.recent.length} recent comment${data.recent.length === 1 ? "" : "s"}`}
          </button>
          <AnimatePresence initial={false}>
            {open && (
              <motion.ul
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.4, ease: EASE }}
                className="mt-2 space-y-2.5 overflow-hidden"
              >
                {data.recent.map((comment, index) => (
                  <motion.li
                    key={index}
                    initial={{ opacity: 0, x: -6 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.35, delay: Math.min(index, 6) * 0.05, ease: EASE }}
                    className="flex gap-2.5"
                  >
                    <Avatar name={comment.author ?? "?"} url={null} size={26} />
                    <div className="min-w-0 rounded-2xl rounded-tl-md bg-white px-3 py-2 text-xs shadow-soft">
                      <p className="font-semibold text-ink">{comment.author ?? "Someone"}</p>
                      <p className="mt-0.5 break-words whitespace-pre-wrap text-quiet">{comment.text}</p>
                    </div>
                  </motion.li>
                ))}
              </motion.ul>
            )}
          </AnimatePresence>
        </>
      )}
    </motion.div>
  );
}

function Stat({ icon, label, value }: { icon: ReactNode; label: string; value: number | null }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="grid size-8 place-items-center rounded-full bg-white text-evergreen shadow-soft">{icon}</span>
      <div>
        <p className="font-display text-2xl leading-none">
          {value === null ? <span className="text-faint">—</span> : <AnimatedNumber value={value} />}
        </p>
        <p className="mt-1 text-[11px] text-faint">{label}</p>
      </div>
    </div>
  );
}

/** Totals across every post whose numbers are available. */
export function Totals({ posts }: { posts: PostView[] }) {
  const published = posts.filter((post) => post.status === "published");
  if (!published.length) return null;

  const ready = published.flatMap((post) => (post.engagement?.state === "ready" ? [post.engagement] : []));
  const sum = (pick: (e: (typeof ready)[number]) => number) => ready.reduce((total, e) => total + pick(e), 0);
  const tiles = [
    { label: "Published", value: published.length },
    { label: "Reactions", value: sum((e) => e.reactions) },
    { label: "Comments", value: sum((e) => e.comments) },
    { label: "Shares", value: sum((e) => e.shares) },
  ];

  return (
    <div className="mb-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map((tile, index) => (
          <motion.div
            key={tile.label}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: index * 0.06, ease: EASE }}
            className="rounded-2xl border border-line bg-paper px-4 py-3.5 shadow-soft"
          >
            <p className="font-display text-3xl leading-none">
              <AnimatedNumber value={tile.value} />
            </p>
            <p className="mt-1.5 text-xs text-faint">{tile.label}</p>
          </motion.div>
        ))}
      </div>
      <p className="mt-2 text-xs text-faint">
        Facebook numbers are read from your Page every few minutes. LinkedIn does not share them with this kind of app.
        {published.some((post) => post.mode === "demo") && " Demo posts show simulated numbers."}
      </p>
    </div>
  );
}
