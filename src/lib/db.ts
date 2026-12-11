import { readFile } from "node:fs/promises";
import { join } from "node:path";
import pg from "pg";
import { config } from "./config";
import { log } from "./log";

// Next.js reloads modules in dev; keep a single pool on globalThis.
const globalForDb = globalThis as unknown as { cadencePool?: pg.Pool };

export function db(): pg.Pool {
  if (!globalForDb.cadencePool) {
    const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
    pool.on("error", (error) => log.error("db.pool_error", { error }));
    globalForDb.cadencePool = pool;
  }
  return globalForDb.cadencePool;
}

export async function closeDb() {
  await globalForDb.cadencePool?.end();
  globalForDb.cadencePool = undefined;
}

export async function transaction<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function migrate() {
  const schema = await readFile(join(process.cwd(), "db", "schema.sql"), "utf8");
  await transaction(async (client) => {
    // Web and worker may boot at the same moment.
    await client.query("SELECT pg_advisory_xact_lock(727274)");
    await client.query(schema);
  });
}
