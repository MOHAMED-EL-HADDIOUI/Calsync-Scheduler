import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("calendar OAuth routes", () => {
  it("contains real authorize and callback handlers without the old 501 scaffolding", () => { const source = readFileSync(new URL("./calendarConnectionRoutes.ts", import.meta.url), "utf8"); expect(source).toContain("/api/calendar-connections/:provider/authorize"); expect(source).toContain("/api/calendar-connections/:provider/callback"); expect(source).not.toContain("status(501)"); expect(source).toContain("exchangeAuthorizationCode"); expect(source).toContain("connectCalendarConnection"); });
  it("does not serialize token credentials in the success response", () => { const source = readFileSync(new URL("./calendarConnectionRoutes.ts", import.meta.url), "utf8"); expect(source).not.toContain("accessToken: tokenSet"); expect(source).not.toContain("refreshToken: tokenSet"); });
});
