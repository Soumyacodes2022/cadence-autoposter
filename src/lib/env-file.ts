/**
 * Loads .env.local then .env for processes that run outside Next.js (worker,
 * scripts). Variables already in the environment always win.
 */
export function loadEnvFiles() {
  for (const file of [".env.local", ".env"]) {
    try {
      process.loadEnvFile(file);
    } catch {
      // The file is optional.
    }
  }
}
