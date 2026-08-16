import "dotenv/config";

const value = (name: string) => process.env[name]?.trim() ?? "";

export const ENV = {
  appId: value("VITE_APP_ID"),
  cookieSecret: value("JWT_SECRET"),
  databaseUrl: value("DATABASE_URL"),
  oAuthServerUrl: value("OAUTH_SERVER_URL"),
  ownerOpenId: value("OWNER_OPEN_ID"),
  isProduction: process.env.NODE_ENV === "production",
  // Unified AI configuration (AI_API_KEY / AI_BASE_URL) with the legacy
  // Manus forge variables kept as fallbacks so existing deployments keep working.
  forgeApiUrl: value("AI_BASE_URL") || value("BUILT_IN_FORGE_API_URL"),
  forgeApiKey: value("AI_API_KEY") || value("BUILT_IN_FORGE_API_KEY"),
  aiProvider: value("AI_PROVIDER"),
  googleClientId: value("GOOGLE_CLIENT_ID"),
  googleClientSecret: value("GOOGLE_CLIENT_SECRET"),
  microsoftClientId: value("MICROSOFT_CLIENT_ID"),
  microsoftClientSecret: value("MICROSOFT_CLIENT_SECRET"),
  calendarTokenEncryptionKey: value("CALENDAR_TOKEN_ENCRYPTION_KEY"),
  emailProvider: value("EMAIL_PROVIDER"),
  emailApiKey: value("EMAIL_PROVIDER_API_KEY"),
  emailFrom: value("EMAIL_FROM"),
  smsProvider: value("SMS_PROVIDER"),
  smsApiKey: value("SMS_PROVIDER_API_KEY"),
  llmRequestTimeoutMs: Number(process.env.LLM_REQUEST_TIMEOUT_MS ?? 30_000),
  llmMaxRetries: Number(process.env.LLM_MAX_RETRIES ?? 2),
};

/** The AI stack is active as soon as a provider key is configured. */
export function isAiConfigured() {
  return Boolean(ENV.forgeApiKey);
}

export function validateEnvironment(mode = process.env.NODE_ENV ?? "development") {
  const required = mode === "production"
    ? ["JWT_SECRET", "DATABASE_URL", "CALENDAR_TOKEN_ENCRYPTION_KEY"]
    : [];
  const missing = required.filter((name) => !value(name));
  const weak = ["JWT_SECRET", "CALENDAR_TOKEN_ENCRYPTION_KEY"].filter(
    (name) => value(name) && value(name).length < 32,
  );
  if (missing.length || weak.length) {
    throw new Error(
      `Invalid ${mode} environment: missing=${missing.join(",") || "none"}; weak=${weak.join(",") || "none"}`,
    );
  }
  return { mode, validated: true as const };
}

export function integrationStatus() {
  return {
    database: Boolean(ENV.databaseUrl),
    google: Boolean(ENV.googleClientId && ENV.googleClientSecret),
    microsoft: Boolean(ENV.microsoftClientId && ENV.microsoftClientSecret),
    email: Boolean(ENV.emailProvider && ENV.emailApiKey && ENV.emailFrom),
    sms: Boolean(ENV.smsProvider && ENV.smsApiKey),
    ai: isAiConfigured(),
  };
}
