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
  get redirectUri() {
    return `${this.appUrl}/api/oauth/linkedin/callback`;
  },
  get linkedinClientId() {
    return process.env.LINKEDIN_CLIENT_ID || null;
  },
  get linkedinClientSecret() {
    return process.env.LINKEDIN_CLIENT_SECRET || null;
  },
  get linkedinApiVersion() {
    return process.env.LINKEDIN_API_VERSION || "202611";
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
