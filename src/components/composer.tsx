"use client";

import { Check, FlaskConical, Globe2, ImagePlus, MessageSquare, Repeat2, Send, ThumbsUp, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { PLATFORM_LABEL, PLATFORMS, type Platform, type Scenario } from "@/lib/platforms/types";
import type { AppState, ConnectionView } from "@/lib/view";
import { PlatformMark } from "./brand";
import { apiForm, formatWhen } from "./client";
import { Gallery } from "./gallery";
import { EASE } from "./motion";
import { Avatar, Button, Segmented } from "./ui";

const LIMIT = 3000;
const MAX_IMAGES = 4;
const MAX_IMAGE_MB = 8;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif"];

type Attachment = { id: string; file: File; url: string };

const WHEN = [
  { value: "now", label: "Right away" },
  { value: "minute", label: "In 1 min" },
  { value: "hour", label: "In 1 hour" },
  { value: "tomorrow", label: "Tomorrow 9 AM" },
  { value: "custom", label: "Pick a time" },
] as const;
type When = (typeof WHEN)[number]["value"];

const SCENARIOS: { value: Scenario; label: string; hint: string }[] = [
  { value: "success", label: "Succeeds", hint: "Publishes on the first attempt." },
  { value: "flaky", label: "Fails twice", hint: "Two temporary errors, then success. Watch the delays double." },
  { value: "rate_limited", label: "Rate limited", hint: "Asked to wait 12 seconds, then success." },
  { value: "outage", label: "Outage", hint: "Fails every time. Gives up after the last attempt." },
  { value: "rejected", label: "Rejected", hint: "A permanent error. No retry." },
  { value: "timeout", label: "No reply", hint: "Sent but never answered. Held for you, never re-sent blindly." },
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
  connections,
  onScheduled,
  onError,
}: {
  connections: AppState["connections"];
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
  const [selected, setSelected] = useState<Platform[]>([]);
  const [previewing, setPreviewing] = useState<Platform | null>(null);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  // Free the in-browser copies of the pictures when the composer goes away.
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;
  useEffect(() => () => attachmentsRef.current.forEach((a) => URL.revokeObjectURL(a.url)), []);

  function addFiles(list: FileList | File[]) {
    const problems: string[] = [];
    const good: File[] = [];
    for (const file of Array.from(list)) {
      if (!IMAGE_TYPES.includes(file.type)) problems.push(`${file.name} is not a JPG, PNG or GIF picture.`);
      else if (file.size > MAX_IMAGE_MB * 1024 * 1024) problems.push(`${file.name} is larger than ${MAX_IMAGE_MB} MB.`);
      else good.push(file);
    }
    const room = MAX_IMAGES - attachments.length;
    if (good.length > room) problems.push(`A post can have up to ${MAX_IMAGES} images.`);
    const added = good.slice(0, Math.max(0, room)).map((file) => ({ id: crypto.randomUUID(), file, url: URL.createObjectURL(file) }));
    if (added.length) setAttachments((current) => [...current, ...added]);
    if (problems.length) onError(problems[0]!);
  }

  function removeAttachment(id: string) {
    const gone = attachments.find((a) => a.id === id);
    if (gone) URL.revokeObjectURL(gone.url);
    setAttachments((current) => current.filter((a) => a.id !== id));
  }

  useEffect(() => setZone(Intl.DateTimeFormat().resolvedOptions().timeZone), []);

  // Keep the selection in step with what is connected: newly connected
  // platforms switch on, disconnected ones switch off.
  const known = useRef<Platform[]>([]);
  useEffect(() => {
    const connected = connections.filter((c) => !c.expired).map((c) => c.platform);
    // Read the ref now: the updater below runs later, after the ref is rewritten.
    const before = known.current;
    known.current = connected;
    setSelected((current) => [
      ...current.filter((platform) => connected.includes(platform)),
      ...connected.filter((platform) => !before.includes(platform) && !current.includes(platform)),
    ]);
  }, [connections]);

  const byPlatform = new Map<Platform, ConnectionView>(connections.map((c) => [c.platform, c]));
  const active = selected.filter((platform) => byPlatform.has(platform));
  const showing = previewing && active.includes(previewing) ? previewing : active[0];
  const hasDemo = active.some((platform) => byPlatform.get(platform)?.mode === "demo");

  // One key per distinct draft: resending the same draft (double click, flaky
  // network) can never create a second post.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const idempotencyKey = useMemo(() => crypto.randomUUID(), [content, when, custom, scenario, submitted, active.join(), attachments.map((a) => a.id).join()]);

  const length = content.trim().length;
  const over = length > LIMIT;
  const time = resolveTime(when, custom);

  async function schedule() {
    const scheduledAt = resolveTime(when, custom);
    if (!scheduledAt) return onError("Pick a date and time.");
    setBusy(true);
    try {
      const form = new FormData();
      form.append(
        "payload",
        JSON.stringify({
          content,
          platforms: active,
          scheduledAt: scheduledAt.toISOString(),
          idempotencyKey,
          scenario: hasDemo ? scenario : undefined,
        }),
      );
      for (const attachment of attachments) form.append("images", attachment.file, attachment.file.name);
      await apiForm("/api/posts", form);
      setContent("");
      attachments.forEach((a) => URL.revokeObjectURL(a.url));
      setAttachments([]);
      setSubmitted((n) => n + 1);
      const where = active.map((platform) => PLATFORM_LABEL[platform]).join(" and ");
      await onScheduled(when === "now" ? `Queued for ${where}. Publishing now.` : `Scheduled for ${formatWhen(scheduledAt)} on ${where}.`);
    } catch (error) {
      onError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
      <section
        className={cn(
          "relative overflow-hidden rounded-card border bg-paper shadow-soft transition-colors duration-300",
          dragging ? "border-evergreen-600 bg-evergreen-50/40" : "border-line",
        )}
        aria-label="Compose"
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes("Files")) {
            event.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          addFiles(event.dataTransfer.files);
        }}
      >
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3.5">
          <span className="mr-1 text-xs font-medium tracking-wide text-faint uppercase">Publish to</span>
          {PLATFORMS.map((platform) => {
            const connection = byPlatform.get(platform);
            const on = active.includes(platform);
            const usable = connection && !connection.expired;
            return (
              <button
                key={platform}
                type="button"
                disabled={!usable}
                aria-pressed={on}
                title={usable ? undefined : `Connect ${PLATFORM_LABEL[platform]} first`}
                onClick={() => setSelected((c) => (c.includes(platform) ? c.filter((p) => p !== platform) : [...c, platform]))}
                className={cn(
                  "flex items-center gap-2 rounded-full border py-1 pr-3.5 pl-1 text-sm font-medium transition-all duration-300 ease-out-soft active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45",
                  on ? "border-evergreen-600 bg-evergreen-50 text-evergreen" : "border-line bg-white text-quiet hover:border-line-strong",
                )}
              >
                <PlatformMark platform={platform} className="size-7" />
                {PLATFORM_LABEL[platform]}
                <span className="grid size-4 place-items-center">
                  <AnimatePresence initial={false}>
                    {on && (
                      <motion.span
                        initial={{ scale: 0, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        exit={{ scale: 0, opacity: 0 }}
                        transition={{ type: "spring", stiffness: 500, damping: 28 }}
                      >
                        <Check className="size-4" />
                      </motion.span>
                    )}
                  </AnimatePresence>
                </span>
              </button>
            );
          })}
        </div>

        <textarea
          value={content}
          onChange={(event) => setContent(event.target.value)}
          onPaste={(event) => {
            if (event.clipboardData.files.length) {
              event.preventDefault();
              addFiles(event.clipboardData.files);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && length && !over && !busy && active.length) {
              void schedule();
            }
          }}
          placeholder="What do you want to share?"
          aria-label="Post content"
          rows={7}
          className="block w-full resize-y bg-transparent p-5 text-[15px] leading-relaxed outline-none placeholder:text-faint"
        />

        <div className="px-5 pb-4">
          <div className="flex flex-wrap items-center gap-3">
            <AnimatePresence initial={false} mode="popLayout">
              {attachments.map((attachment, index) => (
                <motion.div
                  key={attachment.id}
                  layout
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  transition={{ duration: 0.35, ease: EASE }}
                  className="group relative"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={attachment.url} alt={`Attached image ${index + 1}`} className="size-20 rounded-2xl border border-line object-cover shadow-soft" />
                  <button
                    type="button"
                    onClick={() => removeAttachment(attachment.id)}
                    aria-label={`Remove image ${index + 1}`}
                    className="absolute -top-2 -right-2 grid size-6 place-items-center rounded-full bg-ink text-white opacity-90 shadow-soft transition hover:scale-110 hover:opacity-100"
                  >
                    <X className="size-3.5" />
                  </button>
                </motion.div>
              ))}
            </AnimatePresence>
            {attachments.length < MAX_IMAGES && (
              <motion.button
                layout
                type="button"
                onClick={() => fileInput.current?.click()}
                className="flex h-20 min-w-20 flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-line-strong px-3 text-xs font-medium text-quiet transition hover:border-evergreen-600 hover:bg-evergreen-50 hover:text-evergreen"
              >
                <ImagePlus className="size-5" />
                {attachments.length ? "Add more" : "Add images"}
              </motion.button>
            )}
            {!attachments.length && (
              <p className="text-xs text-faint">
                Or drop or paste pictures here. JPG, PNG or GIF, up to {MAX_IMAGES} images, {MAX_IMAGE_MB} MB each.
              </p>
            )}
          </div>
          <input
            ref={fileInput}
            type="file"
            accept={IMAGE_TYPES.join(",")}
            multiple
            hidden
            aria-label="Add images"
            onChange={(event) => {
              if (event.target.files) addFiles(event.target.files);
              event.target.value = ""; // allow choosing the same file again
            }}
          />
        </div>

        <div className="space-y-4 border-t border-line p-5">
          <fieldset>
            <legend className="mb-2 text-xs font-medium tracking-wide text-faint uppercase">
              When {zone && <span className="font-normal tracking-normal normal-case">· {zone}</span>}
            </legend>
            <div className="flex flex-wrap items-center gap-3">
              <Segmented
                id="when"
                label="When to publish"
                value={when}
                options={[...WHEN]}
                onChange={(next) => {
                  setWhen(next);
                  if (next === "custom" && !custom) setCustom(toLocalInput(new Date(Date.now() + 15 * 60_000)));
                }}
              />
              <AnimatePresence initial={false}>
                {when === "custom" && (
                  <motion.input
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -8 }}
                    transition={{ duration: 0.3, ease: EASE }}
                    type="datetime-local"
                    value={custom}
                    min={toLocalInput(new Date())}
                    onChange={(event) => setCustom(event.target.value)}
                    aria-label="Publish date and time"
                    className="rounded-full border border-line bg-white px-4 py-1.5 text-sm outline-none focus:border-evergreen-600"
                  />
                )}
              </AnimatePresence>
            </div>
          </fieldset>

          <AnimatePresence initial={false}>
            {hasDemo && (
              <motion.div
                role="group"
                aria-label="Demo behaviour"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.4, ease: EASE }}
                className="overflow-hidden"
              >
                <div className="rounded-2xl bg-lilac/60 p-4">
                  <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-plum">
                    <FlaskConical className="size-3.5" /> How should the demo behave?
                  </p>
                  <Segmented id="scenario" label="Demo behaviour" value={scenario} options={SCENARIOS} onChange={setScenario} />
                  <p className="mt-2.5 text-xs text-plum/80">{SCENARIOS.find((s) => s.value === scenario)?.hint}</p>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="flex items-center justify-between gap-3 pt-1">
            <CharacterRing length={length} />
            <Button
              variant="primary"
              size="lg"
              onClick={schedule}
              busy={busy}
              disabled={!length || over || !time || !active.length}
              icon={<Send className="size-4" />}
            >
              {when === "now" ? "Publish now" : "Schedule post"}
            </Button>
          </div>
        </div>
      </section>

      <aside className="rounded-card border border-line bg-paper p-5 shadow-soft" aria-label="Preview">
        <div className="mb-4 flex items-center justify-between">
          <p className="text-xs font-medium tracking-wide text-faint uppercase">Preview</p>
          {active.length > 1 && (
            <Segmented
              id="preview"
              label="Preview platform"
              value={showing!}
              options={active.map((platform) => ({ value: platform, label: PLATFORM_LABEL[platform] }))}
              onChange={setPreviewing}
            />
          )}
        </div>
        {showing && byPlatform.get(showing) ? (
          <Preview platform={showing} connection={byPlatform.get(showing)!} content={content} images={attachments.map((a) => a.url)} time={when === "custom" ? time : null} />
        ) : (
          <p className="py-10 text-center text-sm text-faint">Choose a platform to see a preview.</p>
        )}
      </aside>
    </div>
  );
}

/** A ring that fills as the post approaches the limit. */
function CharacterRing({ length }: { length: number }) {
  const ratio = Math.min(1, length / LIMIT);
  const radius = 9;
  const circumference = 2 * Math.PI * radius;
  const over = length > LIMIT;
  return (
    <span className={cn("flex items-center gap-2.5 font-mono text-xs tabular-nums", over ? "text-rose-ink" : "text-faint")}>
      <svg viewBox="0 0 24 24" className="size-6 -rotate-90" aria-hidden>
        <circle cx="12" cy="12" r={radius} fill="none" strokeWidth="2.5" className="stroke-line" />
        <motion.circle
          cx="12"
          cy="12"
          r={radius}
          fill="none"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          animate={{ strokeDashoffset: circumference * (1 - ratio) }}
          transition={{ duration: 0.4, ease: EASE }}
          className={ratio > 0.9 ? "stroke-rose-ink" : "stroke-evergreen-600"}
        />
      </svg>
      {length.toLocaleString()} / {LIMIT.toLocaleString()}
    </span>
  );
}

function Preview({
  platform,
  connection,
  content,
  images,
  time,
}: {
  platform: Platform;
  connection: ConnectionView;
  content: string;
  images: string[];
  time: Date | null;
}) {
  const linkedin = platform === "linkedin";
  return (
    <motion.div
      key={platform}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: EASE }}
    >
      <div className="flex items-center gap-3">
        <Avatar name={connection.name} url={connection.avatarUrl} size={44} />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{connection.name}</p>
          <p className="flex items-center gap-1 text-xs text-faint">
            {time ? formatWhen(time) : linkedin ? "Now" : "Just now"} · <Globe2 className="size-3" /> {linkedin ? "Anyone" : "Public"}
          </p>
        </div>
      </div>
      <p className="mt-4 max-h-80 min-h-24 overflow-y-auto text-sm leading-relaxed break-words whitespace-pre-wrap">
        {content ? (
          content.split(/(#[\p{L}\p{N}_]+)/u).map((part, index) =>
            index % 2 ? (
              <span key={index} className={cn("font-medium", linkedin ? "text-linkedin" : "text-facebook")}>
                {part}
              </span>
            ) : (
              part
            ),
          )
        ) : (
          <span className="text-faint">Your post will appear here.</span>
        )}
      </p>
      <Gallery urls={images} />
      <div className="mt-4 flex justify-around border-t border-line pt-3 text-xs text-faint" aria-hidden>
        {[
          [ThumbsUp, "Like"],
          [MessageSquare, "Comment"],
          [Repeat2, linkedin ? "Repost" : "Share"],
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
    </motion.div>
  );
}
