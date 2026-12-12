import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { loadEnvFiles } from "@/lib/env-file";
import { closeDb, migrate } from "@/lib/db";
import { refreshDueEngagement } from "@/lib/engagement";
import { publishToDemo } from "@/lib/platforms/demo";
import { publishToFacebook } from "@/lib/platforms/facebook";
import { publishToLinkedIn } from "@/lib/platforms/linkedin";
import { log } from "@/lib/log";
import { heartbeat, runDuePosts } from "./engine";

const POLL_MS = 1000;
const HEARTBEAT_MS = 5000;
const ENGAGEMENT_EVERY_MS = 60_000;

async function main() {
  loadEnvFiles();
  await migrate();

  const workerId = `${hostname()}-${randomUUID().slice(0, 8)}`;
  const publishers = { linkedin: publishToLinkedIn, facebook: publishToFacebook, demo: publishToDemo };
  let stopping = false;
  let wake = () => {};

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      log.info("worker.stopping", { signal });
      stopping = true;
      wake();
    });
  }

  // Heartbeat on its own timer so a slow publish does not look like an outage.
  const beat = () => heartbeat(workerId).catch((error) => log.error("worker.heartbeat_failed", { error }));
  await beat();
  const timer = setInterval(beat, HEARTBEAT_MS);
  log.info("worker.started", { workerId });

  let lastEngagement = 0;
  while (!stopping) {
    await runDuePosts(publishers, () => stopping).catch((error) => log.error("worker.tick_failed", { error }));
    if (!stopping && Date.now() - lastEngagement >= ENGAGEMENT_EVERY_MS) {
      lastEngagement = Date.now();
      await refreshDueEngagement().catch((error) => log.error("worker.engagement_failed", { error }));
    }
    if (stopping) break;
    await new Promise<void>((resolve) => {
      const sleep = setTimeout(resolve, POLL_MS);
      wake = () => {
        clearTimeout(sleep);
        resolve();
      };
    });
  }

  clearInterval(timer);
  await closeDb();
  log.info("worker.stopped", { workerId });
}

main().catch((error) => {
  log.error("worker.fatal", { error });
  process.exit(1);
});
