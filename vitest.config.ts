import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    globalSetup: ["tests/global-setup.ts"],
    // The database tests share one server.
    fileParallelism: false,
    env: {
      TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
      SESSION_SECRET: "test-session-secret",
      LOG_SILENT: "true",
    },
  },
});
