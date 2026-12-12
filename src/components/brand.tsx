import { cn } from "@/lib/cn";
import type { Platform } from "@/lib/platforms/types";

/** The Cadence app icon, cut from the brand lockup. */
export function CadenceMark({ className }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/brand/cadence-mark.png"
      alt="Cadence"
      width={40}
      height={40}
      className={cn("size-10 shrink-0 rounded-xl shadow-[0_8px_18px_-10px_rgb(5_10_46/0.9)]", className)}
    />
  );
}

/** LinkedIn's and Facebook's own logos, unmodified apart from LinkedIn's current blue. */
export function PlatformMark({ platform, className }: { platform: Platform; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/assets/brand/${platform}.svg`}
      alt=""
      aria-hidden
      className={cn("size-10 shrink-0 select-none", className)}
      draggable={false}
    />
  );
}

/** Optional partner logo: shows only when a file exists in public/brand. */
export function BrandLogo({ src }: { src: string | null }) {
  if (!src) return null;
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="Liberating Solutions" className="h-8 w-auto max-w-40 object-contain" />
      <span className="h-6 w-px bg-line-strong" aria-hidden />
    </>
  );
}
