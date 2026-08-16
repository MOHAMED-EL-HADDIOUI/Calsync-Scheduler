import { describe, expect, it } from "vitest";
import { buildPushPayload, getPushDeliveryPlan } from "./pushNotifications";

describe("browser push notification adapter", () => {
  it("keeps push delivery pending until all VAPID values are configured", () => {
    const plan = getPushDeliveryPlan({ publicKey: "public", privateKey: "private" });
    expect(plan.configured).toBe(false);
    expect(plan.publicKey).toBeNull();
    expect(plan.message).toContain("pending VAPID configuration");
  });

  it("exposes only the public VAPID value after complete configuration", () => {
    const plan = getPushDeliveryPlan({ publicKey: "public", privateKey: "private", subject: "mailto:alerts@example.com" });
    expect(plan.configured).toBe(true);
    expect(plan.publicKey).toBe("public");
    expect(plan.message).toContain("ready");
  });

  it("serializes browser-safe booking payloads with a workspace fallback URL", () => {
    expect(JSON.parse(buildPushPayload({ title: "New booking", body: "Sam booked a consultation." }))).toEqual({
      title: "New booking",
      body: "Sam booked a consultation.",
      url: "/",
    });
  });
});
