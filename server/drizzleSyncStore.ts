import { and, eq, sql } from "drizzle-orm";
import { getDb } from "./db";
import { externalEvents, syncStates } from "../drizzle/schema";
import type { IncrementalSyncCheckpoint } from "./calendarSync";
import type { PersistedExternalEvent, SyncStore } from "./calendarSyncService";

export class DrizzleSyncStore implements SyncStore {
  constructor(private readonly connectionId: number) {}

  async listCheckpoint(calendarId: number): Promise<IncrementalSyncCheckpoint> {
    const db = await getDb();
    if (!db) throw new Error("Database is not available");
    const rows = await db
      .select({ cursor: syncStates.cursor, lastSyncedAt: syncStates.lastSuccessfulSyncAt })
      .from(syncStates)
      .where(and(eq(syncStates.connectionId, this.connectionId), eq(syncStates.calendarId, calendarId)))
      .limit(1);
    return { cursor: rows[0]?.cursor ?? null, lastSyncedAt: rows[0]?.lastSyncedAt ?? null };
  }

  async upsertEvent(event: PersistedExternalEvent): Promise<"inserted" | "updated" | "unchanged"> {
    const db = await getDb();
    if (!db) throw new Error("Database is not available");
    const providerUpdatedAt = event.updatedAt ? new Date(event.updatedAt) : null;
    // Overwrite stored fields only when the incoming provider revision is newer than the stored one
    // (or when either side lacks a revision timestamp), so out-of-order syncs cannot resurrect stale data.
    const isFresher = sql`(${externalEvents.lastProviderUpdatedAt} IS NULL OR ${providerUpdatedAt} IS NULL OR ${externalEvents.lastProviderUpdatedAt} < ${providerUpdatedAt})`;
    const [result] = await db
      .insert(externalEvents)
      .values({
        calendarId: event.calendarId,
        providerEventId: event.providerEventId,
        title: event.title,
        startsAt: new Date(event.startsAt),
        endsAt: new Date(event.endsAt),
        lastProviderUpdatedAt: providerUpdatedAt,
        cancelled: false,
        deleted: false,
      })
      .onDuplicateKeyUpdate({
        set: {
          title: sql`IF(${isFresher}, ${event.title}, ${externalEvents.title})`,
          startsAt: sql`IF(${isFresher}, ${new Date(event.startsAt)}, ${externalEvents.startsAt})`,
          endsAt: sql`IF(${isFresher}, ${new Date(event.endsAt)}, ${externalEvents.endsAt})`,
          lastProviderUpdatedAt: sql`IF(${isFresher}, ${providerUpdatedAt}, ${externalEvents.lastProviderUpdatedAt})`,
          cancelled: false,
          deleted: false,
        },
      });
    if (result.affectedRows === 1) return "inserted";
    if (result.affectedRows === 2) return "updated";
    return "unchanged";
  }

  async markEventDeleted(calendarId: number, providerEventId: string) {
    const db = await getDb();
    if (!db) throw new Error("Database is not available");
    const [result] = await db
      .update(externalEvents)
      .set({ cancelled: true, deleted: true, updatedAt: new Date() })
      .where(and(eq(externalEvents.calendarId, calendarId), eq(externalEvents.providerEventId, providerEventId)));
    return result.affectedRows > 0;
  }

  async saveCheckpoint(calendarId: number, checkpoint: IncrementalSyncCheckpoint) {
    const db = await getDb();
    if (!db) throw new Error("Database is not available");
    const values = {
      connectionId: this.connectionId,
      calendarId,
      cursor: checkpoint.cursor ?? null,
      lastSuccessfulSyncAt: checkpoint.lastSyncedAt ?? new Date(),
      lastAttemptAt: new Date(),
      lastError: null,
      updatedAt: new Date(),
    };
    await db
      .insert(syncStates)
      .values(values)
      .onDuplicateKeyUpdate({
        set: {
          cursor: values.cursor,
          lastSuccessfulSyncAt: values.lastSuccessfulSyncAt,
          lastAttemptAt: values.lastAttemptAt,
          lastError: null,
          updatedAt: values.updatedAt,
        },
      });
  }
}
