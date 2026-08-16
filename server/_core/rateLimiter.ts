import type { Request, RequestHandler } from "express";

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Fixed-window in-memory rate limiter. State is per-process, so a multi-instance
 * deployment needs a shared store before this is the only line of defence —
 * acceptable today because the server binds 127.0.0.1 as a single instance.
 */
export function createRateLimiter(options: {
  windowMs?: number;
  max?: number;
  key?: (req: Request) => string;
}): RequestHandler {
  const windowMs = options.windowMs ?? 60_000;
  const max = options.max ?? 60;
  const keyOf = options.key ?? ((req: Request) => req.ip ?? "unknown");
  const buckets = new Map<string, Bucket>();

  return (req, res, next) => {
    const now = Date.now();
    const key = `${req.method}:${req.path}:${keyOf(req)}`;
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    // Opportunistic GC so the map does not grow unbounded under varied keys.
    if (buckets.size > 5000) {
      for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
    }
    bucket.count += 1;
    res.setHeader("RateLimit-Limit", String(max));
    res.setHeader("RateLimit-Remaining", String(Math.max(0, max - bucket.count)));
    if (bucket.count > max) {
      res.setHeader("Retry-After", String(Math.ceil((bucket.resetAt - now) / 1000)));
      res.status(429).json({ error: "Too many requests, please try again shortly." });
      return;
    }
    next();
  };
}
