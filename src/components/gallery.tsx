import { cn } from "@/lib/cn";

/** A neat grid for one to four pictures. "strip" is the small version used on post cards. */
export function Gallery({ urls, variant = "preview" }: { urls: string[]; variant?: "preview" | "strip" }) {
  if (!urls.length) return null;

  if (variant === "strip") {
    return (
      <div className="mt-3 flex gap-2">
        {urls.map((url, index) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={url + index} src={url} alt={`Attached image ${index + 1}`} className="size-16 rounded-xl border border-line object-cover" />
        ))}
      </div>
    );
  }

  return (
    <div className={cn("mt-3 grid gap-1 overflow-hidden rounded-xl", urls.length === 1 ? "grid-cols-1" : "grid-cols-2")}>
      {urls.map((url, index) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={url + index}
          src={url}
          alt={`Attached image ${index + 1}`}
          className={cn(
            "w-full object-cover",
            urls.length === 1 ? "max-h-72" : "aspect-square",
            // With three pictures the first one gets a wide slot so the grid has no gap.
            urls.length === 3 && index === 0 && "col-span-2 aspect-[2/1]",
          )}
        />
      ))}
    </div>
  );
}
