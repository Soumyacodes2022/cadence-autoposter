/** Minimal structured logger. One JSON object per line, secrets redacted. */

type Level = "info" | "warn" | "error";

const SENSITIVE = /token|secret|authorization|password|cookie|^code$/i;

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 4 || value === null || typeof value !== "object") return value;
  if (value instanceof Error) return { name: value.name, message: value.message };
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, SENSITIVE.test(key) ? "[redacted]" : redact(item, depth + 1)]),
  );
}

function write(level: Level, event: string, data: Record<string, unknown> = {}) {
  if (process.env.LOG_SILENT === "true") return;
  const line = JSON.stringify({ time: new Date().toISOString(), level, event, ...(redact(data) as object) });
  if (level === "error") console.error(line);
  else console.log(line);
}

export const log = {
  info: (event: string, data?: Record<string, unknown>) => write("info", event, data),
  warn: (event: string, data?: Record<string, unknown>) => write("warn", event, data),
  error: (event: string, data?: Record<string, unknown>) => write("error", event, data),
};
