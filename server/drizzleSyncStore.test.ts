import { afterEach, describe, expect, it, vi } from "vitest";
import { DrizzleSyncStore } from "./drizzleSyncStore";
import * as dbModule from "./db";

// mysql2-backed drizzle insert/update resolve to [ResultSetHeader, FieldPacket[]];
// fakes reproduce that shape so affectedRows semantics are exercised without a database.

type ResultSetHeader = { affectedRows: number; insertId: number };

function resultOf(affectedRows: number): [ResultSetHeader, unknown[]] {
  return [{ affectedRows, insertId: 0 }, []];
}

function insertChain(result: [ResultSetHeader, unknown[]]) {
  const onDuplicateKeyUpdate = vi.fn().mockResolvedValue(result);
  return { values: vi.fn().mockReturnValue({ onDuplicateKeyUpdate }) };
}

function updateChain(result: [ResultSetHeader, unknown[]]) {
  const where = vi.fn().mockResolvedValue(result);
  return { set: vi.fn().mockReturnValue({ where }) };
}

const event = {
  externalId: "evt-1",
  providerEventId: "evt-1",
  calendarId: 2,
  title: "Planning",
  startsAt: 1_786_739_000_000,
  endsAt: 1_786_742_600_000,
  updatedAt: 1_786_700_000_000,
  cancelled: false,
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("DrizzleSyncStore.upsertEvent", () => {
  it("returns inserted when affectedRows is 1", async () => {
    const insert = vi.fn().mockReturnValue(insertChain(resultOf(1)));
    vi.spyOn(dbModule, "getDb").mockResolvedValue({ insert } as never);

    const store = new DrizzleSyncStore(1);
    await expect(store.upsertEvent(event)).resolves.toBe("inserted");
  });

  it("returns updated when affectedRows is 2 (ON DUPLICATE KEY UPDATE touched the row)", async () => {
    const insert = vi.fn().mockReturnValue(insertChain(resultOf(2)));
    vi.spyOn(dbModule, "getDb").mockResolvedValue({ insert } as never);

    const store = new DrizzleSyncStore(1);
    await expect(store.upsertEvent(event)).resolves.toBe("updated");
  });

  it("returns unchanged when affectedRows is 0 (stored row already matches)", async () => {
    const insert = vi.fn().mockReturnValue(insertChain(resultOf(0)));
    vi.spyOn(dbModule, "getDb").mockResolvedValue({ insert } as never);

    const store = new DrizzleSyncStore(1);
    await expect(store.upsertEvent(event)).resolves.toBe("unchanged");
  });

  it("sends stale-write-guarded set fields and rejects without a database", async () => {
    const chain = insertChain(resultOf(2));
    const insert = vi.fn().mockReturnValue(chain);
    vi.spyOn(dbModule, "getDb").mockResolvedValue({ insert } as never);

    const store = new DrizzleSyncStore(1);
    await store.upsertEvent(event);
    expect(chain.values).toHaveBeenCalledWith(expect.objectContaining({ calendarId: 2, providerEventId: "evt-1", title: "Planning", cancelled: false, deleted: false }));
    const onDuplicateKeyUpdate = chain.values.mock.results[0].value.onDuplicateKeyUpdate as ReturnType<typeof vi.fn>;
    expect(onDuplicateKeyUpdate).toHaveBeenCalledTimes(1);
    expect(insert).toHaveBeenCalledTimes(1);

    vi.spyOn(dbModule, "getDb").mockResolvedValue(null);
    await expect(store.upsertEvent(event)).rejects.toThrow("Database is not available");
  });
});

describe("DrizzleSyncStore.markEventDeleted", () => {
  it("returns true when the update touches a row", async () => {
    const chain = updateChain(resultOf(1));
    const update = vi.fn().mockReturnValue(chain);
    vi.spyOn(dbModule, "getDb").mockResolvedValue({ update } as never);

    const store = new DrizzleSyncStore(1);
    await expect(store.markEventDeleted(2, "evt-1")).resolves.toBe(true);
    expect(chain.set).toHaveBeenCalledWith(expect.objectContaining({ cancelled: true, deleted: true }));
  });

  it("returns false when no row matches (affectedRows 0 is falsy, not an error)", async () => {
    const update = vi.fn().mockReturnValue(updateChain(resultOf(0)));
    vi.spyOn(dbModule, "getDb").mockResolvedValue({ update } as never);

    const store = new DrizzleSyncStore(1);
    await expect(store.markEventDeleted(2, "missing")).resolves.toBe(false);
  });
});

describe("DrizzleSyncStore.listCheckpoint", () => {
  it("returns the stored cursor and last sync time", async () => {
    const lastSyncedAt = new Date("2026-08-01T00:00:00.000Z");
    const select = vi.fn().mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({ limit: vi.fn().mockResolvedValue([{ cursor: "cursor-1", lastSyncedAt }]) }),
      }),
    });
    vi.spyOn(dbModule, "getDb").mockResolvedValue({ select } as never);

    const store = new DrizzleSyncStore(1);
    await expect(store.listCheckpoint(2)).resolves.toEqual({ cursor: "cursor-1", lastSyncedAt });
  });

  it("returns empty checkpoint values when no state row exists", async () => {
    const select = vi.fn().mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({ limit: vi.fn().mockResolvedValue([]) }),
      }),
    });
    vi.spyOn(dbModule, "getDb").mockResolvedValue({ select } as never);

    const store = new DrizzleSyncStore(1);
    await expect(store.listCheckpoint(2)).resolves.toEqual({ cursor: null, lastSyncedAt: null });
  });
});

describe("DrizzleSyncStore.saveCheckpoint", () => {
  it("upserts the sync state via ON DUPLICATE KEY UPDATE", async () => {
    const chain = insertChain(resultOf(2));
    const insert = vi.fn().mockReturnValue(chain);
    vi.spyOn(dbModule, "getDb").mockResolvedValue({ insert } as never);

    const store = new DrizzleSyncStore(1);
    await store.saveCheckpoint(2, { cursor: "cursor-2", lastSyncedAt: new Date("2026-08-02T00:00:00.000Z") });
    expect(chain.values).toHaveBeenCalledWith(expect.objectContaining({ connectionId: 1, calendarId: 2, cursor: "cursor-2", lastError: null }));
    const onDuplicateKeyUpdate = chain.values.mock.results[0].value.onDuplicateKeyUpdate;
    expect(onDuplicateKeyUpdate).toHaveBeenCalledTimes(1);
    const updateCall = onDuplicateKeyUpdate.mock.calls[0][0];
    expect(updateCall.set).toMatchObject({ cursor: "cursor-2", lastError: null });
  });
});
