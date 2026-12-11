import { closeDb, migrate } from "@/lib/db";
import { loadEnvFiles } from "@/lib/env-file";

loadEnvFiles();
await migrate();
await closeDb();
console.log("Database schema is up to date.");
