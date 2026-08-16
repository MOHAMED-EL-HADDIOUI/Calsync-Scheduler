import { and, asc, eq, lte, or, isNull } from "drizzle-orm";
import { logger } from "./_core/logger";
import { getDb } from "./db";
import { syncJobs } from "../drizzle/schema";

export type DurableJobPayload = Record<string, unknown>;
export type ClaimedDurableJob = { id: number; jobKey: string; type: string; payload: DurableJobPayload; attempts: number; maxAttempts: number };

export class DurableJobQueue {
  async enqueue(type: string, payload: DurableJobPayload, options: { jobKey?: string; delayMs?: number; maxAttempts?: number } = {}) {
    const db = await getDb();
    if (!db) throw new Error("Database is not available");
    const jobKey = options.jobKey || crypto.randomUUID();
    const nextRetryAt = options.delayMs ? new Date(Date.now() + options.delayMs) : new Date();
    await db.insert(syncJobs).values({ jobKey, type, payload: JSON.stringify(payload), status: "PENDING", maxAttempts: options.maxAttempts ?? 5, nextRetryAt });
    return jobKey;
  }

  async recoverExpiredLeases() {
    const db = await getDb();
    if (!db) return 0;
    // Single bulk update: mysql2 reports the number of reclaimed rows in affectedRows,
    // and every expired lease becomes RETRYING in one statement instead of a row-by-row loop.
    const [result] = await db
      .update(syncJobs)
      .set({ status: "RETRYING", workerId: null, leaseUntil: null, nextRetryAt: new Date(), updatedAt: new Date() })
      .where(and(eq(syncJobs.status, "RUNNING"), lte(syncJobs.leaseUntil, new Date())));
    const recovered = result?.affectedRows ?? 0;
    if (recovered > 0) logger.info("Recovered expired durable job leases", { recovered });
    return recovered;
  }

  async claim(workerId: string, leaseMs = 30000): Promise<ClaimedDurableJob | null> {
    const db = await getDb();
    if (!db) return null;
    await this.recoverExpiredLeases();
    const rows = await db
      .select()
      .from(syncJobs)
      .where(and(or(eq(syncJobs.status, "PENDING"), eq(syncJobs.status, "RETRYING")), or(isNull(syncJobs.nextRetryAt), lte(syncJobs.nextRetryAt, new Date()))))
      .orderBy(asc(syncJobs.createdAt))
      .limit(1);
    const job = rows[0];
    if (!job) return null;
    // The conditional UPDATE only touches the row while it is still claimable; affectedRows === 0 means a
    // concurrent worker already claimed it, so this worker must not process the job (SE-03).
    const [result] = await db
      .update(syncJobs)
      .set({ status: "RUNNING", workerId, leaseUntil: new Date(Date.now() + leaseMs), attempts: job.attempts + 1, startedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(syncJobs.id, job.id), or(eq(syncJobs.status, "PENDING"), eq(syncJobs.status, "RETRYING"))));
    if (!result || result.affectedRows !== 1) return null;
    return { id: job.id, jobKey: job.jobKey, type: job.type, payload: JSON.parse(job.payload) as DurableJobPayload, attempts: job.attempts + 1, maxAttempts: job.maxAttempts };
  }

  async complete(id: number) {
    const db = await getDb();
    if (!db) return;
    const [result] = await db
      .update(syncJobs)
      .set({ status: "COMPLETED", leaseUntil: null, completedAt: new Date(), updatedAt: new Date() })
      .where(eq(syncJobs.id, id));
    if (!result || result.affectedRows !== 1) logger.warn("Durable job completion affected no rows", { jobId: id });
  }

  async fail(id: number, error: unknown, attempts: number, maxAttempts: number) {
    const db = await getDb();
    if (!db) return;
    const terminal = attempts >= maxAttempts;
    const [result] = await db
      .update(syncJobs)
      .set({ status: terminal ? "FAILED" : "RETRYING", leaseUntil: null, failedAt: terminal ? new Date() : null, nextRetryAt: terminal ? null : new Date(Date.now() + Math.min(300000, 1000 * 2 ** attempts)), error: String(error instanceof Error ? error.message : error), updatedAt: new Date() })
      .where(eq(syncJobs.id, id));
    if (!result || result.affectedRows !== 1) logger.warn("Durable job failure update affected no rows", { jobId: id });
  }
}
