import { describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";

const { saveNotificationTemplate } = vi.hoisted(() => ({
  saveNotificationTemplate: vi.fn().mockResolvedValue({ success: true }),
}));
vi.mock("./db", () => ({ saveNotificationTemplate }));

import { appRouter } from "./routers";

function createAnonymousContext(): TrpcContext {
  return {
    user: null,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: { clearCookie: () => undefined } as TrpcContext["res"],
  };
}

function createOwnerContext(): TrpcContext {
  return {
    user: {
      id: 1,
      openId: "owner-1",
      email: "owner@example.com",
      name: "Owner",
      loginMethod: "manus",
      role: "user",
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    },
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: { clearCookie: () => undefined } as TrpcContext["res"],
  };
}

describe("notification settings router", () => {
  it("keeps owner notification templates unavailable to anonymous callers", async () => {
    const caller = appRouter.createCaller(createAnonymousContext());
    await expect(caller.notificationSettings.get()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller.notificationSettings.save({
      emailSubject: "Your booking is confirmed",
      emailBody: "Hello {{clientName}}, manage your booking at {{manageUrl}}.",
      smsBody: "Hello {{clientName}}, manage: {{manageUrl}}",
    })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("allows an authenticated owner to save validated confirmation template copy", async () => {
    const caller = appRouter.createCaller(createOwnerContext());
    await expect(caller.notificationSettings.save({
      emailSubject: "Confirmed: {{appointmentType}}",
      emailBody: "Hi {{clientName}}, manage here: {{manageUrl}}",
      smsBody: "Manage here: {{manageUrl}}",
    })).resolves.toEqual({ success: true });
    expect(saveNotificationTemplate).toHaveBeenCalledWith({
      ownerId: 1,
      emailSubject: "Confirmed: {{appointmentType}}",
      emailBody: "Hi {{clientName}}, manage here: {{manageUrl}}",
      smsBody: "Manage here: {{manageUrl}}",
    });
  });
});
