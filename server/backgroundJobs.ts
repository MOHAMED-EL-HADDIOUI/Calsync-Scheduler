import { eq } from "drizzle-orm";
import { ENV } from "./_core/env";
import { logger } from "./_core/logger";
import { getDb } from "./db";
import { calendarConnections } from "../drizzle/schema";
import { decryptCalendarCredential } from "./calendarCredentials";
import { OAuthCalendarSyncAdapter, type OAuthTokenSet } from "./calendarProviders";
import { CalDavCalendarProvider } from "./caldavProvider";
import { DrizzleSyncStore } from "./drizzleSyncStore";
import { DurableJobQueue } from "./durableJobQueue";
import { createSyncWorker } from "./durableWorker";
import { createCalendarSyncHandler, type SyncDependencyResolver, type SyncJobPayload } from "./syncJobHandler";
import { REMINDER_SCHEDULER_INTERVAL_MS, startReminderScheduler } from "./reminderScheduler";

/**
 * Resolves the live adapter + store for a queued calendar-sync job. Credentials are decrypted
 * server-side at run time (AES-256-GCM at rest) and never leave this process; adapters never
 * expose tokens to callers beyond what the provider API requires.
 */
async function resolveSyncDependencies(payload: SyncJobPayload): ReturnType<SyncDependencyResolver> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const connection = (await db.select().from(calendarConnections).where(eq(calendarConnections.id, payload.connectionId)).limit(1))[0];
  if (!connection) throw new Error("The calendar connection no longer exists.");
  if (connection.status !== "connected" || !connection.syncEnabled) throw new Error("The calendar connection is not active.");
  if (!connection.encryptedCredentials) throw new Error("The calendar connection has no stored credentials.");
  if (!ENV.calendarTokenEncryptionKey) throw new Error("CALENDAR_TOKEN_ENCRYPTION_KEY is not configured.");
  const decrypted = decryptCalendarCredential(connection.encryptedCredentials, ENV.calendarTokenEncryptionKey);
  const store = new DrizzleSyncStore(payload.connectionId);

  if (connection.provider === "icloud") {
    let caldavCredentials: { serverUrl?: unknown; username?: unknown; appPassword?: unknown; calendarUrl?: unknown } = {};
    try { caldavCredentials = JSON.parse(decrypted) as typeof caldavCredentials; } catch { caldavCredentials = {}; }
    if (typeof caldavCredentials.serverUrl !== "string" || typeof caldavCredentials.appPassword !== "string") {
      throw new Error("The stored CalDAV credentials are incomplete.");
    }
    const adapter = new CalDavCalendarProvider({
      serverUrl: caldavCredentials.serverUrl,
      username: typeof caldavCredentials.username === "string" ? caldavCredentials.username : (connection.accountEmail ?? ""),
      appPassword: caldavCredentials.appPassword,
      calendarUrl: typeof caldavCredentials.calendarUrl === "string" ? caldavCredentials.calendarUrl : undefined,
    });
    return { adapter, store };
  }

  let tokenSet: Partial<OAuthTokenSet> = {};
  try { tokenSet = JSON.parse(decrypted) as Partial<OAuthTokenSet>; } catch { tokenSet = {}; }
  if (typeof tokenSet.accessToken !== "string" || !tokenSet.accessToken) {
    throw new Error("The stored provider credentials are missing an access token.");
  }
  return { adapter: new OAuthCalendarSyncAdapter(connection.provider, tokenSet as OAuthTokenSet), store };
}

/**
 * Contract A: starts the durable calendar-sync worker and the reminder scheduler.
 * Safe when no database is configured — returns a no-op handle and never throws at import time.
 */
export function startBackgroundJobs(): { stop(): void } {
  if (!ENV.databaseUrl) {
    logger.info("Background jobs skipped; DATABASE_URL is not configured");
    return { stop() {} };
  }
  const queue = new DurableJobQueue();
  const syncHandler = createCalendarSyncHandler(resolveSyncDependencies);
  // The handler resolves to a SyncSummary for observability; the worker
  // contract is Promise<void>, so the summary is intentionally dropped here.
  const worker = createSyncWorker(queue, { "calendar-sync": async (job) => { await syncHandler(job); } });
  worker.start();
  const reminderScheduler = startReminderScheduler();
  logger.info("Background jobs started", { worker: "calendar-sync", reminderIntervalMs: REMINDER_SCHEDULER_INTERVAL_MS });
  return {
    stop() {
      void worker.stop();
      reminderScheduler.stop();
    },
  };
}
