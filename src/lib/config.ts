import type { Platform } from "./platforms/types";

/** Environment configuration, read lazily so builds work without secrets. */

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing environment variable ${name}. See .env.example.`);
  }
  return value;
}

function positive(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const APP_VARS = {
  linkedin: { id: "LINKEDIN_CLIENT_ID", secret: "LINKEDIN_CLIENT_SECRET" },
  facebook: { id: "FACEBOOK_APP_ID", secret: "FACEBOOK_APP_SECRET" },
} as const;

export const config = {
  get databaseUrl() {
    return required("DATABASE_URL");
  },
  get sessionSecret() {
    return required("SESSION_SECRET");
  },
  get tokenKey(): Buffer {
    const key = Buffer.from(required("TOKEN_ENCRYPTION_KEY"), "base64");
    if (key.length !== 32) {
      throw new Error("TOKEN_ENCRYPTION_KEY must be 32 bytes, base64 encoded.");
    }
    return key;
  },
  get appUrl() {
    return (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
  },
  redirectUri(platform: Platform) {
    return `${this.appUrl}/api/oauth/${platform}/callback`;
  },
  /** The developer-app credentials configured on the server, if any. */
  platformApp(platform: Platform): { clientId: string; clientSecret: string } | null {
    const clientId = process.env[APP_VARS[platform].id];
    const clientSecret = process.env[APP_VARS[platform].secret];
    return clientId && clientSecret ? { clientId, clientSecret } : null;
  },
  get linkedinApiVersion() {
    return process.env.LINKEDIN_API_VERSION || "202611";
  },
  get facebookApiVersion() {
    return process.env.FACEBOOK_API_VERSION || "v27.0";
  },
  /** Ask Facebook for permission to read reactions and comments (the app must have been given it first). */
  get facebookReadEngagement() {
    return process.env.FACEBOOK_READ_ENGAGEMENT === "true";
  },
  get simulatorEnabled() {
    return process.env.ENABLE_SIMULATOR !== "false";
  },
  get retry() {
    return {
      maxAttempts: positive("MAX_ATTEMPTS", 5),
      baseSeconds: positive("RETRY_BASE_SECONDS", 30),
      maxSeconds: positive("RETRY_MAX_SECONDS", 900),
      simulatorBaseSeconds: positive("SIMULATOR_RETRY_BASE_SECONDS", 5),
    };
  },
};
