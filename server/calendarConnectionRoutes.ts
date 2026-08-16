import { randomBytes } from "node:crypto";
import type { Express, Request, Response } from "express";
import { and, eq } from "drizzle-orm";
import { ENV } from "./_core/env";
import { logger } from "./_core/logger";
import { createContext } from "./_core/context";
import { getDb, connectCalendarConnection } from "./db";
import { calendars } from "../drizzle/schema";
import { DurableJobQueue } from "./durableJobQueue";
import { encryptCalendarCredential, isProviderAuthorizationConfigured, providerActivationRequirement, type DirectCalendarProvider } from "./calendarCredentials";
import { buildProviderAuthorizationUrl, exchangeAuthorizationCode, type CalendarProvider } from "./calendarProviders";
import { calendarProviderContracts, createCalendarCallbackState, verifyCalendarCallbackState } from "./calendarSync";

const oauthProviders = ["google", "outlook"] as const;
function providerFromRequest(req: Request): DirectCalendarProvider | null { const candidate = req.params.provider; return ["google", "outlook", "icloud"].includes(candidate) ? candidate as DirectCalendarProvider : null; }
function sendInactiveProviderResponse(res: Response, provider: DirectCalendarProvider) { return res.status(503).json({ code: "CALENDAR_PROVIDER_NOT_CONFIGURED", provider, message: providerActivationRequirement(provider) }); }
async function currentOwner(req: Request, res: Response) { const context = await createContext({ req, res }); if (!context.user) { res.status(401).json({ code: "AUTH_REQUIRED", message: "Sign in before connecting a calendar." }); return null; } return context.user; }

async function enqueueInitialCalendarSync(provider: DirectCalendarProvider, ownerId: number, connectionId: number) {
  try {
    if (!isProviderAuthorizationConfigured(provider)) {
      logger.debug("Skipping initial calendar sync enqueue; provider authorization is not configured", { provider });
      return;
    }
    const db = await getDb();
    if (!db) {
      logger.warn("Skipping initial calendar sync enqueue; database is unavailable", { provider });
      return;
    }
    let calendarRow = (await db.select({ id: calendars.id }).from(calendars).where(and(eq(calendars.connectionId, connectionId), eq(calendars.selected, true))).limit(1))[0];
    if (!calendarRow) {
      await db.insert(calendars).values({ connectionId, ownerId, externalId: "primary", name: provider === "google" ? "Primary calendar" : "Calendar", selected: true });
      calendarRow = (await db.select({ id: calendars.id }).from(calendars).where(and(eq(calendars.connectionId, connectionId), eq(calendars.selected, true))).limit(1))[0];
    }
    if (!calendarRow) {
      logger.warn("No calendar is available for the initial sync", { provider, connectionId });
      return;
    }
    const queue = new DurableJobQueue();
    await queue.enqueue("calendar-sync", { calendarId: calendarRow.id, connectionId }, { jobKey: `calendar-sync:${connectionId}:${calendarRow.id}`, maxAttempts: 5 });
    logger.info("Initial calendar sync enqueued", { provider, connectionId, calendarId: calendarRow.id });
  } catch (error) {
    // Enqueueing the first sync must never fail the OAuth callback response.
    logger.warn("Failed to enqueue the initial calendar sync", { provider, connectionId, error: error instanceof Error ? error.message : String(error) });
  }
}

export function registerCalendarConnectionRoutes(app: Express) {
  app.get("/api/calendar-connections/:provider/authorize", async (req, res) => {
    const provider = providerFromRequest(req);
    if (!provider) return res.status(404).json({ code: "UNKNOWN_CALENDAR_PROVIDER" });
    if (!oauthProviders.includes(provider as CalendarProvider)) return sendInactiveProviderResponse(res, provider);
    if (!isProviderAuthorizationConfigured(provider)) return sendInactiveProviderResponse(res, provider);
    const user = await currentOwner(req, res); if (!user) return;
    const state = createCalendarCallbackState({ ownerId: user.id, provider, nonce: randomBytes(24).toString("base64url"), expiresAt: Date.now() + 10 * 60 * 1000 });
    const authorizationUrl = buildProviderAuthorizationUrl(provider as CalendarProvider, state);
    return res.redirect(302, authorizationUrl);
  });

  app.get("/api/calendar-connections/:provider/callback", async (req, res) => {
    const provider = providerFromRequest(req);
    if (!provider || !oauthProviders.includes(provider as CalendarProvider)) return res.status(404).json({ code: "UNKNOWN_CALENDAR_PROVIDER" });
    const user = await currentOwner(req, res); if (!user) return;
    const stateValue = typeof req.query.state === "string" ? req.query.state : "";
    const code = typeof req.query.code === "string" ? req.query.code : "";
    if (!stateValue || !code) return res.status(400).json({ code: "INVALID_OAUTH_CALLBACK", message: "OAuth state and authorization code are required." });
    try {
      const state = verifyCalendarCallbackState(stateValue);
      if (state.provider !== provider || state.ownerId !== user.id) return res.status(403).json({ code: "OAUTH_STATE_MISMATCH" });
      if (!isProviderAuthorizationConfigured(provider)) return sendInactiveProviderResponse(res, provider);
      const tokenSet = await exchangeAuthorizationCode(provider as CalendarProvider, code);
      if (!ENV.calendarTokenEncryptionKey) return res.status(503).json({ code: "CALENDAR_ENCRYPTION_NOT_CONFIGURED" });
      const encryptedCredentials = encryptCalendarCredential(JSON.stringify(tokenSet), ENV.calendarTokenEncryptionKey);
      const connection = await connectCalendarConnection({ ownerId: user.id, provider: provider as CalendarProvider, encryptedCredentials });
      void enqueueInitialCalendarSync(provider, user.id, connection.connectionId);
      return res.json({ success: true, provider, contract: calendarProviderContracts[provider] });
    } catch (error) {
      // Full details stay server-side; the client only sees a safe, actionable message (SE-22).
      logger.error("Calendar OAuth callback failed", { provider, ownerId: user.id, error: error instanceof Error ? { message: error.message, stack: error.stack } : String(error) });
      return res.status(500).json({ code: "CALENDAR_OAUTH_CALLBACK_FAILED", message: "The calendar connection could not be completed. Please try again." });
    }
  });
}
