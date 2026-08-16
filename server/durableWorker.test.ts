import { describe, expect, it, vi } from "vitest";
import { DurableWorker } from "./durableWorker";

const job = { id: 7, jobKey: "job-7", type: "sync", payload: {}, attempts: 1, maxAttempts: 3 };

describe("DurableWorker", () => {
  it("claims, handles and completes a job", async () => { const queue = { claim: vi.fn().mockResolvedValue(job), complete: vi.fn().mockResolvedValue(undefined), fail: vi.fn() } as any; const handler = vi.fn().mockResolvedValue(undefined); const worker = new DurableWorker(queue, { sync: handler }, "test-worker"); await expect(worker.processOnce()).resolves.toBe(true); expect(handler).toHaveBeenCalledWith(job); expect(queue.complete).toHaveBeenCalledWith(7); expect(queue.fail).not.toHaveBeenCalled(); });
  it("records handler errors for retry", async () => { const queue = { claim: vi.fn().mockResolvedValue(job), complete: vi.fn(), fail: vi.fn().mockResolvedValue(undefined) } as any; const error = new Error("provider unavailable"); const worker = new DurableWorker(queue, { sync: vi.fn().mockRejectedValue(error) }, "test-worker"); await expect(worker.processOnce()).resolves.toBe(true); expect(queue.fail).toHaveBeenCalledWith(7, error, 1, 3); });
  it("fails jobs with no registered handler", async () => { const queue = { claim: vi.fn().mockResolvedValue({ ...job, type: "unknown" }), complete: vi.fn(), fail: vi.fn().mockResolvedValue(undefined) } as any; const worker = new DurableWorker(queue, {}, "test-worker"); await worker.processOnce(); expect(queue.fail).toHaveBeenCalledWith(7, expect.any(Error), 1, 3); });
});
