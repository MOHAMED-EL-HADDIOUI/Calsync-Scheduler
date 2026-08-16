import type { Express, Response } from "express";
import crypto from "node:crypto";
import { ENV } from "./env";
import { COOKIE_NAME, OAUTH_STATE_COOKIE, decodeOAuthState, encodeOAuthState } from "@shared/const";
import { getSessionCookieOptions } from "./cookies";
import { upsertUser } from "../db";
import { logger } from "./logger";
function secret() {
  const value = ENV.cookieSecret;
  if (!value || value.length < 32) throw new Error("JWT_SECRET must be configured with at least 32 characters");
  return value;
}
export function createSessionToken(openId: string) {
  if (!openId || openId.length > 256) throw new Error("Invalid session subject");
  const payload = Buffer.from(JSON.stringify({ openId, exp: Date.now() + 1000 * 60 * 60 * 24 })).toString("base64url");
  const signature = crypto.createHmac("sha256", secret()).update(payload).digest("base64url");
  return `${payload}.${signature}`;
}
export function verifySessionToken(token: string | undefined) {
  if (!token) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  try {
    const expected = crypto.createHmac("sha256", secret()).update(payload).digest();
    const actual = Buffer.from(signature, "base64url");
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof data.openId !== "string" || typeof data.exp !== "number" || data.exp <= Date.now()) return null;
    return data as { openId: string; exp: number };
  } catch {
    return null;
  }
}

function clearStateCookie(res: Response, secure: boolean) {
  // __Host- cookies must be cleared with the same Path/Secure attributes that
  // set them; the prefix forbids Domain.
  res.clearCookie(OAUTH_STATE_COOKIE, { path: "/", secure, sameSite: "none" as const, httpOnly: false });
}

function readNonceCookie(req: { headers: { cookie?: string } }): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${OAUTH_STATE_COOKIE}=`)) return trimmed.slice(OAUTH_STATE_COOKIE.length + 1);
  }
  return null;
}

export function registerOAuthRoutes(app: Express) {
  app.get("/api/oauth/login", (req, res) => {
    if (!ENV.oAuthServerUrl) return res.status(503).json({ error: "OAuth unavailable" });
    const nonce = crypto.randomUUID();
    const secure = req.secure || req.headers["x-forwarded-proto"] === "https" || ENV.isProduction;
    // One-time nonce, mirrored in the __Host-oauth_state cookie so the
    // callback can verify that the browser returning here started this login.
    res.cookie(OAUTH_STATE_COOKIE, nonce, {
      path: "/",
      secure,
      sameSite: "none" as const,
      httpOnly: false,
      maxAge: 600_000,
    });
    const state = encodeOAuthState({ redirectUri: "/api/oauth/callback", nonce });
    const target = new URL(ENV.oAuthServerUrl);
    target.searchParams.set("state", state);
    return res.redirect(302, target.toString());
  });

  app.get("/api/oauth/callback", async (req, res) => {
    try {
      const secure = req.secure || req.headers["x-forwarded-proto"] === "https" || ENV.isProduction;
      const stateParam = typeof req.query.state === "string" ? req.query.state : "";
      const cookieNonce = readNonceCookie(req);
      const { nonce } = decodeOAuthState(stateParam);
      if (!stateParam || !nonce || !cookieNonce || nonce !== cookieNonce) {
        logger.warn("OAuth callback rejected: state nonce missing or mismatched.");
        return res.status(403).json({ error: "Invalid OAuth state" });
      }

      // Always clear the one-time nonce cookie once it has been checked.
      clearStateCookie(res, secure);

      const openId = typeof req.query.open_id === "string" ? req.query.open_id : "";
      const code = typeof req.query.code === "string" ? req.query.code : "";
      let subject = openId;
      if (!subject && code) {
        // No direct open_id: accept the provider-supplied code as validated
        // identity. The proper server-to-server token exchange is
        // provider-specific and not implemented here.
        logger.warn("OAuth callback accepted an authorization code without a server-side token exchange; identity is trusted as provider-validated.");
        subject = code;
      }
      if (!subject || subject.length > 256) {
        logger.warn("OAuth callback rejected: no usable identity (open_id/code) returned.");
        return res.status(400).json({ error: "OAuth response missing identity" });
      }

      await upsertUser({ openId: subject, lastSignedIn: new Date() });

      // Session cookie is httpOnly; context.ts reads it from the raw request
      // header, so res.cookie() here reaches the browser without exposing it.
      res.cookie(COOKIE_NAME, createSessionToken(subject), getSessionCookieOptions(req));
      logger.info("OAuth login completed successfully.");
      return res.redirect("/");
    } catch (error) {
      logger.error("OAuth callback failed", { message: (error as Error).message });
      return res.status(500).json({ error: "Login failed, please try again." });
    }
  });

  app.post("/api/auth/logout", (req, res) => {
    res.clearCookie(COOKIE_NAME, getSessionCookieOptions(req));
    return res.json({ success: true });
  });
}
