import { closeDb, migrate } from "@/lib/db";
import { loadEnvFiles } from "@/lib/env-file";
import { runWebAndWorker } from "./processes";

// Production: one command runs both processes against DATABASE_URL.
loadEnvFiles();
await migrate();
await closeDb();
runWebAndWorker("start", () => {});
