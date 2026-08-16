import type { ClaimedDurableJob } from "./durableJobQueue";
import type { CalendarSyncAdapter } from "./calendarSync";
import { synchronizeCalendar } from "./calendarSyncService";
import type { SyncStore } from "./calendarSyncService";

export type SyncJobPayload = { calendarId: number; connectionId: number };
export type SyncDependencyResolver = (payload: SyncJobPayload) => Promise<{ adapter: CalendarSyncAdapter; store: SyncStore }>;

export function createCalendarSyncHandler(resolve: SyncDependencyResolver) { return async (job: ClaimedDurableJob) => { const payload = job.payload as unknown as SyncJobPayload; if (!Number.isInteger(payload.calendarId) || !Number.isInteger(payload.connectionId)) throw new Error("Invalid calendar sync job payload"); const { adapter, store } = await resolve(payload); return synchronizeCalendar(adapter, store, payload.calendarId); }; }
