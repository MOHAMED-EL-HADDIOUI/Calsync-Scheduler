import { afterEach, describe, expect, it } from "vitest";
import { buildProviderAuthorizationUrl } from "./calendarProviders";

const original = { google: process.env.GOOGLE_CLIENT_ID, microsoft: process.env.MICROSOFT_CLIENT_ID, oauth: process.env.OAUTH_SERVER_URL };
afterEach(() => { for (const [key, value] of Object.entries({ GOOGLE_CLIENT_ID: original.google, MICROSOFT_CLIENT_ID: original.microsoft, OAUTH_SERVER_URL: original.oauth })) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });

describe("calendar provider OAuth", () => {
  it("builds a Google authorization URL with signed state and offline access", () => { process.env.GOOGLE_CLIENT_ID = "google-client"; process.env.OAUTH_SERVER_URL = "http://localhost:3000"; const url = new URL(buildProviderAuthorizationUrl("google", "signed-state")); expect(url.origin).toBe("https://accounts.google.com"); expect(url.searchParams.get("client_id")).toBe("google-client"); expect(url.searchParams.get("state")).toBe("signed-state"); expect(url.searchParams.get("access_type")).toBe("offline"); expect(url.searchParams.get("response_type")).toBe("code"); });
  it("builds a Microsoft authorization URL with offline calendar scope", () => { process.env.MICROSOFT_CLIENT_ID = "microsoft-client"; process.env.OAUTH_SERVER_URL = "http://localhost:3000"; const url = new URL(buildProviderAuthorizationUrl("outlook", "signed-state")); expect(url.hostname).toBe("login.microsoftonline.com"); expect(url.searchParams.get("client_id")).toBe("microsoft-client"); expect(url.searchParams.get("scope")).toContain("Calendars.Read"); expect(url.searchParams.get("state")).toBe("signed-state"); });
});
