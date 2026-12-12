import { cn } from "@/lib/cn";
import type { Platform } from "@/lib/platforms/types";

/** The Cadence product mark: three bars on a rhythm. */
export function CadenceMark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "grid size-9 shrink-0 place-items-center rounded-xl bg-evergreen text-white shadow-[0_8px_18px_-10px_rgb(34_85_62/0.9)]",
        className,
      )}
    >
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
        <path d="M6 14v-4M12 18V6M18 14v-4" />
      </svg>
    </span>
  );
}

/** Platform marks drawn as simple glyphs in each platform's own colour. */
export function PlatformMark({ platform, className }: { platform: Platform; className?: string }) {
  const linkedin = platform === "linkedin";
  return (
    <span
      className={cn(
        "grid size-10 shrink-0 place-items-center rounded-xl text-white",
        linkedin ? "bg-linkedin" : "bg-facebook",
        className,
      )}
      aria-hidden
    >
      <svg viewBox="0 0 24 24" className="size-[55%]" fill="currentColor">
        {linkedin ? (
          <path d="M6.94 8.5H3.56V19h3.38V8.5ZM5.25 3a1.96 1.96 0 1 0 0 3.92A1.96 1.96 0 0 0 5.25 3ZM20.44 19h-3.37v-5.1c0-1.22-.02-2.78-1.7-2.78-1.7 0-1.96 1.32-1.96 2.69V19h-3.37V8.5h3.23v1.43h.05c.45-.85 1.55-1.75 3.19-1.75 3.41 0 4.04 2.25 4.04 5.17V19Z" />
        ) : (
          <path d="M13.5 22v-8.2h2.8l.42-3.2H13.5V8.56c0-.93.26-1.56 1.6-1.56h1.7V4.14A22.6 22.6 0 0 0 14.32 4C11.85 4 10.2 5.5 10.2 8.2v2.4H7.4v3.2h2.8V22h3.3Z" />
        )}
      </svg>
    </span>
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
