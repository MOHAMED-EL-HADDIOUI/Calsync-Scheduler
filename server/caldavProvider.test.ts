import { describe, expect, it, vi, afterEach } from "vitest";
import dns from "node:dns/promises";
import { CalDavCalendarProvider, caldavDeleteEvent } from "./caldavProvider";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function stubDns(addresses: Array<{ address: string; family: number }>) {
  vi.spyOn(dns, "lookup").mockImplementation((() => Promise.resolve(addresses)) as unknown as typeof dns.lookup);
}

describe("CalDavCalendarProvider", () => {
  it("discovers calendars and reads iCalendar events through PROPFIND and REPORT", async () => {
    stubDns([{ address: "203.0.113.10", family: 4 }]);
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response("<d:multistatus xmlns:d=\"DAV:\"><d:response><d:href>/calendars/work/</d:href><d:propstat><d:prop><d:displayname>Work</d:displayname></d:prop></d:propstat></d:response></d:multistatus>", { status: 207 })).mockResolvedValueOnce(new Response("BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:event-1\r\nDTSTART:20260814T100000Z\r\nDTEND:20260814T110000Z\r\nSUMMARY:Planning\r\nEND:VEVENT\r\nEND:VCALENDAR", { status: 207 }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new CalDavCalendarProvider({ serverUrl: "https://caldav.example.test", username: "user@example.test", appPassword: "app-password", calendarUrl: "https://caldav.example.test/calendars/work/" });
    await expect(provider.discoverCalendars()).resolves.toEqual([{ href: "/calendars/work/", displayName: "Work" }]);
    const result = await provider.incrementalSync({});
    expect(result.requiresFullSync).toBe(true);
    expect(result.events[0]).toMatchObject({ externalId: "event-1", title: "Planning", cancelled: false });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects an insecure server URL", () => { expect(() => new CalDavCalendarProvider({ serverUrl: "file:///tmp", username: "u", appPassword: "p" })).toThrow("http or https"); });
});

describe("CalDAV SSRF guard (SE-32)", () => {
  const credentials = { serverUrl: "https://caldav.internal.example", username: "user@example.test", appPassword: "app-password" };

  it("blocks requests to hosts that resolve to private network ranges", async () => {
    stubDns([{ address: "10.0.0.5", family: 4 }]);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const provider = new CalDavCalendarProvider(credentials);
    await expect(provider.discoverCalendars()).rejects.toThrow("private or internal network");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("blocks IPv6 unique-local and link-local resolutions", async () => {
    stubDns([{ address: "fd12:3456::1", family: 6 }]);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const provider = new CalDavCalendarProvider(credentials);
    await expect(provider.incrementalSync({})).rejects.toThrow("private or internal network");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects non-localhost http URLs before any network access", async () => {
    const lookupSpy = vi.spyOn(dns, "lookup");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const provider = new CalDavCalendarProvider({ serverUrl: "http://caldav.example.test", username: "u", appPassword: "p" });
    await expect(provider.discoverCalendars()).rejects.toThrow("must use https://");
    expect(lookupSpy).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("applies the guard to direct DELETE requests that bypass the main request path", async () => {
    stubDns([{ address: "192.168.1.4", family: 4 }]);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(caldavDeleteEvent(credentials, "https://caldav.internal.example/calendars/work/", "event-1")).rejects.toThrow("private or internal network");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("allows literal localhost over http for local test servers", async () => {
    stubDns([{ address: "127.0.0.1", family: 4 }]);
    const fetchMock = vi.fn().mockResolvedValue(new Response("<d:multistatus xmlns:d=\"DAV:\"></d:multistatus>", { status: 207 }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new CalDavCalendarProvider({ serverUrl: "http://localhost:8080", username: "u", appPassword: "p" });
    await expect(provider.discoverCalendars()).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("fails closed when the host cannot be resolved", async () => {
    vi.spyOn(dns, "lookup").mockImplementation((() => Promise.reject(new Error("ENOTFOUND"))) as unknown as typeof dns.lookup);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const provider = new CalDavCalendarProvider(credentials);
    await expect(provider.discoverCalendars()).rejects.toThrow("could not be resolved");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
