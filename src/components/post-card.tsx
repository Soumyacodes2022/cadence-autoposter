"use client";

import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock3,
  ExternalLink,
  LoaderCircle,
  RotateCw,
  Trash2,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import type { PostView } from "@/lib/view";
import { api, formatClock, formatCountdown, formatWhen } from "./client";
import { Button, ConfirmButton } from "./ui";

const STATUS = {
  scheduled: { label: "Scheduled", icon: Clock3, badge: "border-sky-300/25 bg-sky-300/10 text-sky-200" },
  processing: { label: "Processing", icon: LoaderCircle, badge: "border-amber-300/25 bg-amber-300/10 text-amber-200" },
  published: { label: "Published", icon: CheckCircle2, badge: "border-emerald-300/25 bg-emerald-300/10 text-emerald-200" },
  failed: { label: "Failed", icon: XCircle, badge: "border-rose-300/25 bg-rose-300/10 text-rose-200" },
} as const;

const DOT = { info: "bg-zinc-500", success: "bg-emerald-400", warn: "bg-amber-400", error: "bg-rose-400" };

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
  const status = STATUS[post.status];
  const Icon = status.icon;

  const retrying = post.status === "scheduled" && post.attemptCount > 0;
  const target = new Date(retrying ? post.nextAttemptAt : post.scheduledAt).getTime();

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
    <article className="card animate-rise relative overflow-hidden p-5">
      {post.status === "processing" && (
        <div className="absolute inset-x-0 top-0 h-px overflow-hidden">
          <div className="animate-sweep h-px w-1/3 bg-gradient-to-r from-transparent via-amber-300 to-transparent" />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${status.badge}`}
          data-status={post.status}
        >
          <Icon className={`size-3.5 ${post.status === "processing" ? "animate-spin" : ""}`} />
          {retrying ? "Scheduled · retrying" : status.label}
        </span>
        {post.provider === "simulator" && (
          <span className="rounded-full border border-teal-300/20 px-2 py-0.5 text-[11px] text-teal-200/70">Demo</span>
        )}
        <span className="ml-auto text-xs text-zinc-500 tabular-nums" suppressHydrationWarning>
          {post.status === "published" && post.publishedAt ? (
            `Published ${formatWhen(post.publishedAt)}`
          ) : post.status === "scheduled" ? (
            target > now ? (
              <>
                {retrying ? "Next attempt" : formatWhen(target)} in{" "}
                <span className="font-mono text-zinc-200">{formatCountdown(target - now)}</span>
              </>
            ) : (
              "Due now"
            )
          ) : (
            `Due ${formatWhen(post.scheduledAt)}`
          )}
        </span>
      </div>

      <p className="mt-3 line-clamp-3 text-sm leading-relaxed break-words whitespace-pre-wrap">{post.content}</p>

      {post.status === "failed" && post.error && (
        <div
          className={`mt-4 rounded-xl border p-3 text-sm ${
            post.outcomeUnknown
              ? "border-amber-300/25 bg-amber-300/[0.07] text-amber-100"
              : "border-rose-300/20 bg-rose-300/[0.06] text-rose-100"
          }`}
        >
          <p className="flex gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>{post.error}</span>
          </p>
          {post.outcomeUnknown && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="mr-auto text-xs text-amber-100/70">Check your profile, then choose:</span>
              <Button className="!py-1.5 text-xs" disabled={busy} onClick={() => run("POST", { action: "mark_published" })}>
                <CheckCircle2 className="size-3.5" /> It is there
              </Button>
              <ConfirmButton
                label="It is not there, send again"
                confirmLabel="Confirm: send again"
                onConfirm={() => run("POST", { action: "retry", confirmedNotPosted: true })}
              />
            </div>
          )}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-200"
        >
          <ChevronDown className={`size-3.5 transition ${open ? "rotate-180" : ""}`} />
          Activity · {post.attemptCount} of {post.maxAttempts} attempts
        </button>
        <div className="ml-auto flex items-center gap-1">
          {post.url && (
            <a
              href={post.url}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1.5 px-2 text-xs text-sky-300 hover:underline"
            >
              View on LinkedIn <ExternalLink className="size-3" />
            </a>
          )}
          {post.status === "failed" && !post.outcomeUnknown && (
            <Button className="!py-1.5 text-xs" busy={busy} onClick={() => run("POST", { action: "retry" })}>
              <RotateCw className="size-3.5" /> Retry
            </Button>
          )}
          {(post.status === "scheduled" || post.status === "failed") && (
            <ConfirmButton
              label={
                <>
                  <Trash2 className="size-3.5" /> {post.status === "scheduled" ? "Cancel" : "Dismiss"}
                </>
              }
              confirmLabel={post.status === "scheduled" ? "Confirm cancel" : "Confirm dismiss"}
              onConfirm={() => run("DELETE")}
            />
          )}
        </div>
      </div>

      {open && (
        <ol className="mt-3 space-y-2.5 border-t border-white/8 pt-3">
          {post.events.map((event, index) => (
            <li key={index} className="flex items-start gap-3 text-xs">
              <time className="w-20 shrink-0 font-mono text-zinc-500" dateTime={event.at}>
                {formatClock(event.at)}
              </time>
              <span className={`mt-1.5 size-1.5 shrink-0 rounded-full ${DOT[event.level]}`} />
              <span className="text-zinc-400">{event.message}</span>
            </li>
          ))}
          {post.urn && <li className="font-mono text-[11px] break-all text-zinc-500">{post.urn}</li>}
        </ol>
      )}
    </article>
  );
}
