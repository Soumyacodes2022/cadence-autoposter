import { existsSync } from "node:fs";
import { join } from "node:path";
import { Studio } from "@/components/studio";

// Read per request so a logo dropped into public/brand shows up without a rebuild.
export const dynamic = "force-dynamic";

const LOGO_FILES = ["logo.svg", "logo.png", "logo.webp", "logo.jpg"];

export default function Page() {
  const file = LOGO_FILES.find((name) => existsSync(join(process.cwd(), "public", "brand", name)));
  return <Studio brandLogo={file ? `/brand/${file}` : null} />;
}
