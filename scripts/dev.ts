import { randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { closeDb, migrate } from "@/lib/db";
import { loadEnvFiles } from "@/lib/env-file";
import { startLocalPostgres } from "./local-db";
import { runWebAndWorker } from "./processes";

loadEnvFiles();

// First run: create the secrets and keep them, so stored tokens stay readable.
for (const [name, encoding] of [
  ["TOKEN_ENCRYPTION_KEY", "base64"],
  ["SESSION_SECRET", "hex"],
] as const) {
  if (process.env[name]) continue;
  process.env[name] = randomBytes(32).toString(encoding);
  appendFileSync(".env.local", `${name}=${process.env[name]}\n`);
  console.log(`Generated ${name} in .env.local`);
}

let stopDatabase: () => Promise<void> = async () => {};
if (!process.env.DATABASE_URL) {
  console.log("Starting local PostgreSQL (first run downloads nothing extra, initialisation takes a few seconds)…");
  const local = await startLocalPostgres({ dir: resolve(".data/postgres"), port: 54329, persistent: true });
  process.env.DATABASE_URL = local.url;
  stopDatabase = local.stop;
}

await migrate();
await closeDb();
console.log(`\n  Cadence is starting on ${process.env.APP_URL || "http://localhost:3000"}\n`);
runWebAndWorker("dev", stopDatabase);
