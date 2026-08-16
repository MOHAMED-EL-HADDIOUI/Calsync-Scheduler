import { describe, expect, it } from "vitest";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";

function createAnonymousContext(): TrpcContext {
  return {
    user: null,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: { clearCookie: () => undefined } as TrpcContext["res"],
  };
}

describe("schedule router access control", () => {
  it("returns an empty calendar for an anonymous visitor", async () => {
    const caller = appRouter.createCaller(createAnonymousContext());
    await expect(caller.schedule.list({ startAt: 0, endAt: 86_400_000 })).resolves.toEqual({ appointments: [] });
  });

  it("requires authentication before an appointment can be created", async () => {
    const caller = appRouter.createCaller(createAnonymousContext());
    await expect(caller.schedule.create({ title: "New booking", accent: "forest", startAt: 86_400_000, endAt: 86_430_000 })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("requires authentication before a recurring occurrence can be edited independently", async () => {
    const caller = appRouter.createCaller(createAnonymousContext());
    await expect(caller.schedule.editRecurringInstance({ appointmentId: 1, startAt: 86_400_000, endAt: 86_430_000 })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("requires authentication before exposing calendar connection data", async () => {
    const caller = appRouter.createCaller(createAnonymousContext());
    await expect(caller.calendarConnections.list()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("requires authentication before changing calendar sync preferences", async () => {
    const caller = appRouter.createCaller(createAnonymousContext());
    await expect(caller.calendarConnections.setSyncEnabled({ provider: "google", syncEnabled: true })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("requires authentication before drafting an AI scheduling proposal", async () => {
    const caller = appRouter.createCaller(createAnonymousContext());
    await expect(caller.aiScheduling.propose({ instruction: "Create a 45 minute discovery call." })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("requires authentication before applying an AI scheduling proposal", async () => {
    const caller = appRouter.createCaller(createAnonymousContext());
    await expect(caller.aiScheduling.applyProposal({
      appointmentType: { name: "Discovery call", durationMinutes: 45, bufferMinutes: 15, color: "forest" },
      availability: null,
      needsClarification: false,
    })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});
