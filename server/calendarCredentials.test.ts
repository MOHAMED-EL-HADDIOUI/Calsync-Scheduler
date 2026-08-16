import { describe, expect, it } from "vitest";
import { decryptCalendarCredential, encryptCalendarCredential } from "./calendarCredentials";

describe("calendar credential encryption", () => {
  const testKey = "this-is-a-test-only-calendar-encryption-key-2026";

  it("round-trips a provider refresh token using authenticated encryption", () => {
    const encrypted = encryptCalendarCredential("refresh-token-value", testKey);
    expect(encrypted).not.toContain("refresh-token-value");
    expect(decryptCalendarCredential(encrypted, testKey)).toBe("refresh-token-value");
  });

  it("rejects malformed encrypted payloads", () => {
    expect(() => decryptCalendarCredential("not-a-valid-payload", testKey)).toThrow("Invalid encrypted calendar credential payload");
  });
});
