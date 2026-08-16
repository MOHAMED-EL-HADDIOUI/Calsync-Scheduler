import type { CalendarSyncAdapter, IncrementalSyncCheckpoint, NormalizedCalendarEvent } from "./calendarSync";

export type PersistedExternalEvent = NormalizedCalendarEvent & { calendarId: number; providerEventId: string };
export type SyncStore = { listCheckpoint(calendarId: number): Promise<IncrementalSyncCheckpoint>; upsertEvent(event: PersistedExternalEvent): Promise<"inserted" | "updated" | "unchanged">; markEventDeleted(calendarId: number, providerEventId: string): Promise<boolean>; saveCheckpoint(calendarId: number, checkpoint: IncrementalSyncCheckpoint): Promise<void>; };
export type SyncSummary = { inserted: number; updated: number; unchanged: number; deleted: number; nextCursor?: string; requiresFullSync: boolean };

function uniqueEvents(events: NormalizedCalendarEvent[]) { const result = new Map<string, NormalizedCalendarEvent>(); for (const event of events) { const previous = result.get(event.externalId); if (!previous || (event.updatedAt ?? 0) >= (previous.updatedAt ?? 0)) result.set(event.externalId, event); } return Array.from(result.values()); }

export async function synchronizeCalendar(adapter: CalendarSyncAdapter, store: SyncStore, calendarId: number): Promise<SyncSummary> { const checkpoint = await store.listCheckpoint(calendarId); const result = await adapter.incrementalSync(checkpoint); const events = uniqueEvents(result.events); const summary: SyncSummary = { inserted: 0, updated: 0, unchanged: 0, deleted: 0, nextCursor: result.nextCursor, requiresFullSync: result.requiresFullSync === true }; for (const event of events) { if (event.cancelled) { if (await store.markEventDeleted(calendarId, event.externalId)) summary.deleted++; continue; } const outcome = await store.upsertEvent({ ...event, calendarId, providerEventId: event.externalId }); summary[outcome]++; } await store.saveCheckpoint(calendarId, { cursor: result.nextCursor ?? checkpoint.cursor ?? null, lastSyncedAt: new Date() }); return summary; }

