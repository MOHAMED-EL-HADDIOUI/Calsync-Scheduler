import { createHmac, timingSafeEqual } from "node:crypto";
import { ENV } from "./_core/env";
import { isProviderAuthorizationConfigured, providerActivationRequirement, type DirectCalendarProvider } from "./calendarCredentials";

export type NormalizedCalendarEvent = {
  externalId: string;
  title: string;
  startsAt: number;
  endsAt: number;
  cancelled: boolean;
  updatedAt?: number;
};

export type IncrementalSyncCheckpoint = {
  cursor?: string | null;
  lastSyncedAt?: Date | null;
};

export type IncrementalSyncResult = {
  events: NormalizedCalendarEvent[];
  nextCursor?: string;
  requiresFullSync?: boolean;
};

export type CalendarProviderContract = {
  provider: DirectCalendarProvider;
  authorizationModel: "oauth" | "caldav";
  supportsChangeNotifications: boolean;
  supportsIncrementalSync: boolean;
};

export const calendarProviderContracts: Record<DirectCalendarProvider, CalendarProviderContract> = {
  google: { provider: "google", authorizationModel: "oauth", supportsChangeNotifications: true, supportsIncrementalSync: true },
  outlook: { provider: "outlook", authorizationModel: "oauth", supportsChangeNotifications: true, supportsIncrementalSync: true },
  icloud: { provider: "icloud", authorizationModel: "caldav", supportsChangeNotifications: false, supportsIncrementalSync: true },
};

export type CalendarCallbackState = {
  ownerId: number;
  provider: DirectCalendarProvider;
  nonce: string;
  expiresAt: number;
};

function callbackSigningKey(secret = ENV.cookieSecret) {
  if (secret.length < 32) throw new Error("JWT_SECRET must be configured before calendar OAuth state can be signed.");
  return secret;
}

function callbackSignature(payload: string, secret: string) {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

/**
 * Binds an OAuth callback to a workspace owner and expiring nonce. Provider adapters must verify
 * this state before exchanging an authorization code or writing encrypted credentials.
 */
export function createCalendarCallbackState(input: CalendarCallbackState, secret?: string) {
  if (input.expiresAt <= Date.now()) throw new Error("Calendar callback state must expire in the future.");
  const payload = Buffer.from(JSON.stringify(input)).toString("base64url");
  return `${payload}.${callbackSignature(payload, callbackSigningKey(secret))}`;
}

export function verifyCalendarCallbackState(serialized: string, secret?: string): CalendarCallbackState {
  const [payload, signature, extra] = serialized.split(".");
  if (!payload || !signature || extra) throw new Error("Invalid calendar callback state.");
  const expected = callbackSignature(payload, callbackSigningKey(secret));
  const signatureBytes = Buffer.from(signature);
  const expectedBytes = Buffer.from(expected);
  if (signatureBytes.length !== expectedBytes.length || !timingSafeEqual(signatureBytes, expectedBytes)) {
    throw new Error("Calendar callback state signature is invalid.");
  }
  let state: CalendarCallbackState;
  try {
    state = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as CalendarCallbackState;
  } catch {
    throw new Error("Calendar callback state payload is invalid.");
  }
  if (!calendarProviderContracts[state.provider] || !state.nonce || !Number.isInteger(state.ownerId) || state.expiresAt <= Date.now()) {
    throw new Error("Calendar callback state is expired or malformed.");
  }
  return state;
}

/** A deliberate gate: no provider token exchange or sync begins until the provider is safely configured. */
export function assertProviderActivationReady(provider: DirectCalendarProvider) {
  if (!isProviderAuthorizationConfigured(provider)) {
    throw new Error(providerActivationRequirement(provider));
  }
  return calendarProviderContracts[provider];
}

/**
 * Live adapters implement this contract. They must preserve the provider cursor, return only
 * normalized event deltas, and never return raw access or refresh tokens to the browser.
 */
export interface CalendarSyncAdapter {
  readonly provider: DirectCalendarProvider;
  incrementalSync(checkpoint: IncrementalSyncCheckpoint): Promise<IncrementalSyncResult>;
}
