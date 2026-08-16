import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { ENV } from "./_core/env";

export type DirectCalendarProvider = "google" | "outlook" | "icloud";

function deriveEncryptionKey(secret: string) {
  if (secret.length < 32) {
    throw new Error("CALENDAR_TOKEN_ENCRYPTION_KEY must be at least 32 characters before credentials can be stored.");
  }
  return createHash("sha256").update(secret).digest();
}

/** AES-256-GCM encryption for provider refresh tokens and CalDAV app passwords. */
export function encryptCalendarCredential(plainText: string, encryptionSecret: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveEncryptionKey(encryptionSecret), iv);
  const cipherText = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  return [iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), cipherText.toString("base64url")].join(".");
}

export function decryptCalendarCredential(serialized: string, encryptionSecret: string) {
  const [ivText, tagText, cipherText, extraPart] = serialized.split(".");
  if (!ivText || !tagText || !cipherText || extraPart) throw new Error("Invalid encrypted calendar credential payload.");
  const decipher = createDecipheriv("aes-256-gcm", deriveEncryptionKey(encryptionSecret), Buffer.from(ivText, "base64url"));
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(cipherText, "base64url")), decipher.final()]).toString("utf8");
}

export function isProviderAuthorizationConfigured(provider: DirectCalendarProvider) {
  if (!ENV.calendarTokenEncryptionKey) return false;
  if (provider === "google") return Boolean(ENV.googleClientId && ENV.googleClientSecret);
  if (provider === "outlook") return Boolean(ENV.microsoftClientId && ENV.microsoftClientSecret);
  return true; // iCloud uses CalDAV endpoint and an app-specific password, stored after form submission.
}

export function providerActivationRequirement(provider: DirectCalendarProvider) {
  if (provider === "google") return "Add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and CALENDAR_TOKEN_ENCRYPTION_KEY to activate Google authorization.";
  if (provider === "outlook") return "Add MICROSOFT_CLIENT_ID, MICROSOFT_CLIENT_SECRET, and CALENDAR_TOKEN_ENCRYPTION_KEY to activate Outlook authorization.";
  return "Add CALENDAR_TOKEN_ENCRYPTION_KEY, then provide a CalDAV server address and iCloud app-specific password to activate iCloud sync.";
}
