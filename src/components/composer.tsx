"use client";

import { CalendarClock, FlaskConical, Globe2, MessageSquare, Repeat2, Send, ThumbsUp } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Scenario } from "@/lib/linkedin/types";
import type { AppState } from "@/lib/view";
import { api, formatWhen } from "./client";
import { Avatar, Button } from "./ui";

const LIMIT = 3000;

const WHEN = [
  { id: "now", label: "Right away" },
  { id: "minute", label: "In 1 min" },
  { id: "hour", label: "In 1 hour" },
  { id: "tomorrow", label: "Tomorrow 9 AM" },
  { id: "custom", label: "Pick a time" },
] as const;
type When = (typeof WHEN)[number]["id"];

const SCENARIO_OPTIONS: { id: Scenario; label: string; hint: string }[] = [
  { id: "success", label: "Succeeds", hint: "Publishes on the first attempt." },
  { id: "flaky", label: "Fails twice", hint: "Two 503 errors, then success. Watch the delays double." },
  { id: "rate_limited", label: "Rate limited", hint: "A 429 asking to wait 12s, then success." },
  { id: "outage", label: "Outage", hint: "503 every time. Gives up after the last attempt." },
  { id: "rejected", label: "Rejected", hint: "A permanent error. No retry." },
  { id: "timeout", label: "No reply", hint: "Sent, never answered. Held for you, never re-sent blindly." },
];

function resolveTime(when: When, custom: string): Date | null {
  const now = new Date();
  if (when === "now") return now;
  if (when === "minute") return new Date(now.getTime() + 60_000);
  if (when === "hour") return new Date(now.getTime() + 3_600_000);
  if (when === "tomorrow") {
    const date = new Date(now);
    date.setDate(date.getDate() + 1);
    date.setHours(9, 0, 0, 0);
    return date;
  }
  const date = new Date(custom);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** datetime-local wants local time without a zone suffix. */
const toLocalInput = (date: Date) =>
  new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

export function Composer({
  connection,
  onScheduled,
  onError,
}: {
  connection: NonNullable<AppState["connection"]>;
  onScheduled: (message: string) => Promise<void>;
  onError: (message: string) => void;
}) {
  const [content, setContent] = useState("");
  const [when, setWhen] = useState<When>("minute");
  const [custom, setCustom] = useState("");
  const [scenario, setScenario] = useState<Scenario>("success");
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(0);
  const [zone, setZone] = useState("");

  useEffect(() => setZone(Intl.DateTimeFormat().resolvedOptions().timeZone), []);

  // One key per distinct draft: resending the same draft (double click, flaky
  // network) can never create a second post.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const idempotencyKey = useMemo(() => crypto.randomUUID(), [content, when, custom, scenario, submitted]);

  const simulated = connection.provider === "simulator";
  const length = content.trim().length;
  const over = length > LIMIT;
  const time = resolveTime(when, custom);

  async function schedule() {
    const scheduledAt = resolveTime(when, custom);
    if (!scheduledAt) return onError("Pick a date and time.");
    setBusy(true);
    try {
      await api("/api/posts", "POST", {
        content,
        scheduledAt: scheduledAt.toISOString(),
        idempotencyKey,
        scenario: simulated ? scenario : undefined,
      });
      setContent("");
      setSubmitted((n) => n + 1);
      await onScheduled(when === "now" ? "Queued. Publishing now." : `Scheduled for ${formatWhen(scheduledAt)}.`);
    } catch (error) {
      onError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const chip = (active: boolean) =>
    `rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
      active
        ? "border-indigo-300/50 bg-indigo-400/15 text-indigo-100"
        : "border-white/8 text-zinc-400 hover:border-white/20 hover:text-zinc-200"
    }`;

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
      <section className="card overflow-hidden" aria-label="Compose">
        <textarea
          value={content}
          onChange={(event) => setContent(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && length && !over && !busy) void schedule();
          }}
          placeholder="What do you want to share?"
          aria-label="Post content"
          rows={8}
          className="block w-full resize-y bg-transparent p-5 text-[15px] leading-relaxed outline-none placeholder:text-zinc-600"
        />

        <div className="space-y-4 border-t border-white/8 p-5">
          <fieldset>
            <legend className="mb-2 flex items-center gap-1.5 text-xs text-zinc-500">
              <CalendarClock className="size-3.5" /> When {zone && <span>· {zone}</span>}
            </legend>
            <div className="flex flex-wrap items-center gap-2">
              {WHEN.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={when === option.id}
                  className={chip(when === option.id)}
                  onClick={() => {
                    setWhen(option.id);
                    if (option.id === "custom" && !custom) setCustom(toLocalInput(new Date(Date.now() + 15 * 60_000)));
                  }}
                >
                  {option.label}
                </button>
              ))}
              {when === "custom" && (
                <input
                  type="datetime-local"
                  value={custom}
                  min={toLocalInput(new Date())}
                  onChange={(event) => setCustom(event.target.value)}
                  aria-label="Publish date and time"
                  className="rounded-lg border border-white/10 bg-black/30 px-3 py-1 text-xs outline-none"
                />
              )}
            </div>
          </fieldset>

          {simulated && (
            <fieldset className="rounded-xl border border-teal-300/15 bg-teal-300/[0.04] p-3">
              <legend className="flex items-center gap-1.5 px-1 text-xs text-teal-200/80">
                <FlaskConical className="size-3.5" /> How should the simulator behave?
              </legend>
              <div className="flex flex-wrap gap-2">
                {SCENARIO_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={scenario === option.id}
                    className={chip(scenario === option.id)}
                    onClick={() => setScenario(option.id)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs text-zinc-500">{SCENARIO_OPTIONS.find((o) => o.id === scenario)?.hint}</p>
            </fieldset>
          )}

          <div className="flex items-center justify-between gap-3">
            <span className={`font-mono text-xs tabular-nums ${over ? "text-rose-300" : "text-zinc-500"}`}>
              {length.toLocaleString()} / {LIMIT.toLocaleString()}
            </span>
            <Button variant="primary" onClick={schedule} busy={busy} disabled={!length || over || !time}>
              <Send className="size-4" /> {when === "now" ? "Publish now" : "Schedule post"}
            </Button>
          </div>
        </div>
      </section>

      <Preview connection={connection} content={content} time={when === "custom" ? time : null} />
    </div>
  );
}

function Preview({
  connection,
  content,
  time,
}: {
  connection: NonNullable<AppState["connection"]>;
  content: string;
  time: Date | null;
}) {
  return (
    <aside className="card p-5" aria-label="Preview">
      <p className="mb-4 text-xs font-medium tracking-wide text-zinc-500 uppercase">Preview</p>
      <div className="flex items-center gap-3">
        <Avatar name={connection.name} url={connection.avatarUrl} size={44} />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-zinc-100">{connection.name}</p>
          <p className="flex items-center gap-1 text-xs text-zinc-500">
            {time ? formatWhen(time) : "Now"} · <Globe2 className="size-3" /> Anyone
          </p>
        </div>
      </div>
      <p className="mt-4 max-h-80 min-h-24 overflow-y-auto text-sm leading-relaxed break-words whitespace-pre-wrap">
        {content ? (
          content.split(/(#[\p{L}\p{N}_]+)/u).map((part, index) =>
            index % 2 ? (
              <span key={index} className="font-medium text-sky-300">
                {part}
              </span>
            ) : (
              part
            ),
          )
        ) : (
          <span className="text-zinc-600">Your post will appear here.</span>
        )}
      </p>
      <div className="mt-4 flex justify-around border-t border-white/8 pt-3 text-xs text-zinc-600" aria-hidden>
        {[
          [ThumbsUp, "Like"],
          [MessageSquare, "Comment"],
          [Repeat2, "Repost"],
          [Send, "Send"],
        ].map(([Icon, label]) => {
          const I = Icon as typeof ThumbsUp;
          return (
            <span key={label as string} className="flex items-center gap-1.5">
              <I className="size-3.5" /> {label as string}
            </span>
          );
        })}
      </div>
    </aside>
  );
}
