import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import type { Metadata } from "next";
import localFont from "next/font/local";
import { MotionProvider } from "@/components/motion";
import "./globals.css";

const instrument = localFont({
  src: [
    { path: "../../public/assets/fonts/InstrumentSerif-Regular.woff2", weight: "400", style: "normal" },
    { path: "../../public/assets/fonts/InstrumentSerif-Italic.woff2", weight: "400", style: "italic" },
  ],
  variable: "--font-instrument",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Cadence · Scheduled publishing",
  description: "Write once. Publish to LinkedIn and Facebook on time, exactly once.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable} ${instrument.variable}`}>
      <body>
        <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden" aria-hidden>
          <span className="animate-drift absolute -top-40 -left-32 size-[34rem] rounded-full bg-lilac blur-3xl" />
          <span className="animate-drift-slow absolute top-1/3 -right-40 size-[30rem] rounded-full bg-sage blur-3xl" />
          <span className="animate-drift absolute -bottom-52 left-1/3 size-[28rem] rounded-full bg-ice blur-3xl" />
        </div>
        <MotionProvider>{children}</MotionProvider>
      </body>
    </html>
  );
}
