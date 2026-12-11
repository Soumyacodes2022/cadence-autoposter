"use client";

import { LoaderCircle } from "lucide-react";
import { useEffect, useState, type ButtonHTMLAttributes } from "react";

const VARIANTS = {
  primary:
    "bg-gradient-to-b from-indigo-300 to-indigo-500 text-ink shadow-[0_8px_30px_-8px_rgb(99_102_241/0.7)] hover:brightness-110 disabled:bg-none disabled:bg-white/8 disabled:text-zinc-400 disabled:shadow-none",
  secondary: "border border-white/10 bg-white/5 text-zinc-100 hover:bg-white/10 disabled:opacity-45",
  ghost: "text-zinc-400 hover:bg-white/5 hover:text-zinc-100 disabled:opacity-45",
  danger: "border border-rose-400/30 bg-rose-400/10 text-rose-200 hover:bg-rose-400/20 disabled:opacity-45",
};

export function Button({
  variant = "secondary",
  busy = false,
  className = "",
  children,
  disabled,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof VARIANTS; busy?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      disabled={disabled || busy}
      className={`inline-flex items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-sm font-medium transition ${VARIANTS[variant]} ${className}`}
    >
      {busy && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

/** Asks twice before destructive actions, without a blocking browser dialog. */
export function ConfirmButton({
  label,
  confirmLabel,
  onConfirm,
}: {
  label: React.ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(timer);
  }, [armed]);

  return (
    <Button
      variant={armed ? "danger" : "ghost"}
      className="!py-1.5 text-xs"
      onClick={() => {
        if (armed) onConfirm();
        setArmed(!armed);
      }}
    >
      {armed ? confirmLabel : label}
    </Button>
  );
}

export function Avatar({ name, url, size = 40 }: { name: string; url: string | null; size?: number }) {
  const style = { width: size, height: size };
  // LinkedIn serves avatars from its own CDN; a plain img avoids proxying them.
  // eslint-disable-next-line @next/next/no-img-element
  if (url) return <img src={url} alt="" style={style} className="rounded-full object-cover" />;
  return (
    <span
      style={{ ...style, fontSize: size * 0.4 }}
      className="grid shrink-0 place-items-center rounded-full bg-gradient-to-br from-indigo-300 to-teal-300 font-semibold text-ink"
      aria-hidden
    >
      {name.charAt(0).toUpperCase()}
    </span>
  );
}
