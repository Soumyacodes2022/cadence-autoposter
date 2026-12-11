import { spawn, spawnSync, type ChildProcess } from "node:child_process";

/** Runs the web server and the worker together; if one stops, both stop. */
export function runWebAndWorker(webCommand: "dev" | "start", onExit: () => Promise<void> | void) {
  const port = process.env.PORT || "3000";
  const children = [
    spawn(process.execPath, ["node_modules/next/dist/bin/next", webCommand, "-p", port], { stdio: "inherit" }),
    spawn(process.execPath, ["--import", "tsx", "src/worker/main.ts"], { stdio: "inherit" }),
  ];

  const running = (child: ChildProcess) => child.exitCode === null && child.signalCode === null;

  let closing = false;
  const shutdown = async (code: number) => {
    if (closing) return;
    closing = true;
    const exited = children.filter(running).map((child) => new Promise((resolve) => child.once("exit", resolve)));
    children.filter(running).forEach(stop);
    await Promise.all(exited);
    await onExit();
    // Let the event loop drain so the database's own exit hooks can finish.
    process.exitCode = code;
  };

  for (const child of children) child.once("exit", (code) => void shutdown(code ?? 0));
  process.once("SIGINT", () => void shutdown(0));
  process.once("SIGTERM", () => void shutdown(0));
}

function stop(child: ChildProcess) {
  // Windows does not pass a kill on to grandchildren, which would leave the
  // Next.js server holding the port.
  if (process.platform === "win32" && child.pid) spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"]);
  else child.kill("SIGTERM");
}
