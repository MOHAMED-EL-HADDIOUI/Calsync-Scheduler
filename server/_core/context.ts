import type { Request, Response } from "express";
import type { User } from "../../drizzle/schema";
import { COOKIE_NAME } from "@shared/const";
import { getUserByOpenId } from "../db";
import { verifySessionToken } from "./oauth";
export type TrpcContext = { req: Request; res: Response; user: User | null };
function readCookie(header: string | undefined, name: string) {
  const raw = header?.split(";").map((x) => x.trim()).find((x) => x.startsWith(`${name}=`))?.slice(name.length + 1);
  if (!raw) return undefined;
  try {
    // Cookie values are percent-encoded by res.cookie; decoding is required
    // before signature verification or tokens with encoded characters fail.
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

// Short-lived per-request cache so a burst of concurrent tRPC calls in one
// page load does not fan out into N identical user lookups.
const userCache = new Map<string, { user: User | null; expiresAt: number }>();
const USER_CACHE_TTL_MS = 10_000;

async function resolveUser(openId: string): Promise<User | null> {
  const cached = userCache.get(openId);
  if (cached && cached.expiresAt > Date.now()) return cached.user;
  const user = (await getUserByOpenId(openId)) ?? null;
  if (userCache.size > 500) userCache.clear();
  userCache.set(openId, { user, expiresAt: Date.now() + USER_CACHE_TTL_MS });
  return user;
}

export async function createContext(opts: { req: Request; res: Response }): Promise<TrpcContext> {
  const bearer = opts.req.headers.authorization?.startsWith("Bearer ") ? opts.req.headers.authorization.slice(7) : undefined;
  const token = bearer ?? readCookie(opts.req.headers.cookie, COOKIE_NAME);
  const session = verifySessionToken(token);
  const user = session ? await resolveUser(session.openId) : null;
  return { req: opts.req, res: opts.res, user };
}
