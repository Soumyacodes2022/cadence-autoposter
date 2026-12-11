import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startLocalPostgres } from "../scripts/local-db";

/** A throwaway PostgreSQL server, so tests exercise real locking behaviour. */
export default async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "cadence-test-"));
  const server = await startLocalPostgres({ dir: join(dir, "db"), port: 54330, persistent: false });
  process.env.DATABASE_URL = server.url;

  return async () => {
    await server.stop();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  };
}
