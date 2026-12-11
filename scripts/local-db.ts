import { existsSync } from "node:fs";
import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";

/** A real PostgreSQL server downloaded through npm: no Docker or install needed. */
export async function startLocalPostgres(options: { dir: string; port: number; persistent: boolean }) {
  const url = `postgres://cadence:cadence@localhost:${options.port}/cadence`;

  // Reuse a server left running by an earlier session.
  if (await canConnect(url)) return { url, stop: async () => {} };

  const server = new EmbeddedPostgres({
    databaseDir: options.dir,
    port: options.port,
    user: "cadence",
    password: "cadence",
    persistent: options.persistent,
    // Without this, Windows may create a non-UTF8 cluster that rejects emoji.
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    // io_method=sync: PostgreSQL 18's I/O workers can outlive a stop on Windows
    // and keep the port, which breaks the next run.
    postgresFlags: ["-c", "listen_addresses=localhost", "-c", "io_method=sync"],
    onLog: () => {},
    onError: () => {},
  });

  if (!existsSync(join(options.dir, "PG_VERSION"))) await server.initialise();
  await server.start().catch(() => {
    throw new Error(`Could not start local PostgreSQL on port ${options.port}. Is the port in use?`);
  });
  await server.createDatabase("cadence").catch((error: { code?: string }) => {
    if (error.code !== "42P04") throw error; // already exists
  });

  return { url, stop: () => server.stop().catch(() => {}) };
}

async function canConnect(url: string) {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 1000 });
  try {
    await client.connect();
    await client.end();
    return true;
  } catch {
    return false;
  }
}
