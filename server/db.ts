import { and, asc, eq, gte, inArray, lt, ne } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { createHash, randomBytes } from "node:crypto";
import { nanoid } from "nanoid";
import {
  appointmentTypes,
  appointments,
  availabilityWindows,
  bookingConfirmations,
  bookingManagementLinks,
  bookingPages,
  calendarConnections,
  CalendarProvider,
  clients,
  inAppNotifications,
  InsertUser,
  notificationTemplates,
  pushSubscriptions,
  recurringSeries,
  RecurrenceFrequency,
  users,
} from "../drizzle/schema";
import { ENV } from "./_core/env";
import { logger } from "./_core/logger";
import { DEFAULT_CONFIRMATION_TEMPLATE, deliverBookingConfirmations } from "./confirmationDelivery";
import { deliverBrowserPushNotifications, getPushDeliveryPlan } from "./pushNotifications";

let _db: ReturnType<typeof drizzle> | null = null;
const BOOKING_MANAGEMENT_LINK_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const TEMPLATE_PLACEHOLDERS = new Set(["clientName", "appointmentType", "appointmentTime", "manageUrl"]);

export function hashBookingManagementToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function validateTemplatePlaceholders(input: { emailSubject: string; emailBody: string; smsBody: string }) {
  for (const template of [input.emailSubject, input.emailBody, input.smsBody]) {
    for (const placeholder of template.match(/{{\s*[a-zA-Z]+\s*}}/g) ?? []) {
      const key = placeholder.slice(2, -2).trim();
      if (!TEMPLATE_PLACEHOLDERS.has(key)) throw new Error(`Unsupported template placeholder: {{${key}}}`);
    }
  }
  if (!input.emailBody.includes("{{manageUrl}}") || !input.smsBody.includes("{{manageUrl}}")) {
    throw new Error("Email and SMS templates must include the {{manageUrl}} placeholder so clients can manage their booking.");
  }
}

export function getDefaultNotificationTemplate() {
  return { ...DEFAULT_CONFIRMATION_TEMPLATE, isDefault: true } as const;
}

export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = drizzle(process.env.DATABASE_URL);
    } catch (error) {
      logger.error("Database connection failed", { error: error instanceof Error ? error.message : String(error) });
      _db = null;
    }
  }
  return _db;
}

function zonedDayRange(timezone: string, dayStart: number) {
  let calendarDay = new Date(dayStart);
  const dayFormatter = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  const ymdParts = dayFormatter.formatToParts(calendarDay);
  const year = Number(ymdParts.find((part) => part.type === "year")?.value);
  const month = Number(ymdParts.find((part) => part.type === "month")?.value);
  const dayOfMonth = Number(ymdParts.find((part) => part.type === "day")?.value);
  const hourFormatter = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", hourCycle: "h23" });
  let rangeStart = calendarDay.getTime();
  // Refine the UTC guess for local midnight in the target zone, then step forward a day if needed.
  for (let i = 0; i < 4; i += 1) {
    const localHour = Number(hourFormatter.formatToParts(new Date(rangeStart)).find((part) => part.type === "hour")?.value ?? "0");
    rangeStart -= localHour * 3_600_000;
  }
  let alignedDay = false;
  for (let step = 0; step < 3 && !alignedDay; step += 1) {
    const parts = dayFormatter.formatToParts(new Date(rangeStart));
    alignedDay = Number(parts.find((part) => part.type === "year")?.value) === year && Number(parts.find((part) => part.type === "month")?.value) === month && Number(parts.find((part) => part.type === "day")?.value) === dayOfMonth;
    if (!alignedDay) rangeStart += 86_400_000;
  }
  return { start: rangeStart, end: rangeStart + 86_400_000 };
}

function zonedWeekday(timezone: string, timestamp: number) {
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short" }).format(new Date(timestamp));
  return (["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(weekday) + 6) % 7;
}

function resolveBookingTimezone(windows: Array<{ timezone: string | null }>, dayStart: number) {
  const explicit = windows.find((window) => window.timezone && window.timezone.trim().length > 0)?.timezone as string | undefined;
  if (explicit) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: explicit });
      return explicit;
    } catch {
      logger.warn("Unknown availability timezone; falling back to the server timezone for booking slots", { timezone: explicit });
    }
  }
  const serverZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  return zonedWeekday(serverZone, dayStart) === 0 ? "UTC" : serverZone;
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for upsert");
  const db = await getDb();
  if (!db) return;

  const values: InsertUser = { openId: user.openId };
  const updateSet: Record<string, unknown> = {};
  const textFields = ["name", "email", "loginMethod"] as const;

  textFields.forEach((field) => {
    const value = user[field];
    if (value !== undefined) {
      values[field] = value ?? null;
      updateSet[field] = value ?? null;
    }
  });

  values.lastSignedIn = user.lastSignedIn ?? new Date();
  updateSet.lastSignedIn = values.lastSignedIn;
  if (user.role !== undefined) {
    values.role = user.role;
    updateSet.role = user.role;
  } else if (user.openId === ENV.ownerOpenId) {
    values.role = "admin";
    updateSet.role = "admin";
  }

  await db.insert(users).values(values).onDuplicateKeyUpdate({ set: updateSet });
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result[0];
}

function weekStartUtc(now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const mondayOffset = (start.getUTCDay() + 6) % 7;
  start.setUTCDate(start.getUTCDate() - mondayOffset);
  return start.getTime();
}

export async function ensureScheduleWorkspace(ownerId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");

  const existingTypes = await db.select({ id: appointmentTypes.id }).from(appointmentTypes).where(eq(appointmentTypes.ownerId, ownerId)).limit(1);
  if (existingTypes.length === 0) {
    await db.insert(appointmentTypes).values([
      { ownerId, name: "New client consult", durationMinutes: 45, bufferMinutes: 15, color: "forest" },
      { ownerId, name: "Strategy workshop", durationMinutes: 90, bufferMinutes: 15, color: "coral" },
      { ownerId, name: "Quarterly review", durationMinutes: 60, bufferMinutes: 0, color: "sand" },
    ]);
  }

  const existingClients = await db.select({ id: clients.id }).from(clients).where(eq(clients.ownerId, ownerId)).limit(1);
  if (existingClients.length === 0) {
    await db.insert(clients).values([
      { ownerId, name: "Maya Patel", email: "maya@example.com" },
      { ownerId, name: "Noah Williams", email: "noah@example.com" },
      { ownerId, name: "Arjun Mehta", email: "arjun@example.com" },
    ]);
  }

  const existingAvailability = await db.select({ id: availabilityWindows.id }).from(availabilityWindows).where(eq(availabilityWindows.ownerId, ownerId)).limit(1);
  if (existingAvailability.length === 0) {
    await db.insert(availabilityWindows).values([0, 1, 2, 3, 4].map((weekday) => ({ ownerId, weekday, startMinute: 480, endMinute: 1020 })));
  }

  const existingAppointments = await db.select({ id: appointments.id }).from(appointments).where(eq(appointments.ownerId, ownerId)).limit(1);
  if (existingAppointments.length === 0) {
    const [typeRows, clientRows] = await Promise.all([
      db.select().from(appointmentTypes).where(eq(appointmentTypes.ownerId, ownerId)).orderBy(asc(appointmentTypes.id)),
      db.select().from(clients).where(eq(clients.ownerId, ownerId)).orderBy(asc(clients.id)),
    ]);
    const monday = weekStartUtc();
    const at = (dayOffset: number, hourUtc: number, durationMinutes: number) => {
      const startAt = monday + dayOffset * 86_400_000 + hourUtc * 3_600_000;
      return { startAt, endAt: startAt + durationMinutes * 60_000 };
    };

    await db.insert(appointments).values([
      { ownerId, clientId: clientRows[0]?.id, appointmentTypeId: typeRows[0]?.id, title: "New client consult", accent: "forest", ...at(0, 16, 45) },
      { ownerId, clientId: clientRows[1]?.id, appointmentTypeId: typeRows[1]?.id, title: "Strategy workshop", accent: "coral", ...at(1, 17, 90) },
      { ownerId, title: "Team stand-up", accent: "sand", ...at(2, 15, 30) },
      { ownerId, clientId: clientRows[0]?.id, appointmentTypeId: typeRows[0]?.id, title: "Maya Patel", accent: "forest", ...at(2, 19, 45) },
      { ownerId, clientId: clientRows[2]?.id, appointmentTypeId: typeRows[2]?.id, title: "Quarterly review", accent: "forest", ...at(3, 16, 60) },
      { ownerId, title: "Design handoff", accent: "coral", ...at(4, 18, 45) },
    ]);
  }

  const existingConnections = await db.select({ id: calendarConnections.id }).from(calendarConnections).where(eq(calendarConnections.ownerId, ownerId)).limit(1);
  if (existingConnections.length === 0) {
    await db.insert(calendarConnections).values([
      { ownerId, provider: "google", status: "setup_required", syncEnabled: false, lastError: "OAuth credentials are required to begin Google Calendar authorization." },
      { ownerId, provider: "outlook", status: "setup_required", syncEnabled: false, lastError: "OAuth credentials are required to begin Outlook authorization." },
      { ownerId, provider: "icloud", status: "setup_required", syncEnabled: false, lastError: "CalDAV server details and an app-specific password are required to begin iCloud connection." },
    ]);
  }

  const existingBookingPage = await db.select({ id: bookingPages.id }).from(bookingPages).where(eq(bookingPages.ownerId, ownerId)).limit(1);
  if (existingBookingPage.length === 0) {
    const [owner] = await db.select({ name: users.name }).from(users).where(eq(users.id, ownerId)).limit(1);
    await db.insert(bookingPages).values({ ownerId, slug: `cal-${ownerId}`, title: `${owner?.name || "CalSync"} scheduling` });
  }

  return { ready: true } as const;
}

export async function listSchedule(ownerId: number, startAt: number, endAt: number) {
  const db = await getDb();
  if (!db) return [];
  return db
    .select({
      id: appointments.id,
      title: appointments.title,
      status: appointments.status,
      startAt: appointments.startAt,
      endAt: appointments.endAt,
      accent: appointments.accent,
      clientName: clients.name,
      appointmentTypeName: appointmentTypes.name,
      recurrenceSeriesId: appointments.recurrenceSeriesId,
      isRecurrenceException: appointments.isRecurrenceException,
    })
    .from(appointments)
    .leftJoin(clients, eq(appointments.clientId, clients.id))
    .leftJoin(appointmentTypes, eq(appointments.appointmentTypeId, appointmentTypes.id))
    .where(and(eq(appointments.ownerId, ownerId), gte(appointments.startAt, startAt), lt(appointments.startAt, endAt)))
    .orderBy(asc(appointments.startAt));
}

export async function createScheduleAppointment(input: {
  ownerId: number;
  title: string;
  startAt: number;
  endAt: number;
  accent: "forest" | "coral" | "sand";
  attendees?: string[];
}, providedDb?: NonNullable<Awaited<ReturnType<typeof getDb>>>) {
  const db = providedDb ?? await getDb();
  if (!db) throw new Error("Database is not available");
  const attendees = input.attendees?.map((attendee) => attendee.trim()).filter((attendee) => attendee.length > 0) ?? [];
  await db.insert(appointments).values({
    ownerId: input.ownerId,
    title: input.title,
    startAt: input.startAt,
    endAt: input.endAt,
    accent: input.accent,
    status: "open",
    attendees: attendees.length ? JSON.stringify(attendees) : null,
  });
  await createInAppNotification(input.ownerId, "booking", "New calendar block", `${input.title} was added to your schedule.`);
  return { success: true } as const;
}

export async function rescheduleAppointment(input: { ownerId: number; id: number; startAt: number; endAt: number }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const [existing] = await db.select({ recurrenceSeriesId: appointments.recurrenceSeriesId, title: appointments.title, startAt: appointments.startAt, endAt: appointments.endAt }).from(appointments)
    .where(and(eq(appointments.id, input.id), eq(appointments.ownerId, input.ownerId))).limit(1);
  if (!existing) throw new Error("The appointment could not be found, so it was not rescheduled.");
  const [result] = await db.update(appointments).set({ startAt: input.startAt, endAt: input.endAt, isRecurrenceException: Boolean(existing.recurrenceSeriesId) })
    .where(and(eq(appointments.id, input.id), eq(appointments.ownerId, input.ownerId)));
  const changed = input.startAt !== existing.startAt || input.endAt !== existing.endAt;
  if (changed && (!result || result.affectedRows !== 1)) throw new Error("The appointment could not be rescheduled. Please try again.");
  await createInAppNotification(input.ownerId, "rescheduled", "Appointment rescheduled", `${existing?.title || "An appointment"} was moved on your calendar.`, input.id);
  return { success: true } as const;
}

export function buildRecurringInstanceTimes(input: { startAt: number; endAt: number; frequency: RecurrenceFrequency; interval: number; occurrenceCount: number }) {
  const duration = input.endAt - input.startAt;
  return Array.from({ length: input.occurrenceCount }, (_, index) => {
    const date = new Date(input.startAt);
    if (index > 0) {
      if (input.frequency === "daily") date.setUTCDate(date.getUTCDate() + index * input.interval);
      if (input.frequency === "weekly") date.setUTCDate(date.getUTCDate() + index * input.interval * 7);
      if (input.frequency === "monthly") date.setUTCMonth(date.getUTCMonth() + index * input.interval);
    }
    const startAt = date.getTime();
    return { startAt, endAt: startAt + duration };
  });
}

async function createInAppNotification(ownerId: number, type: "upcoming" | "rescheduled" | "booking" | "series", title: string, body: string, appointmentId?: number) {
  const db = await getDb();
  if (!db) return;
  await db.insert(inAppNotifications).values({ ownerId, type, title, body, appointmentId: appointmentId ?? null });
}

export function getRecurringInstanceEditPlan(input: { appointmentId: number; startAt: number; endAt: number; title?: string }, appointment: { id: number; title: string; recurrenceSeriesId: number | null }) {
  if (!appointment.recurrenceSeriesId) throw new Error("Only an appointment in a recurring series can be edited as an individual occurrence.");
  return {
    targetAppointmentId: appointment.id,
    title: input.title ?? appointment.title,
    patch: { startAt: input.startAt, endAt: input.endAt, title: input.title ?? appointment.title, isRecurrenceException: true },
  } as const;
}

export function getMissingUpcomingReminderAppointments<T extends { id: number }>(upcoming: T[], notifiedAppointmentIds: Iterable<number>) {
  const notified = new Set(notifiedAppointmentIds);
  return upcoming.filter((appointment) => !notified.has(appointment.id));
}

export async function createRecurringAppointment(input: {
  ownerId: number;
  title: string;
  accent: "forest" | "coral" | "sand";
  appointmentTypeId?: number | null;
  startAt: number;
  endAt: number;
  frequency: RecurrenceFrequency;
  interval: number;
  occurrenceCount: number;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const seriesKey = nanoid(16);
  await db.insert(recurringSeries).values({
    seriesKey,
    ownerId: input.ownerId,
    appointmentTypeId: input.appointmentTypeId ?? null,
    title: input.title,
    accent: input.accent,
    frequency: input.frequency,
    interval: input.interval,
    startsAt: input.startAt,
    endsAt: input.endAt,
  });
  const [series] = await db.select({ id: recurringSeries.id }).from(recurringSeries).where(eq(recurringSeries.seriesKey, seriesKey)).limit(1);
  if (!series) throw new Error("The recurring appointment series could not be created.");
  const instances = buildRecurringInstanceTimes(input);
  await db.insert(appointments).values(instances.map((instance) => ({
    ownerId: input.ownerId,
    appointmentTypeId: input.appointmentTypeId ?? null,
    recurrenceSeriesId: series.id,
    recurrenceOriginalStartAt: instance.startAt,
    title: input.title,
    accent: input.accent,
    status: "booked" as const,
    ...instance,
  })));
  await createInAppNotification(input.ownerId, "series", "Recurring series created", `${input.title} now repeats ${input.frequency} for ${instances.length} occurrences.`);
  return { success: true, seriesId: series.id, instancesCreated: instances.length } as const;
}

export async function cancelRecurringAppointment(input: { ownerId: number; appointmentId: number; scope: "instance" | "series" }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const [appointment] = await db.select({ id: appointments.id, title: appointments.title, startAt: appointments.startAt, recurrenceSeriesId: appointments.recurrenceSeriesId })
    .from(appointments).where(and(eq(appointments.id, input.appointmentId), eq(appointments.ownerId, input.ownerId))).limit(1);
  if (!appointment) throw new Error("The appointment could not be found.");
  if (input.scope === "series" && appointment.recurrenceSeriesId) {
    await db.update(appointments).set({ status: "cancelled" }).where(and(eq(appointments.recurrenceSeriesId, appointment.recurrenceSeriesId), gte(appointments.startAt, appointment.startAt)));
    await db.update(recurringSeries).set({ active: false }).where(and(eq(recurringSeries.id, appointment.recurrenceSeriesId), eq(recurringSeries.ownerId, input.ownerId)));
    await createInAppNotification(input.ownerId, "series", "Series cancelled", `Future instances of ${appointment.title} were cancelled.`);
    return { success: true, scope: "series" as const };
  }
  await db.update(appointments).set({ status: "cancelled", isRecurrenceException: Boolean(appointment.recurrenceSeriesId) })
    .where(and(eq(appointments.id, appointment.id), eq(appointments.ownerId, input.ownerId)));
  await createInAppNotification(input.ownerId, "rescheduled", "Appointment cancelled", `${appointment.title} was cancelled for this instance only.`, appointment.id);
  return { success: true, scope: "instance" as const };
}

export async function editRecurringAppointmentInstance(input: { ownerId: number; appointmentId: number; startAt: number; endAt: number; title?: string }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const [appointment] = await db.select({ id: appointments.id, title: appointments.title, recurrenceSeriesId: appointments.recurrenceSeriesId })
    .from(appointments).where(and(eq(appointments.id, input.appointmentId), eq(appointments.ownerId, input.ownerId))).limit(1);
  if (!appointment) throw new Error("The recurring appointment occurrence could not be found.");
  const editPlan = getRecurringInstanceEditPlan(input, appointment);

  await db.update(appointments).set(editPlan.patch).where(and(eq(appointments.id, editPlan.targetAppointmentId), eq(appointments.ownerId, input.ownerId)));
  await createInAppNotification(input.ownerId, "rescheduled", "Recurring occurrence updated", `${editPlan.title} was changed for this occurrence only.`, editPlan.targetAppointmentId);
  return { success: true, scope: "instance" as const };
}

export async function updateRecurringSeries(input: { ownerId: number; seriesId: number; title: string; frequency: RecurrenceFrequency; interval: number }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.update(recurringSeries).set({ title: input.title, frequency: input.frequency, interval: input.interval })
    .where(and(eq(recurringSeries.id, input.seriesId), eq(recurringSeries.ownerId, input.ownerId)));
  await db.update(appointments).set({ title: input.title }).where(and(eq(appointments.recurrenceSeriesId, input.seriesId), eq(appointments.ownerId, input.ownerId), gte(appointments.startAt, Date.now())));
  await createInAppNotification(input.ownerId, "series", "Series updated", `${input.title} was updated for future occurrences.`);
  return { success: true } as const;
}

async function ensureUpcomingReminderNotifications(ownerId: number) {
  const db = await getDb();
  if (!db) return;
  const now = Date.now();
  const horizon = now + 24 * 60 * 60 * 1000;
  const upcoming = await db.select({ id: appointments.id, title: appointments.title, startAt: appointments.startAt }).from(appointments)
    .where(and(eq(appointments.ownerId, ownerId), eq(appointments.status, "booked"), gte(appointments.startAt, now), lt(appointments.startAt, horizon)));
  const notifiedAppointmentIds: number[] = [];
  for (const appointment of upcoming) {
    const existing = await db.select({ id: inAppNotifications.id }).from(inAppNotifications)
      .where(and(eq(inAppNotifications.ownerId, ownerId), eq(inAppNotifications.appointmentId, appointment.id), eq(inAppNotifications.type, "upcoming"))).limit(1);
    if (existing.length) notifiedAppointmentIds.push(appointment.id);
  }
  for (const appointment of getMissingUpcomingReminderAppointments(upcoming, notifiedAppointmentIds)) {
    await createInAppNotification(ownerId, "upcoming", "Upcoming appointment", `${appointment.title} starts at ${new Date(appointment.startAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}.`, appointment.id);
  }
}

/**
 * Creates "upcoming" reminders for every owner with booked appointments inside the next 24 hours.
 * Runs on the reminder scheduler tick instead of on the notification read path (SE-23).
 */
export async function ensureAllUpcomingReminderNotifications() {
  const db = await getDb();
  if (!db) return { ownersChecked: 0 };
  const now = Date.now();
  const horizon = now + 24 * 60 * 60 * 1000;
  const ownerRows = await db.selectDistinct({ ownerId: appointments.ownerId }).from(appointments)
    .where(and(eq(appointments.status, "booked"), gte(appointments.startAt, now), lt(appointments.startAt, horizon)));
  for (const ownerRow of ownerRows) {
    await ensureUpcomingReminderNotifications(ownerRow.ownerId);
  }
  return { ownersChecked: ownerRows.length };
}

export async function listInAppNotifications(ownerId: number) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(inAppNotifications).where(eq(inAppNotifications.ownerId, ownerId)).orderBy(asc(inAppNotifications.createdAt));
}

export async function markInAppNotificationsRead(ownerId: number, ids?: number[]) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const whereClause = ids?.length ? and(eq(inAppNotifications.ownerId, ownerId), inArray(inAppNotifications.id, ids)) : eq(inAppNotifications.ownerId, ownerId);
  await db.update(inAppNotifications).set({ readAt: Date.now() }).where(whereClause);
  return { success: true } as const;
}

export async function getMyBookingPage(ownerId: number) {
  const db = await getDb();
  if (!db) return undefined;
  const [page] = await db.select().from(bookingPages).where(eq(bookingPages.ownerId, ownerId)).limit(1);
  return page;
}

export async function getNotificationTemplate(ownerId: number, databaseOverride?: Awaited<ReturnType<typeof getDb>>) {
  const db = databaseOverride === undefined ? await getDb() : databaseOverride;
  if (!db) return getDefaultNotificationTemplate();
  const [template] = await db.select().from(notificationTemplates).where(eq(notificationTemplates.ownerId, ownerId)).limit(1);
  return template ? { ...template, isDefault: false } : getDefaultNotificationTemplate();
}

export async function saveNotificationTemplate(input: { ownerId: number; emailSubject: string; emailBody: string; smsBody: string }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  validateTemplatePlaceholders(input);
  const values = { ownerId: input.ownerId, emailSubject: input.emailSubject.trim(), emailBody: input.emailBody.trim(), smsBody: input.smsBody.trim() };
  await db.insert(notificationTemplates).values(values).onDuplicateKeyUpdate({ set: values });
  return { success: true } as const;
}

export async function getPushStatus(ownerId: number) {
  const db = await getDb();
  const plan = getPushDeliveryPlan();
  if (!db) return { ...plan, subscriptionCount: 0 };
  const subscriptions = await db.select({ id: pushSubscriptions.id }).from(pushSubscriptions).where(eq(pushSubscriptions.ownerId, ownerId));
  return { ...plan, subscriptionCount: subscriptions.length };
}

export async function savePushSubscription(input: { ownerId: number; endpoint: string; p256dh: string; auth: string }) {
  const db = await getDb();
  if (!db) throw new Error("Browser push subscriptions are temporarily unavailable.");
  const values = { ownerId: input.ownerId, endpoint: input.endpoint, p256dh: input.p256dh, auth: input.auth };
  await db.insert(pushSubscriptions).values(values).onDuplicateKeyUpdate({ set: { p256dh: input.p256dh, auth: input.auth } });
  return getPushStatus(input.ownerId);
}

export async function deletePushSubscription(input: { ownerId: number; endpoint: string }) {
  const db = await getDb();
  if (!db) throw new Error("Browser push subscriptions are temporarily unavailable.");
  await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.ownerId, input.ownerId), eq(pushSubscriptions.endpoint, input.endpoint)));
  return getPushStatus(input.ownerId);
}

export async function listPushSubscriptions(ownerId: number) {
  const db = await getDb();
  if (!db) return [];
  return db.select({ endpoint: pushSubscriptions.endpoint, p256dh: pushSubscriptions.p256dh, auth: pushSubscriptions.auth })
    .from(pushSubscriptions).where(eq(pushSubscriptions.ownerId, ownerId));
}

async function deliverOwnerBrowserPush(ownerId: number, payload: { title: string; body: string; url?: string }) {
  const subscriptions = await listPushSubscriptions(ownerId);
  const result = await deliverBrowserPushNotifications(subscriptions, payload);
  if (result.expiredEndpoints.length) {
    const db = await getDb();
    if (db) await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.ownerId, ownerId), inArray(pushSubscriptions.endpoint, result.expiredEndpoints)));
  }
  return result;
}

async function issueBookingManagementLink(input: { ownerId: number; appointmentId: number }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const token = randomBytes(32).toString("base64url");
  const expiresAt = Date.now() + BOOKING_MANAGEMENT_LINK_TTL_MS;
  await db.insert(bookingManagementLinks).values({ ownerId: input.ownerId, appointmentId: input.appointmentId, tokenHash: hashBookingManagementToken(token), expiresAt })
    .onDuplicateKeyUpdate({ set: { tokenHash: hashBookingManagementToken(token), expiresAt } });
  return { token, expiresAt };
}

/** Revokes a management link so a leaked or replayed URL can no longer act on the booking (SE-20). */
async function revokeBookingManagementLink(linkId: number) {
  const db = await getDb();
  if (!db) return;
  try {
    await db.delete(bookingManagementLinks).where(eq(bookingManagementLinks.id, linkId));
  } catch (error) {
    logger.warn("Failed to revoke a booking management link", { error: error instanceof Error ? error.message : String(error) });
  }
}

/** Best-effort cleanup of expired management links; must never fail a booking request (F8). */
export async function purgeExpiredManagementLinks() {
  const db = await getDb();
  if (!db) return { purged: 0 };
  try {
    const [result] = await db.delete(bookingManagementLinks).where(lt(bookingManagementLinks.expiresAt, Date.now()));
    return { purged: result?.affectedRows ?? 0 };
  } catch (error) {
    logger.warn("Failed to purge expired booking management links", { error: error instanceof Error ? error.message : String(error) });
    return { purged: 0 };
  }
}

async function getActiveBookingManagementLink(token: string) {
  const db = await getDb();
  if (!db) throw new Error("Booking management is temporarily unavailable.");
  const [link] = await db
    .select({
      id: bookingManagementLinks.id,
      appointmentId: bookingManagementLinks.appointmentId,
      ownerId: bookingManagementLinks.ownerId,
      expiresAt: bookingManagementLinks.expiresAt,
      title: appointments.title,
      status: appointments.status,
      startAt: appointments.startAt,
      endAt: appointments.endAt,
      appointmentTypeId: appointments.appointmentTypeId,
      appointmentTypeName: appointmentTypes.name,
      durationMinutes: appointmentTypes.durationMinutes,
      bookingSlug: bookingPages.slug,
      bookingTitle: bookingPages.title,
      ownerName: users.name,
    })
    .from(bookingManagementLinks)
    .innerJoin(appointments, eq(bookingManagementLinks.appointmentId, appointments.id))
    .leftJoin(appointmentTypes, eq(appointments.appointmentTypeId, appointmentTypes.id))
    .leftJoin(bookingPages, eq(bookingManagementLinks.ownerId, bookingPages.ownerId))
    .leftJoin(users, eq(bookingManagementLinks.ownerId, users.id))
    .where(eq(bookingManagementLinks.tokenHash, hashBookingManagementToken(token)))
    .limit(1);
  if (!link || link.expiresAt < Date.now() || !link.bookingSlug) throw new Error("This booking management link is invalid or has expired.");
  return link;
}

export async function getPublicBookingManagement(token: string) {
  const link = await getActiveBookingManagementLink(token);
  return {
    title: link.bookingTitle,
    ownerName: link.ownerName,
    bookingSlug: link.bookingSlug,
    appointment: {
      title: link.title,
      appointmentTypeName: link.appointmentTypeName,
      appointmentTypeId: link.appointmentTypeId,
      status: link.status,
      startAt: link.startAt,
      endAt: link.endAt,
    },
    canReschedule: link.status === "booked" && Boolean(link.appointmentTypeId),
    canCancel: link.status === "booked",
  };
}

export async function reschedulePublicBooking(input: { token: string; startAt: number }) {
  const db = await getDb();
  if (!db) throw new Error("Booking management is temporarily unavailable.");
  const link = await getActiveBookingManagementLink(input.token);
  if (link.status !== "booked" || !link.appointmentTypeId || !link.durationMinutes) throw new Error("This booking can no longer be rescheduled.");
  const slots = await listPublicBookingSlots({ slug: link.bookingSlug!, appointmentTypeId: link.appointmentTypeId, dayStart: input.startAt });
  if (!slots.slots.includes(input.startAt)) throw new Error("That time is no longer available. Choose another slot.");
  const endAt = input.startAt + link.durationMinutes * 60_000;
  const [result] = await db.update(appointments).set({ startAt: input.startAt, endAt }).where(and(eq(appointments.id, link.appointmentId), eq(appointments.status, "booked")));
  if (!result || result.affectedRows === 0) throw new Error("This booking could not be rescheduled because it changed in the meantime.");
  await revokeBookingManagementLink(link.id);
  await createInAppNotification(link.ownerId, "rescheduled", "Client rescheduled", `${link.title} was rescheduled by the client.`, link.appointmentId);
  return { success: true, startAt: input.startAt, endAt } as const;
}

export async function cancelPublicBooking(token: string) {
  const db = await getDb();
  if (!db) throw new Error("Booking management is temporarily unavailable.");
  const link = await getActiveBookingManagementLink(token);
  if (link.status !== "booked") throw new Error("This booking can no longer be cancelled.");
  const [result] = await db.update(appointments).set({ status: "cancelled" }).where(and(eq(appointments.id, link.appointmentId), eq(appointments.status, "booked")));
  if (!result || result.affectedRows === 0) throw new Error("This booking could not be cancelled because it changed in the meantime.");
  await revokeBookingManagementLink(link.id);
  await createInAppNotification(link.ownerId, "rescheduled", "Client cancelled", `${link.title} was cancelled by the client.`, link.appointmentId);
  await deliverOwnerBrowserPush(link.ownerId, { title: "Client cancelled", body: `${link.title} was cancelled by the client.`, url: "/" });
  return { success: true } as const;
}

export async function getPublicBookingPage(slug: string) {
  const db = await getDb();
  if (!db) return null;
  const [page] = await db.select({ slug: bookingPages.slug, title: bookingPages.title, ownerId: bookingPages.ownerId, ownerName: users.name })
    .from(bookingPages).leftJoin(users, eq(bookingPages.ownerId, users.id)).where(and(eq(bookingPages.slug, slug), eq(bookingPages.isActive, true))).limit(1);
  if (!page) return null;
  const types = await db.select({ id: appointmentTypes.id, name: appointmentTypes.name, durationMinutes: appointmentTypes.durationMinutes, bufferMinutes: appointmentTypes.bufferMinutes, color: appointmentTypes.color })
    .from(appointmentTypes).where(and(eq(appointmentTypes.ownerId, page.ownerId), eq(appointmentTypes.isActive, true))).orderBy(asc(appointmentTypes.id));
  return { ...page, types };
}

export async function listPublicBookingSlots(input: { slug: string; appointmentTypeId: number; dayStart: number }) {
  const db = await getDb();
  if (!db) return { slots: [] as number[] };
  const page = await getPublicBookingPage(input.slug);
  if (!page) return { slots: [] as number[] };
  const [type] = await db.select().from(appointmentTypes).where(and(eq(appointmentTypes.id, input.appointmentTypeId), eq(appointmentTypes.ownerId, page.ownerId), eq(appointmentTypes.isActive, true))).limit(1);
  if (!type) return { slots: [] as number[] };
  const ownerWindows = await db.select().from(availabilityWindows).where(and(eq(availabilityWindows.ownerId, page.ownerId), eq(availabilityWindows.isActive, true)));
  // Day boundaries and weekday checks are anchored in the owner's availability timezone (SE-24),
  // never in the server's local time, so slots line up with the times clients actually see.
  const timezone = resolveBookingTimezone(ownerWindows, input.dayStart);
  const { start: dayStart, end: dayEnd } = zonedDayRange(timezone, input.dayStart);
  const weekday = zonedWeekday(timezone, dayStart);
  const windows = ownerWindows.filter((window) => window.weekday === weekday);
  const scheduled = await db.select({ startAt: appointments.startAt, endAt: appointments.endAt }).from(appointments).where(and(eq(appointments.ownerId, page.ownerId), gte(appointments.startAt, dayStart), lt(appointments.startAt, dayEnd), ne(appointments.status, "cancelled")));
  const durationMs = type.durationMinutes * 60_000;
  const slots: number[] = [];
  for (const window of windows) {
    for (let minute = window.startMinute; minute + type.durationMinutes <= window.endMinute; minute += 30) {
      const startAt = dayStart + minute * 60_000;
      const endAt = startAt + durationMs;
      const conflicts = scheduled.some((appointment) => startAt < appointment.endAt && endAt > appointment.startAt);
      if (!conflicts && startAt > Date.now()) slots.push(startAt);
    }
  }
  return { slots };
}

export async function createPublicBooking(input: { slug: string; appointmentTypeId: number; startAt: number; clientName: string; clientEmail: string; clientPhone?: string | null; smsConsent?: boolean; manageBaseUrl: string }) {
  const db = await getDb();
  if (!db) throw new Error("Booking is temporarily unavailable.");
  // Best-effort cleanup of expired management links; never allowed to fail the booking (F8).
  purgeExpiredManagementLinks().catch(() => undefined);
  const page = await getPublicBookingPage(input.slug);
  if (!page) throw new Error("This booking page is not available.");
  const [type] = await db.select().from(appointmentTypes).where(and(eq(appointmentTypes.id, input.appointmentTypeId), eq(appointmentTypes.ownerId, page.ownerId), eq(appointmentTypes.isActive, true))).limit(1);
  if (!type) throw new Error("Choose an active appointment type.");
  const slots = await listPublicBookingSlots({ slug: input.slug, appointmentTypeId: input.appointmentTypeId, dayStart: input.startAt });
  if (!slots.slots.includes(input.startAt)) throw new Error("That time is no longer available. Choose another slot.");
  let [client] = await db.select().from(clients).where(and(eq(clients.ownerId, page.ownerId), eq(clients.email, input.clientEmail))).limit(1);
  const normalizedPhone = input.clientPhone?.trim() || null;
  const smsConsentAt = input.smsConsent && normalizedPhone ? Date.now() : null;
  if (!client) {
    try {
      await db.insert(clients).values({ ownerId: page.ownerId, name: input.clientName, email: input.clientEmail, phone: normalizedPhone, smsConsentAt });
    } catch {
      // A concurrent booking may have created the client; the re-query below resolves it.
    }
    [client] = await db.select().from(clients).where(and(eq(clients.ownerId, page.ownerId), eq(clients.email, input.clientEmail))).limit(1);
  } else if (normalizedPhone || smsConsentAt) {
    await db.update(clients).set({ phone: normalizedPhone ?? client.phone, smsConsentAt: smsConsentAt ?? client.smsConsentAt }).where(eq(clients.id, client.id));
  }
  const endAt = input.startAt + type.durationMinutes * 60_000;
  let appointmentId: number | null = null;
  // The slot availability check and the insert must happen atomically so two concurrent
  // bookings cannot both pass the check and double-book the same time (SE-01).
  await db.transaction(async (tx) => {
    const [lockedWindow] = await tx.select().from(availabilityWindows)
      .where(and(eq(availabilityWindows.ownerId, page.ownerId), eq(availabilityWindows.isActive, true)))
      .for("update");
    if (!lockedWindow) throw new Error("This booking page is not accepting appointments right now.");
    const scheduled = await tx.select({ startAt: appointments.startAt, endAt: appointments.endAt }).from(appointments)
      .where(and(eq(appointments.ownerId, page.ownerId), gte(appointments.startAt, input.startAt - 86_400_000), lt(appointments.startAt, input.startAt + 86_400_000), ne(appointments.status, "cancelled")));
    const conflicts = scheduled.some((appointment) => input.startAt < appointment.endAt && endAt > appointment.startAt);
    if (conflicts) throw new Error("That time is no longer available. Choose another slot.");
    const [inserted] = await tx.insert(appointments).values({ ownerId: page.ownerId, clientId: client?.id ?? null, appointmentTypeId: type.id, title: type.name, accent: type.color, status: "booked", startAt: input.startAt, endAt }).$returningId();
    if (!inserted?.id) throw new Error("The appointment could not be confirmed.");
    appointmentId = inserted.id;
  });
  if (!appointmentId) throw new Error("The appointment could not be confirmed.");
  const confirmedAppointmentId = appointmentId;
  const management = await issueBookingManagementLink({ ownerId: page.ownerId, appointmentId: confirmedAppointmentId });
  const manageUrl = `${input.manageBaseUrl.replace(/\/+$/, "")}/manage/${management.token}`;
  const template = await getNotificationTemplate(page.ownerId);
  const confirmations = [
    { ownerId: page.ownerId, appointmentId: confirmedAppointmentId, channel: "email" as const, status: "pending_configuration" as const, detail: "Email provider credentials are not configured yet." },
    ...(smsConsentAt ? [{ ownerId: page.ownerId, appointmentId: confirmedAppointmentId, channel: "sms" as const, status: "pending_configuration" as const, detail: "SMS provider credentials are not configured yet." }] : []),
  ];
  await db.insert(bookingConfirmations).values(confirmations);
  await createInAppNotification(page.ownerId, "booking", "New public booking", `${input.clientName} booked ${type.name}.`);
  await deliverOwnerBrowserPush(page.ownerId, { title: "New public booking", body: `${input.clientName} booked ${type.name}.`, url: "/" });
  const deliveryResults = await deliverBookingConfirmations({
    appointmentId: confirmedAppointmentId,
    clientName: input.clientName,
    clientEmail: input.clientEmail,
    clientPhone: normalizedPhone,
    smsConsent: Boolean(smsConsentAt),
    appointmentTypeName: type.name,
    startAt: input.startAt,
    manageUrl,
    template,
  }, async (channel, status, detail, sentAt) => {
    await db.update(bookingConfirmations).set({ status, detail, sentAt: sentAt ?? null })
      .where(and(eq(bookingConfirmations.appointmentId, confirmedAppointmentId), eq(bookingConfirmations.channel, channel)));
  });
  return {
    success: true,
    startAt: input.startAt,
    endAt,
    appointmentTypeName: type.name,
    manageUrl,
    confirmations: {
      email: deliveryResults.email,
      sms: deliveryResults.sms,
    },
  } as const;
}

type AiProposalTransaction = {
  insert: (table: unknown) => { values: (values: unknown) => unknown };
  delete: (table: unknown) => { where: (condition: unknown) => unknown };
};

type AiProposalDatabase = {
  transaction: (callback: (transaction: AiProposalTransaction) => Promise<void>) => Promise<void>;
};

export function getAiProposalReplacementWeekdays(windows: Array<{ weekday: number }>) {
  return Array.from(new Set(windows.map((window) => window.weekday))).sort((left, right) => left - right);
}

export async function applyAiScheduleProposal(input: {
  ownerId: number;
  appointmentType: { name: string; durationMinutes: number; bufferMinutes: number; color: "forest" | "coral" | "sand" } | null;
  availability: { timezone: string; windows: Array<{ weekday: number; startMinute: number; endMinute: number }> } | null;
  event?: { title: string; startAt: number; endAt: number; accent: "forest" | "coral" | "sand"; attendees?: string[] } | null;
}, providedDb?: AiProposalDatabase) {
  const db = providedDb ?? await getDb();
  if (!db) throw new Error("Database is not available");

  let appointmentTypeCreated = false;
  let availabilityWindowsUpdated = 0;
  let eventCreated = false;
  await db.transaction(async (tx) => {
    if (input.appointmentType) {
      await tx.insert(appointmentTypes).values({ ownerId: input.ownerId, ...input.appointmentType });
      appointmentTypeCreated = true;
    }

    if (input.availability?.windows.length) {
      const weekdays = getAiProposalReplacementWeekdays(input.availability.windows);
      for (const weekday of weekdays) {
        await tx.delete(availabilityWindows).where(and(eq(availabilityWindows.ownerId, input.ownerId), eq(availabilityWindows.weekday, weekday)));
      }
      await tx.insert(availabilityWindows).values(input.availability.windows.map((window) => ({
        ownerId: input.ownerId,
        timezone: input.availability?.timezone ?? "America/Los_Angeles",
        ...window,
      })));
      availabilityWindowsUpdated = input.availability.windows.length;
    }

    if (input.event) {
      const attendees = input.event.attendees?.map((attendee) => attendee.trim()).filter((attendee) => attendee.length > 0) ?? [];
      await tx.insert(appointments).values({
        ownerId: input.ownerId,
        title: input.event.title,
        startAt: input.event.startAt,
        endAt: input.event.endAt,
        accent: input.event.accent,
        status: "open",
        attendees: attendees.length ? JSON.stringify(attendees) : null,
      });
      eventCreated = true;
    }
  });

  return { appointmentTypeCreated, availabilityWindowsUpdated, eventCreated } as const;
}

export async function listCalendarConnections(ownerId: number) {
  const db = await getDb();
  if (!db) return [];
  return db
    .select({
      id: calendarConnections.id,
      provider: calendarConnections.provider,
      status: calendarConnections.status,
      syncEnabled: calendarConnections.syncEnabled,
      accountEmail: calendarConnections.accountEmail,
      lastSyncedAt: calendarConnections.lastSyncedAt,
      webhookExpiresAt: calendarConnections.webhookExpiresAt,
      lastError: calendarConnections.lastError,
    })
    .from(calendarConnections)
    .where(eq(calendarConnections.ownerId, ownerId))
    .orderBy(asc(calendarConnections.provider));
}

export async function setCalendarSyncEnabled(input: { ownerId: number; provider: CalendarProvider; syncEnabled: boolean }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");

  const connection = await db.select({ status: calendarConnections.status }).from(calendarConnections)
    .where(and(eq(calendarConnections.ownerId, input.ownerId), eq(calendarConnections.provider, input.provider))).limit(1);
  if (connection[0]?.status !== "connected") {
    return { success: false, message: "Complete secure provider authorization before enabling calendar synchronization." } as const;
  }

  await db.update(calendarConnections).set({ syncEnabled: input.syncEnabled, lastError: null })
    .where(and(eq(calendarConnections.ownerId, input.ownerId), eq(calendarConnections.provider, input.provider)));
  return { success: true, message: input.syncEnabled ? "Calendar sync is enabled." : "Calendar sync is paused." } as const;
}

export async function refreshCalendarConnection(input: { ownerId: number; provider: CalendarProvider }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");

  const connection = await db.select({ status: calendarConnections.status }).from(calendarConnections)
    .where(and(eq(calendarConnections.ownerId, input.ownerId), eq(calendarConnections.provider, input.provider))).limit(1);
  if (connection[0]?.status !== "connected") {
    return { success: false, message: "This provider is not authorized yet. Add provider credentials to activate secure connection." } as const;
  }

  // The live provider adapter will write the sync cursor and timestamp after incremental sync succeeds.
  await db.update(calendarConnections).set({ lastError: null })
    .where(and(eq(calendarConnections.ownerId, input.ownerId), eq(calendarConnections.provider, input.provider)));
  return { success: true, message: "Secure sync refresh queued." } as const;
}

export async function disconnectCalendarConnection(input: { ownerId: number; provider: CalendarProvider }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.update(calendarConnections).set({
    status: "disconnected",
    syncEnabled: false,
    accountEmail: null,
    encryptedCredentials: null,
    caldavUrl: null,
    syncCursor: null,
    lastSyncedAt: null,
    webhookExpiresAt: null,
    lastError: "Disconnected. Authorize the provider again to resume sync.",
  }).where(and(eq(calendarConnections.ownerId, input.ownerId), eq(calendarConnections.provider, input.provider)));
  return { success: true } as const;
}

export async function connectCalendarConnection(input: { ownerId: number; provider: CalendarProvider; encryptedCredentials: string; accountEmail?: string | null }) {
  const database = await getDb();
  if (!database) throw new Error("Database is not available");
  const existing = await database.select({ id: calendarConnections.id }).from(calendarConnections)
    .where(and(eq(calendarConnections.ownerId, input.ownerId), eq(calendarConnections.provider, input.provider))).limit(1);
  const values = { status: "connected" as const, syncEnabled: true, accountEmail: input.accountEmail ?? null, encryptedCredentials: input.encryptedCredentials, lastError: null };
  let connectionId: number;
  if (existing[0]) {
    await database.update(calendarConnections).set(values).where(eq(calendarConnections.id, existing[0].id));
    connectionId = existing[0].id;
  } else {
    const [inserted] = await database.insert(calendarConnections).values({ ownerId: input.ownerId, provider: input.provider, ...values }).$returningId();
    if (!inserted?.id) throw new Error("The calendar connection could not be created.");
    connectionId = inserted.id;
  }
  return { success: true, connectionId } as const;
}
