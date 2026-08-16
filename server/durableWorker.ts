import { DurableJobQueue, type ClaimedDurableJob, type DurableJobPayload } from "./durableJobQueue";

export type DurableJobHandler = (job: ClaimedDurableJob) => Promise<void>;

export class DurableWorker {
  private timer?: NodeJS.Timeout; private stopping = false;
  constructor(private readonly queue: DurableJobQueue, private readonly handlers: Record<string, DurableJobHandler>, private readonly workerId = `calsync-${process.pid}`) {}
  start(intervalMs = 1000) { if (this.timer) return; this.stopping = false; this.timer = setInterval(() => void this.processOnce(), intervalMs); void this.processOnce(); }
  async stop() { this.stopping = true; if (this.timer) { clearInterval(this.timer); this.timer = undefined; } }
  async processOnce() { if (this.stopping) return false; const job = await this.queue.claim(this.workerId); if (!job) return false; const handler = this.handlers[job.type]; try { if (!handler) throw new Error(`No handler registered for job type ${job.type}`); await handler(job); await this.queue.complete(job.id); } catch (error) { await this.queue.fail(job.id, error, job.attempts, job.maxAttempts); } return true; }
}

export function createSyncWorker(queue = new DurableJobQueue(), handlers: Record<string, DurableJobHandler> = {}) { return new DurableWorker(queue, handlers); }
