import { describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";

vi.mock("./db", () => ({
  getPublicBookingPage: vi.fn().mockResolvedValue({ slug: "cal-test", ownerName: "CalSync Studio", appointmentTypes: [] }),
  listPublicBookingSlots: vi.fn().mockResolvedValue([]),
  createPublicBooking: vi.fn().mockResolvedValue({ appointmentId: 91, clientId: 14 }),
  getPublicBookingManagement: vi.fn().mockResolvedValue({ appointment: { id: 91, title: "Discovery call" } }),
  reschedulePublicBooking: vi.fn().mockResolvedValue({ success: true, startAt: 1_786_000_000_000 }),
  cancelPublicBooking: vi.fn().mockResolvedValue({ success: true }),
}));

import { appRouter } from "./routers";

function createAnonymousContext(): TrpcContext {
  return {
    user: null,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: { clearCookie: () => undefined } as TrpcContext["res"],
  };
}

describe("public booking router", () => {
  it("shows a booking page to a client without workspace authentication", async () => {
    const caller = appRouter.createCaller(createAnonymousContext());
    await expect(caller.publicBooking.page({ slug: "cal-test" })).resolves.toEqual({ page: { slug: "cal-test", ownerName: "CalSync Studio", appointmentTypes: [] } });
  });

  it("accepts a valid unauthenticated client booking and rejects invalid contact details", async () => {
    const caller = appRouter.createCaller(createAnonymousContext());
    await expect(caller.publicBooking.create({ slug: "cal-test", appointmentTypeId: 2, startAt: 1_786_000_000_000, clientName: "Avery Lane", clientEmail: "avery@example.com" })).resolves.toEqual({ appointmentId: 91, clientId: 14 });
    await expect(caller.publicBooking.create({ slug: "cal-test", appointmentTypeId: 2, startAt: 1_786_000_000_000, clientName: "Avery Lane", clientEmail: "not-an-email" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.publicBooking.create({ slug: "cal-test", appointmentTypeId: 2, startAt: 1_786_000_000_000, clientName: "Avery Lane", clientEmail: "avery@example.com", smsConsent: true })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.publicBooking.create({ slug: "cal-test", appointmentTypeId: 2, startAt: 1_786_000_000_000, clientName: "Avery Lane", clientEmail: "avery@example.com", clientPhone: "555-0102", smsConsent: true })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("allows a tokenized management lookup while rejecting undersized tokens", async () => {
    const caller = appRouter.createCaller(createAnonymousContext());
    await expect(caller.publicBooking.manage({ token: "a".repeat(32) })).resolves.toEqual({ booking: { appointment: { id: 91, title: "Discovery call" } } });
    await expect(caller.publicBooking.manage({ token: "short-token" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("allows token-authorized rescheduling and cancellation while rejecting undersized tokens", async () => {
    const caller = appRouter.createCaller(createAnonymousContext());
    const token = "b".repeat(32);
    await expect(caller.publicBooking.reschedule({ token, startAt: 1_786_000_000_000 })).resolves.toEqual({ success: true, startAt: 1_786_000_000_000 });
    await expect(caller.publicBooking.cancel({ token })).resolves.toEqual({ success: true });
    await expect(caller.publicBooking.cancel({ token: "bad" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
