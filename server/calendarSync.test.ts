import { describe, expect, it } from "vitest";
import { assertProviderActivationReady, createCalendarCallbackState, verifyCalendarCallbackState } from "./calendarSync";

describe("calendar sync safeguards", () => {
  const secret = "this-is-a-test-only-calendar-oauth-state-secret-key";

  it("signs and verifies an expiring workspace-bound OAuth callback state", () => {
    const state = createCalendarCallbackState({ ownerId: 42, provider: "google", nonce: "nonce-123", expiresAt: Date.now() + 60_000 }, secret);
    expect(verifyCalendarCallbackState(state, secret)).toMatchObject({ ownerId: 42, provider: "google", nonce: "nonce-123" });
  });

  it("rejects a tampered OAuth callback state", () => {
    const state = createCalendarCallbackState({ ownerId: 42, provider: "outlook", nonce: "nonce-456", expiresAt: Date.now() + 60_000 }, secret);
    expect(() => verifyCalendarCallbackState(`${state}x`, secret)).toThrow("Calendar callback state signature is invalid");
  });

  it("keeps provider activation disabled until live credentials are configured", () => {
    expect(() => assertProviderActivationReady("google")).toThrow("GOOGLE_CLIENT_ID");
  });
});
