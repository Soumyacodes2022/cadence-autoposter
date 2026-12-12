"use client";

import { ArrowRight, Check, Copy, ExternalLink, FlaskConical, ShieldCheck, Unplug, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { PLATFORM_LABEL, PLATFORMS, type Platform } from "@/lib/platforms/types";
import type { AppState, ConnectionView } from "@/lib/view";
import { PlatformMark } from "./brand";
import { api, formatCountdown } from "./client";
import { EASE, StaggerItem } from "./motion";
import { Avatar, Button, ConfirmButton } from "./ui";

const META: Record<Platform, { blurb: string; idLabel: string; secretLabel: string; portal: string; note?: string }> = {
  linkedin: {
    blurb: "Post to your own profile",
    idLabel: "Client ID",
    secretLabel: "Client Secret",
    portal: "https://www.linkedin.com/developers/apps",
  },
  facebook: {
    blurb: "Post to a Page you manage",
    idLabel: "App ID",
    secretLabel: "App Secret",
    portal: "https://developers.facebook.com/apps",
    note: "Facebook only allows posting to Pages, not personal timelines.",
  },
};

type Shared = {
  state: AppState;
  refresh: () => Promise<void>;
  notify: (message: string) => void;
  fail: (message: string) => void;
};

export function Connectors({ compact, ...shared }: Shared & { compact: boolean }) {
  return (
    <div className={cn("grid gap-4 md:grid-cols-2", compact && "gap-3")}>
      {PLATFORMS.map((platform) => (
        <StaggerItem key={platform}>
          <ConnectorCard
            platform={platform}
            compact={compact}
            connection={shared.state.connections.find((connection) => connection.platform === platform) ?? null}
            {...shared}
          />
        </StaggerItem>
      ))}
    </div>
  );
}

function ConnectorCard({
  platform,
  connection,
  compact,
  state,
  refresh,
  notify,
  fail,
}: Shared & { platform: Platform; connection: ConnectionView | null; compact: boolean }) {
  const meta = META[platform];
  const label = PLATFORM_LABEL[platform];
  const settings = state.settings.platforms[platform];
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState<"connect" | "demo" | null>(null);
  const [copied, setCopied] = useState(false);

  const needsCredentials = !settings.hasServerApp;
  const ready = !needsCredentials || (clientId.trim() !== "" && clientSecret.trim() !== "");

  async function connect(event: React.FormEvent) {
    event.preventDefault();
    setBusy("connect");
    try {
      const { url } = await api<{ url: string }>(
        `/api/oauth/${platform}/start`,
        "POST",
        needsCredentials ? { clientId, clientSecret } : {},
      );
      window.location.assign(url);
    } catch (error) {
      fail((error as Error).message);
      setBusy(null);
    }
  }

  async function startDemo() {
    setBusy("demo");
    try {
      await api("/api/connection", "POST", { platform });
      await refresh();
      notify(`${label} demo account ready.`);
    } catch (error) {
      fail((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function disconnect() {
    try {
      await api(`/api/connection?platform=${platform}`, "DELETE");
      await refresh();
    } catch (error) {
      fail((error as Error).message);
    }
  }

  const field =
    "w-full rounded-xl border border-line bg-white px-3.5 py-2.5 font-mono text-[13px] outline-none transition placeholder:text-faint focus:border-evergreen-600 focus:ring-4 focus:ring-evergreen/10";

  return (
    <motion.div
      layout
      transition={{ duration: 0.5, ease: EASE }}
      className={cn(
        "h-full overflow-hidden rounded-card border border-line bg-paper shadow-soft transition-shadow duration-300 hover:shadow-lift",
        compact ? "p-4" : "p-6",
      )}
    >
      <div className="flex items-start gap-3.5">
        <PlatformMark platform={platform} className={compact ? "size-9" : "size-11"} />
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-ink">{label}</p>
          {!(compact && connection) && <p className="text-sm text-quiet">{meta.blurb}</p>}
        </div>
        <StatusDot connection={connection} />
      </div>

      <AnimatePresence mode="wait" initial={false}>
        {connection ? (
          <motion.div
            key="connected"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.3, ease: EASE }}
            className="mt-4 flex items-center gap-3 rounded-2xl bg-ivory p-3"
          >
            <Avatar name={connection.name} url={connection.avatarUrl} size={36} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-ink">{connection.name}</p>
              <p className={cn("text-xs", connection.expired ? "text-rose-ink" : "text-quiet")}>
                {describeAccess(connection)}
              </p>
            </div>
            <ConfirmButton label={<Unplug className="size-4" aria-label={`Disconnect ${label}`} />} confirmLabel="Disconnect?" onConfirm={disconnect} />
          </motion.div>
        ) : (
          <motion.form
            key="disconnected"
            onSubmit={connect}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.3, ease: EASE }}
            className="mt-4"
          >
            {needsCredentials && (
              <div className="space-y-2.5">
                <input
                  className={field}
                  placeholder={meta.idLabel}
                  aria-label={`${label} ${meta.idLabel}`}
                  autoComplete="off"
                  value={clientId}
                  onChange={(event) => setClientId(event.target.value)}
                />
                <input
                  className={field}
                  type="password"
                  placeholder={meta.secretLabel}
                  aria-label={`${label} ${meta.secretLabel}`}
                  autoComplete="off"
                  value={clientSecret}
                  onChange={(event) => setClientSecret(event.target.value)}
                />
                <div className="rounded-xl bg-ivory p-3 text-xs text-quiet">
                  <p>
                    Create a free app, then add this redirect URL.{" "}
                    <a
                      href={meta.portal}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-evergreen underline-offset-2 hover:underline"
                    >
                      Open developer portal <ExternalLink className="size-3" />
                    </a>
                  </p>
                  <button
                    type="button"
                    className="mt-1.5 flex w-full items-center justify-between gap-2 text-left font-mono text-[11px] text-ink"
                    onClick={() => {
                      void navigator.clipboard.writeText(settings.redirectUri);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1800);
                    }}
                  >
                    <span className="break-all">{settings.redirectUri}</span>
                    {copied ? <Check className="size-3.5 shrink-0 text-sage-ink" /> : <Copy className="size-3.5 shrink-0 text-faint" />}
                  </button>
                </div>
              </div>
            )}
            {meta.note && <p className="mt-3 text-xs text-faint">{meta.note}</p>}

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button
                type="submit"
                variant="primary"
                busy={busy === "connect"}
                disabled={!ready}
                icon={<ShieldCheck className="size-4" />}
              >
                Connect {label}
              </Button>
              {state.settings.demoEnabled && (
                <Button variant="ghost" onClick={startDemo} busy={busy === "demo"} icon={<FlaskConical className="size-4" />}>
                  Try demo
                </Button>
              )}
            </div>
          </motion.form>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function describeAccess(connection: ConnectionView) {
  if (connection.mode === "demo") return "Demo account · nothing is posted";
  if (connection.expired) return "Access expired. Disconnect and connect again.";
  if (!connection.expiresAt) return "Connected · does not expire";
  return `Connected · renew in ${formatCountdown(new Date(connection.expiresAt).getTime() - Date.now())}`;
}

function StatusDot({ connection }: { connection: ConnectionView | null }) {
  const tone = !connection
    ? { text: "Not connected", dot: "bg-line-strong", pill: "bg-slate text-quiet" }
    : connection.expired
      ? { text: "Expired", dot: "bg-rose-ink", pill: "bg-rose text-rose-ink" }
      : connection.mode === "demo"
        ? { text: "Demo", dot: "bg-plum", pill: "bg-lilac text-plum" }
        : { text: "Connected", dot: "bg-sage-ink", pill: "bg-sage text-sage-ink" };
  return (
    <motion.span
      key={tone.text}
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.3, ease: EASE }}
      className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium", tone.pill)}
    >
      <span className={cn("size-1.5 rounded-full", tone.dot, connection && !connection.expired && "animate-pulse-soft")} />
      {tone.text}
    </motion.span>
  );
}

/** Shown when a Facebook login grants access to more than one Page. */
export function PageChooser({
  pages,
  refresh,
  notify,
  fail,
  onClose,
}: {
  pages: NonNullable<AppState["pageChoice"]>;
  refresh: () => Promise<void>;
  notify: (message: string) => void;
  fail: (message: string) => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);

  async function choose(pageId: string) {
    setBusy(pageId);
    try {
      await api("/api/oauth/facebook/select", "POST", { pageId });
      await refresh();
      notify("Facebook Page connected.");
    } catch (error) {
      fail((error as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <motion.div
      className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4 backdrop-blur-sm"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      role="dialog"
      aria-modal="true"
      aria-label="Choose a Facebook Page"
    >
      <motion.div
        initial={{ opacity: 0, y: 24, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 12, scale: 0.98 }}
        transition={{ duration: 0.4, ease: EASE }}
        className="w-full max-w-md rounded-xl2 border border-line bg-paper p-6 shadow-pop"
      >
        <div className="flex items-start gap-3">
          <PlatformMark platform="facebook" />
          <div className="flex-1">
            <h2 className="font-display text-2xl">Which Page?</h2>
            <p className="text-sm text-quiet">Posts will be published to the Page you pick.</p>
          </div>
          <button
            type="button"
            aria-label="Close"
            className="rounded-full p-1.5 text-faint hover:bg-slate hover:text-ink"
            onClick={onClose}
          >
            <X className="size-4" />
          </button>
        </div>
        <ul className="mt-5 space-y-2">
          {pages.map((page, index) => (
            <motion.li
              key={page.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, delay: 0.08 * index, ease: EASE }}
            >
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => choose(page.id)}
                className="flex w-full items-center gap-3 rounded-2xl border border-line bg-white p-3 text-left transition hover:-translate-y-0.5 hover:border-evergreen-600 hover:shadow-soft disabled:opacity-60"
              >
                <Avatar name={page.name} url={page.picture} size={36} />
                <span className="flex-1 font-medium">{page.name}</span>
                {busy === page.id ? <span className="text-xs text-quiet">Connecting…</span> : <ArrowRight className="size-4 text-faint" />}
              </button>
            </motion.li>
          ))}
        </ul>
      </motion.div>
    </motion.div>
  );
}
