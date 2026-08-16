import type { Request } from "express";
export function getSessionCookieOptions(req?: Pick<Request, "protocol" | "headers">) {
  const forwarded = req?.headers?.["x-forwarded-proto"];
  const secure = process.env.NODE_ENV === "production" || req?.protocol === "https" || forwarded === "https";
  // maxAge matches the 24h session-token TTL inside createSessionToken — a
  // longer cookie lifetime would just carry an expired (invalid) token.
  return { httpOnly: true, secure, sameSite: "lax" as const, path: "/", maxAge: 1000 * 60 * 60 * 24 };
}
