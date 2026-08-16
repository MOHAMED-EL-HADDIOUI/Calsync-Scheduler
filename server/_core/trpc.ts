import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import { logger } from "./logger";

const t = initTRPC.context<TrpcContext>().create({ transformer: superjson });

// Logs every failed tRPC call so router errors are visible in one place.
// Applied as the base of both public and protected procedures so every route
// is covered without touching the routers.
const errorLogger = t.middleware(async ({ path, next }) => {
  const result = await next();
  if (!result.ok) {
    logger.error("trpc error", { path, code: result.error.code, message: result.error.message });
  }
  return result;
});

export const router = t.router;
export const publicProcedure = t.procedure.use(errorLogger);
export const protectedProcedure = t.procedure.use(errorLogger).use(({ ctx, next }) => {
  if (!ctx.user) throw new TRPCError({ code: "UNAUTHORIZED", message: "Please login (10001)" });
  return next({ ctx: { ...ctx, user: ctx.user } });
});
