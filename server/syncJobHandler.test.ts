import { describe, expect, it, vi } from "vitest";
import { createCalendarSyncHandler } from "./syncJobHandler";

describe("createCalendarSyncHandler", () => {
  it("resolves dependencies and synchronizes a valid job", async () => { const adapter = { provider: "google", incrementalSync: vi.fn().mockResolvedValue({ events: [], nextCursor: "cursor" }) } as any; const store = { listCheckpoint: vi.fn().mockResolvedValue({}), upsertEvent: vi.fn(), markEventDeleted: vi.fn(), saveCheckpoint: vi.fn() }; const resolve = vi.fn().mockResolvedValue({ adapter, store }); const handler = createCalendarSyncHandler(resolve); await expect(handler({ id: 1, jobKey: "k", type: "calendar.sync", payload: { calendarId: 2, connectionId: 3 }, attempts: 1, maxAttempts: 3 })).resolves.toMatchObject({ nextCursor: "cursor" }); expect(resolve).toHaveBeenCalledWith({ calendarId: 2, connectionId: 3 }); });
  it("rejects invalid job payloads", async () => { const handler = createCalendarSyncHandler(vi.fn()); await expect(handler({ id: 1, jobKey: "k", type: "calendar.sync", payload: {}, attempts: 1, maxAttempts: 3 })).rejects.toThrow("Invalid calendar sync job payload"); });
});
