import { afterEach, describe, expect, it, vi } from "vitest";
import { DurableJobQueue } from "./durableJobQueue";
import * as dbModule from "./db";

// mysql2-backed drizzle update()/delete() calls resolve to [ResultSetHeader, FieldPacket[]];
// fakes below reproduce that shape so affectedRows semantics are exercised without a database.

type FakeJobRow = {
  id: number;
  jobKey: string;
  type: string;
  payload: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  createdAt: Date;
  nextRetryAt: Date | null;
};

type ResultSetHeader = { affectedRows: number; insertId: number };

function header(affectedRows: number): ResultSetHeader {
  return { affectedRows, insertId: 0 };
}

function resultOf(affectedRows: number): [ResultSetHeader, unknown[]] {
  return [header(affectedRows), []];
}

function claimQueryChain(rows: FakeJobRow[]) {
  return {
    from: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({
        orderBy: vi.fn().mockReturnValue({ limit: vi.fn().mockResolvedValue(rows) }),
      }),
    }),
  };
}

function updateChain(result: [ResultSetHeader, unknown[]]) {
  return {
    set: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(result) }),
  };
}

function insertChain(result: [ResultSetHeader, unknown[]]) {
  return { values: vi.fn().mockResolvedValue(result) };
}

const jobRow: FakeJobRow = {
  id: 7,
  jobKey: "calendar-sync:1:2",
  type: "calendar-sync",
  payload: JSON.stringify({ calendarId: 2, connectionId: 1 }),
  status: "PENDING",
  attempts: 0,
  maxAttempts: 5,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  nextRetryAt: null,
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("DurableJobQueue.claim", () => {
  it("returns the claimed job with incremented attempts when the conditional update touches one row", async () => {
    const chain = updateChain(resultOf(1));
    const update = vi.fn().mockReturnValue(chain);
    const select = vi.fn().mockReturnValue(claimQueryChain([jobRow]));
    vi.spyOn(dbModule, "getDb").mockResolvedValue({ select, update, insert: vi.fn().mockReturnValue(insertChain(resultOf(1))) } as never);

    const queue = new DurableJobQueue();
    const claimed = await queue.claim("worker-a", 30000);

    expect(claimed).toEqual({ id: 7, jobKey: "calendar-sync:1:2", type: "calendar-sync", payload: { calendarId: 2, connectionId: 1 }, attempts: 1, maxAttempts: 5 });
    expect(update).toHaveBeenCalledTimes(2); // lease recovery + claim
    expect(chain.set).toHaveBeenCalledTimes(2);
    expect(chain.set.mock.calls[0][0]).toMatchObject({ status: "RETRYING", workerId: null, leaseUntil: null });
    expect(chain.set.mock.calls[1][0]).toMatchObject({ status: "RUNNING", workerId: "worker-a", attempts: 1 });
  });

  it("returns null when a concurrent worker wins the claim (affectedRows is 0)", async () => {
    const update = vi.fn().mockReturnValue(updateChain(resultOf(0)));
    const select = vi.fn().mockReturnValue(claimQueryChain([jobRow]));
    vi.spyOn(dbModule, "getDb").mockResolvedValue({ select, update, insert: vi.fn() } as never);

    const queue = new DurableJobQueue();
    const claimed = await queue.claim("worker-b");

    expect(claimed).toBeNull();
    expect(update).toHaveBeenCalledTimes(2); // recovery ran, then the contended claim update
  });

  it("returns null when no job is pending", async () => {
    const update = vi.fn().mockReturnValue(updateChain(resultOf(0)));
    const select = vi.fn().mockReturnValue(claimQueryChain([]));
    vi.spyOn(dbModule, "getDb").mockResolvedValue({ select, update, insert: vi.fn() } as never);

    const queue = new DurableJobQueue();
    await expect(queue.claim("worker-c")).resolves.toBeNull();
    expect(update).toHaveBeenCalledTimes(1); // only lease recovery; no claim update issued
  });

  it("returns null when the database is unavailable", async () => {
    vi.spyOn(dbModule, "getDb").mockResolvedValue(null);
    const queue = new DurableJobQueue();
    await expect(queue.claim("worker-d")).resolves.toBeNull();
  });
});

describe("DurableJobQueue.recoverExpiredLeases", () => {
  it("performs a single bulk update and returns the recovered count", async () => {
    const where = vi.fn().mockResolvedValue(resultOf(3));
    const set = vi.fn().mockReturnValue({ where });
    const update = vi.fn().mockReturnValue({ set });
    vi.spyOn(dbModule, "getDb").mockResolvedValue({ update } as never);

    const queue = new DurableJobQueue();
    const recovered = await queue.recoverExpiredLeases();

    expect(recovered).toBe(3);
    expect(update).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ status: "RETRYING", workerId: null, leaseUntil: null }));
  });

  it("returns 0 when the database is unavailable instead of throwing", async () => {
    vi.spyOn(dbModule, "getDb").mockResolvedValue(null);
    const queue = new DurableJobQueue();
    await expect(queue.recoverExpiredLeases()).resolves.toBe(0);
  });
});

describe("DurableJobQueue.enqueue", () => {
  it("inserts the job and returns its key", async () => {
    const values = vi.fn().mockResolvedValue(resultOf(1));
    const insert = vi.fn().mockReturnValue({ values });
    vi.spyOn(dbModule, "getDb").mockResolvedValue({ insert } as never);

    const queue = new DurableJobQueue();
    const jobKey = await queue.enqueue("calendar-sync", { calendarId: 2, connectionId: 1 }, { jobKey: "calendar-sync:1:2", delayMs: 5000, maxAttempts: 3 });

    expect(jobKey).toBe("calendar-sync:1:2");
    expect(values).toHaveBeenCalledWith(expect.objectContaining({ jobKey: "calendar-sync:1:2", type: "calendar-sync", status: "PENDING", maxAttempts: 3, payload: JSON.stringify({ calendarId: 2, connectionId: 1 }) }));
  });

  it("rejects when the database is unavailable", async () => {
    vi.spyOn(dbModule, "getDb").mockResolvedValue(null);
    const queue = new DurableJobQueue();
    await expect(queue.enqueue("calendar-sync", {})).rejects.toThrow("Database is not available");
  });
});
