import dns from "node:dns/promises";
import { isIP } from "node:net";
import type { CalendarSyncAdapter, IncrementalSyncCheckpoint, IncrementalSyncResult, NormalizedCalendarEvent } from "./calendarSync";
export type CalDavCredentials = { serverUrl: string; username: string; appPassword: string; calendarUrl?: string };
export type CalDavCalendar = { href: string; displayName: string; timezone?: string };
const CALDAV_BLOCKED_TARGET_MESSAGE = "The CalDAV server address is not allowed because it points to a private or internal network range.";
function xmlValue(xml: string, tag: string) { const m = xml.match(new RegExp("<(?:[A-Za-z0-9_-]+:)?" + tag + "[^>]*>([\\s\\S]*?)</", "i")); return m ? m[1].replace(/<[^>]+>/g, "").trim() : ""; }
function icalValue(part: string, name: string) { const normalized = part.replace(/\\r\\n/g, "\n").replace(/\\n/g, "\n"); const line = normalized.split(/\r?\n/).find((x) => x.toUpperCase().startsWith(name + ":") || x.toUpperCase().startsWith(name + ";")); return line ? line.slice(line.indexOf(":") + 1).trim() : ""; }
function parseDate(value: string) { const m = value.match(/^(\d{4})(\d{2})(\d{2})(?:T)?(\d{2})(\d{2})(\d{2})Z?$/); if (!m) { if (/^\d{8}$/.test(value)) return Date.parse(value.slice(0,4)+"-"+value.slice(4,6)+"-"+value.slice(6,8)+"T00:00:00Z"); return Number.NaN; } return Date.parse(m[1]+"-"+m[2]+"-"+m[3]+"T"+m[4]+":"+m[5]+":"+m[6]+"Z"); }
function parseIcal(body: string): NormalizedCalendarEvent[] { return body.split(/BEGIN:VEVENT/i).slice(1).map((x) => x.split(/END:VEVENT/i)[0]).map((part) => { const id = icalValue(part, "UID"); const start = icalValue(part, "DTSTART"); const end = icalValue(part, "DTEND"); return { externalId: id, title: (icalValue(part, "SUMMARY") || "Untitled").replace(/\\,/g, ",").replace(/\\;/g, ";"), startsAt: parseDate(start), endsAt: parseDate(end), cancelled: /STATUS:CANCELLED/i.test(part), updatedAt: parseDate(icalValue(part, "LAST-MODIFIED")) || undefined }; }).filter((x) => x.externalId && Number.isFinite(x.startsAt) && Number.isFinite(x.endsAt)); }
function isPrivateIpv4(address: string): boolean { const parts = address.split(".").map(Number); if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false; const [a, b] = parts; return a === 0 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a === 127 || (a === 169 && b === 254); }
function isLoopbackAddress(address: string): boolean { const lower = address.toLowerCase(); return lower === "127.0.0.1" || lower === "::1"; }
function isPrivateAddress(address: string, family: number): boolean {
  if (family === 6) {
    const lower = address.toLowerCase();
    if (lower === "::1" || lower === "::") return true;
    if (/^f[cd][0-9a-f]{2}:/.test(lower)) return true; // fc00::/7 unique-local
    if (/^fe[89ab][0-9a-f]:/.test(lower)) return true; // fe80::/10 link-local
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); // IPv4-mapped IPv6
    if (mapped) return isPrivateIpv4(mapped[1]);
    return false;
  }
  return isPrivateIpv4(address);
}
function isLoopbackHost(hostname: string): boolean { const lower = hostname.toLowerCase(); return lower === "localhost" || lower === "127.0.0.1" || lower === "::1" || lower.endsWith(".localhost"); }
/**
 * SE-32 SSRF guard: CalDAV URLs must be https (http only for literal localhost so local test
 * servers keep working), and every resolved address must be outside private/link-local/loopback
 * ranges. Runs before every outbound CalDAV request.
 */
async function assertSafeCaldavUrl(rawUrl: string): Promise<void> {
  let url: URL;
  try { url = new URL(rawUrl); } catch { throw new Error("The CalDAV server URL is not a valid URL."); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("The CalDAV server URL must use https://.");
  const allowLoopback = url.protocol === "http:" && isLoopbackHost(url.hostname);
  if (url.protocol === "http:" && !allowLoopback) throw new Error("The CalDAV server URL must use https:// (http:// is only allowed for localhost).");
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const literalFamily = isIP(hostname);
  if (literalFamily !== 0) {
    if (isPrivateAddress(hostname, literalFamily) && !(allowLoopback && isLoopbackAddress(hostname))) throw new Error(CALDAV_BLOCKED_TARGET_MESSAGE);
    return;
  }
  let addresses: Array<{ address: string; family: number }>;
  try { addresses = await dns.lookup(hostname, { all: true }); } catch { throw new Error("The CalDAV server host could not be resolved."); }
  for (const entry of addresses) {
    if (!isPrivateAddress(entry.address, entry.family)) continue;
    if (allowLoopback && isLoopbackAddress(entry.address)) continue;
    throw new Error(CALDAV_BLOCKED_TARGET_MESSAGE);
  }
}
async function caldavRequest(credentials: CalDavCredentials, method: string, url: string, body?: string, headers: Record<string,string> = {}, options: { acceptableStatuses?: number[] } = {}) { await assertSafeCaldavUrl(url); const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 15000); try { const response = await fetch(url, { method, body, headers: { Authorization: "Basic " + Buffer.from(credentials.username + ":" + credentials.appPassword).toString("base64"), ...headers }, signal: controller.signal }); if (!response.ok && !(options.acceptableStatuses ?? []).includes(response.status)) throw new Error("CalDAV " + method + " failed with HTTP " + response.status); return response; } finally { clearTimeout(timer); } }
export class CalDavCalendarProvider implements CalendarSyncAdapter { readonly provider = "icloud" as const; constructor(private readonly credentials: CalDavCredentials) { if (!credentials.serverUrl.startsWith("https://") && !credentials.serverUrl.startsWith("http://")) throw new Error("CalDAV server URL must use http or https"); if (credentials.calendarUrl && !credentials.calendarUrl.startsWith("https://") && !credentials.calendarUrl.startsWith("http://")) throw new Error("CalDAV calendar URL must use http or https"); }
async discoverCalendars(): Promise<CalDavCalendar[]> { const response = await caldavRequest(this.credentials, "PROPFIND", this.credentials.serverUrl, "<?xml version=\"1.0\"?><propfind xmlns=\"DAV:\"><prop><displayname/><resourcetype/></prop></propfind>", { Depth: "1", "Content-Type": "application/xml; charset=utf-8" }); const xml = await response.text(); const matches = xml.matchAll(new RegExp("<[^>]*response[^>]*>([\\s\\S]*?)<\\/[^>]*response>", "gi")); return Array.from(matches).map((m) => ({ href: xmlValue(m[1], "href"), displayName: xmlValue(m[1], "displayname") || xmlValue(m[1], "display-name") })).filter((x) => x.href); }
async incrementalSync(checkpoint: IncrementalSyncCheckpoint): Promise<IncrementalSyncResult> { const calendarUrl = this.credentials.calendarUrl || this.credentials.serverUrl; const body = "<?xml version=\"1.0\"?><calendar-query xmlns=\"urn:ietf:params:xml:ns:caldav\"><prop><getetag/><calendar-data/></prop><filter><comp-filter name=\"VCALENDAR\"><comp-filter name=\"VEVENT\"/></comp-filter></filter></calendar-query>"; const response = await caldavRequest(this.credentials, "REPORT", calendarUrl, body, { Depth: "1", "Content-Type": "application/xml; charset=utf-8" }); return { events: parseIcal(await response.text()), nextCursor: new Date().toISOString(), requiresFullSync: !checkpoint.cursor }; }
}
export async function caldavWriteEvent(credentials: CalDavCredentials, calendarUrl: string, uid: string, icalendar: string, etag?: string) { const url = new URL(uid + ".ics", calendarUrl).toString(); const response = await caldavRequest(credentials, "PUT", url, icalendar, { "Content-Type": "text/calendar; charset=utf-8", ...(etag ? { "If-Match": etag } : { "If-None-Match": "*" }) }); return { etag: response.headers.get("etag") }; }
export async function caldavDeleteEvent(credentials: CalDavCredentials, calendarUrl: string, uid: string, etag?: string) { const url = new URL(uid + ".ics", calendarUrl).toString(); await caldavRequest(credentials, "DELETE", url, undefined, etag ? { "If-Match": etag } : {}, { acceptableStatuses: [404] }); return { deleted: true }; }
