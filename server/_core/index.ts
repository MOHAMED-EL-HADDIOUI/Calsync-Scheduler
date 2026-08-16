import "dotenv/config";
import express, { type NextFunction, type Request, type Response } from "express";
import { createServer } from "http";
import net from "net";
import path from "node:path";
import { sql } from "drizzle-orm";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { ENV, integrationStatus, validateEnvironment } from "./env";
import { COOKIE_NAME } from "@shared/const";
import { verifySessionToken } from "./oauth";
import { logger } from "./logger";
import { createRateLimiter } from "./rateLimiter";
import { registerOAuthRoutes } from "./oauth";
import { registerCalendarConnectionRoutes } from "../calendarConnectionRoutes";
import { registerStorageProxy } from "./storageProxy";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { getDb } from "../db";
import { startBackgroundJobs } from "../backgroundJobs";

function serveStatic(app: any) {
  const staticPath = path.resolve(process.cwd(), "dist", "public");
  app.use(express.static(staticPath));
  app.get("*", (_req: any, res: any) => res.sendFile(path.join(staticPath, "index.html")));
}
function available(port: number) {
  return new Promise<boolean>((resolve) => {
    const s = net.createServer();
    s.once("error", () => resolve(false));
    s.listen(port, () => s.close(() => resolve(true)));
  });
}
async function findPort(start: number) {
  for (let p = start; p < start + 20; p++) if (await available(p)) return p;
  throw new Error("No available port");
}

// Live liveness probe used both for the /ready endpoint and the production
// fail-fast check. Returns true only when a real `SELECT 1` round-trips.
async function checkDatabase(): Promise<boolean> {
  try {
    const db = await getDb();
    if (!db) return false;
    await db.execute(sql`SELECT 1`);
    return true;
  } catch {
    return false;
  }
}

async function startServer() {
  // Fail fast on a misconfigured environment. In production a throw must stop
  // the process rather than boot a half-configured server.
  try {
    validateEnvironment();
  } catch (error) {
    logger.error("Environment validation failed", { message: (error as Error).message });
    if (ENV.isProduction) process.exit(1);
    throw error;
  }

  const app = express();
  const server = createServer(app);
  const dev = process.env.NODE_ENV === "development";
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  // In production the database is mandatory — degrade-to-no-ops is not an
  // acceptable state for a live deployment, so refuse to start if unreachable.
  if (ENV.isProduction) {
    const dbReachable = await checkDatabase();
    if (!dbReachable) {
      logger.error("DATABASE_URL is configured but the database is unreachable; refusing to start in production.");
      process.exit(1);
    }
  }

  // Request logging. Skips /health so liveness probes do not flood the log.
  app.use((req, res, next) => {
    if (req.path === "/health") return next();
    const startedAt = Date.now();
    res.on("finish", () => {
      logger.info("http request", {
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        durationMs: Date.now() - startedAt,
      });
    });
    next();
  });

  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    res.setHeader(
      "Content-Security-Policy",
      dev
        ? "default-src 'self' http://localhost:* ws://localhost:*; connect-src 'self' http://localhost:* ws://localhost:*; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'"
        : "default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    );
    if (!dev) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    next();
  });

  // CSRF origin check on mutating verbs. Browsers always send Origin on
  // mutating requests, so a missing Origin is rejected unless the caller is a
  // non-browser API client carrying a Bearer token.
  app.use((req, res, next) => {
    if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
      if (!req.headers.origin) {
        if (!req.headers.authorization?.startsWith("Bearer ")) {
          return res.status(403).json({ error: "Missing Origin header" });
        }
        return next();
      }
      const origin = `${req.protocol}://${req.get("host")}`;
      if (req.headers.origin !== origin) return res.status(403).json({ error: "Cross-origin request blocked" });
    }
    next();
  });

  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ limit: "1mb", extended: false }));

  // Liveness/readiness probes. Registered exactly once, after the security
  // middleware and before the tRPC mount.
  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok", service: "calsync", timestamp: new Date().toISOString() });
  });

  app.get("/ready", async (_req, res) => {
    const status = integrationStatus();
    const database = await checkDatabase();
    res.status(database ? 200 : 503).json({
      status: database ? "ready" : "not_ready",
      integrations: status,
      database,
    });
  });

  // Rate limiting, registered before the tRPC mount. The general /api limiter
  // also covers the OAuth + calendar-connection routes registered below.
  app.use("/api", createRateLimiter({ windowMs: 60_000, max: 300 }));
  app.use("/api/oauth", createRateLimiter({ windowMs: 15 * 60_000, max: 20 }));
  app.use("/api/trpc/publicBooking.create", createRateLimiter({ windowMs: 60_000, max: 10 }));
  app.use("/api/trpc/publicBooking.slots", createRateLimiter({ windowMs: 60_000, max: 30 }));
  app.use("/api/trpc/publicBooking.reschedule", createRateLimiter({ windowMs: 60_000, max: 10 }));
  app.use("/api/trpc/publicBooking.cancel", createRateLimiter({ windowMs: 60_000, max: 10 }));
  // The propose endpoints issue LLM calls, so they are capped per session per
  // hour to bound cost — unauthenticated callers never pass the protected
  // procedure, and sessions are identified by their cookie when present.
  const aiSessionKey = (req: Request) =>
    req.headers.cookie
      ?.split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${COOKIE_NAME}=`))
      ?.slice(COOKIE_NAME.length + 1) || req.ip || "unknown";
  app.use("/api/trpc/aiScheduling.propose", createRateLimiter({ windowMs: 60 * 60_000, max: 20, key: aiSessionKey }));
  app.use("/api/trpc/aiScheduling.eventPropose", createRateLimiter({ windowMs: 60 * 60_000, max: 20, key: aiSessionKey }));

  // Storage proxy auth (SE-19): only public asset prefixes are served without
  // a session; every other key requires a valid session cookie. Unknown keys
  // get 404 so their existence is not revealed. Traversal safety is still
  // enforced inside the proxy's own key validation.
  app.get("/manus-storage/:key(*)", (req, res, next) => {
    const key = String(req.params.key || "");
    if (key.startsWith("brand/") || key.startsWith("public/")) return next();
    const token = req.headers.cookie
      ?.split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${COOKIE_NAME}=`))
      ?.slice(COOKIE_NAME.length + 1);
    if (verifySessionToken(token)) return next();
    return res.status(404).json({ error: "Storage object unavailable" });
  });

  registerStorageProxy(app);
  registerOAuthRoutes(app);
  registerCalendarConnectionRoutes(app);

  app.use("/api/trpc", createExpressMiddleware({ router: appRouter, createContext }));

  if (dev) {
    const { setupVite } = await import("./vite");
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  // Global error handler — must be the last middleware. Never leak the error
  // message or stack to the client.
  app.use((err: Error, req: Request, res: Response, _next: NextFunction) => {
    logger.error("unhandled error", { path: req.path, message: err.message });
    if (res.headersSent) return _next(err);
    res.status(500).json({ error: "Internal server error" });
  });

  const preferred = parseInt(process.env.PORT || "3000", 10);
  const port = await findPort(preferred);
  // Loopback by default; containerized deployments set HOST=0.0.0.0.
  const host = process.env.HOST || "127.0.0.1";
  server.listen(port, host, () => {
    logger.info(`Server running on http://${host}:${port}/`);
    // Process-level guards. Uncaught exceptions leave the process in an
    // unknown state, so log and exit; unhandled rejections are logged only.
    process.on("unhandledRejection", (reason) => {
      logger.error("unhandledRejection", {
        message: reason instanceof Error ? reason.message : String(reason),
        stack: reason instanceof Error ? reason.stack : undefined,
      });
    });
    process.on("uncaughtException", (error) => {
      logger.error("uncaughtException", { message: error.message, stack: error.stack });
      process.exit(1);
    });
    // Background jobs (calendar sync worker + reminder scheduler) only make
    // sense when a database is configured. Failure to start them is not fatal.
    if (integrationStatus().database) {
      try {
        const jobs = startBackgroundJobs();
        const shutdown = () => {
          try {
            jobs.stop();
          } catch {
            // best-effort shutdown
          }
        };
        process.once("SIGINT", shutdown);
        process.once("SIGTERM", shutdown);
      } catch (error) {
        logger.error("Background jobs failed to start; continuing without them.", {
          message: (error as Error).message,
        });
      }
    }
  });
}

startServer().catch((error) => {
  logger.error("Server failed to start", { message: (error as Error)?.message ?? String(error) });
  process.exit(1);
});
