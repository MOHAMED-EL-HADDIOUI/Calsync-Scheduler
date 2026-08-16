import { bigint, boolean, index, int, mysqlEnum, mysqlTable, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/mysql-core";

/** Core user table backing the Manus OAuth flow. */
export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export const appointmentTypes = mysqlTable("appointmentTypes", {
  id: int("id").autoincrement().primaryKey(),
  ownerId: int("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 120 }).notNull(),
  durationMinutes: int("durationMinutes").notNull(),
  bufferMinutes: int("bufferMinutes").default(0).notNull(),
  color: mysqlEnum("color", ["forest", "coral", "sand"]).default("forest").notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [index("appointment_types_owner_idx").on(table.ownerId)]);

export const clients = mysqlTable("clients", {
  id: int("id").autoincrement().primaryKey(),
  ownerId: int("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 160 }).notNull(),
  email: varchar("email", { length: 320 }),
  phone: varchar("phone", { length: 32 }),
  smsConsentAt: bigint("smsConsentAt", { mode: "number" }),
  timezone: varchar("timezone", { length: 64 }).default("America/Los_Angeles").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [index("clients_owner_idx").on(table.ownerId), uniqueIndex("clients_owner_email_uidx").on(table.ownerId, table.email)]);

export const appointments = mysqlTable("appointments", {
  id: int("id").autoincrement().primaryKey(),
  ownerId: int("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  clientId: int("clientId").references(() => clients.id, { onDelete: "set null" }),
  appointmentTypeId: int("appointmentTypeId").references(() => appointmentTypes.id, { onDelete: "set null" }),
  recurrenceSeriesId: int("recurrenceSeriesId").references(() => recurringSeries.id, { onDelete: "set null" }),
  recurrenceOriginalStartAt: bigint("recurrenceOriginalStartAt", { mode: "number" }),
  isRecurrenceException: boolean("isRecurrenceException").default(false).notNull(),
  title: varchar("title", { length: 160 }).notNull(),
  status: mysqlEnum("status", ["booked", "open", "cancelled"]).default("booked").notNull(),
  startAt: bigint("startAt", { mode: "number" }).notNull(),
  endAt: bigint("endAt", { mode: "number" }).notNull(),
  attendees: text("attendees"),
  accent: mysqlEnum("accent", ["forest", "coral", "sand"]).default("forest").notNull(),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [
  uniqueIndex("appointments_owner_start_uidx").on(table.ownerId, table.startAt),
  index("appointments_client_idx").on(table.clientId),
  index("appointments_recurrence_idx").on(table.recurrenceSeriesId, table.startAt),
]);

export const recurringSeries = mysqlTable("recurringSeries", {
  id: int("id").autoincrement().primaryKey(),
  seriesKey: varchar("seriesKey", { length: 32 }).notNull().unique(),
  ownerId: int("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  appointmentTypeId: int("appointmentTypeId").references(() => appointmentTypes.id, { onDelete: "set null" }),
  clientId: int("clientId").references(() => clients.id, { onDelete: "set null" }),
  title: varchar("title", { length: 160 }).notNull(),
  accent: mysqlEnum("accent", ["forest", "coral", "sand"]).default("forest").notNull(),
  frequency: mysqlEnum("frequency", ["daily", "weekly", "monthly"]).notNull(),
  interval: int("interval").default(1).notNull(),
  startsAt: bigint("startsAt", { mode: "number" }).notNull(),
  endsAt: bigint("endsAt", { mode: "number" }).notNull(),
  active: boolean("active").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [index("recurring_series_owner_idx").on(table.ownerId, table.active)]);

export const inAppNotifications = mysqlTable("inAppNotifications", {
  id: int("id").autoincrement().primaryKey(),
  ownerId: int("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  appointmentId: int("appointmentId").references(() => appointments.id, { onDelete: "set null" }),
  type: mysqlEnum("type", ["upcoming", "rescheduled", "booking", "series"]).notNull(),
  title: varchar("title", { length: 180 }).notNull(),
  body: varchar("body", { length: 320 }).notNull(),
  readAt: bigint("readAt", { mode: "number" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => [index("notifications_owner_created_idx").on(table.ownerId, table.createdAt)]);

export const bookingPages = mysqlTable("bookingPages", {
  id: int("id").autoincrement().primaryKey(),
  ownerId: int("ownerId").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  slug: varchar("slug", { length: 80 }).notNull().unique(),
  title: varchar("title", { length: 160 }).notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

/**
 * Delivery intent is persisted without retaining duplicate recipient data. Until a provider is configured,
 * rows remain pending_configuration; later delivery work can safely retry by appointment and channel.
 */
export const bookingConfirmations = mysqlTable("bookingConfirmations", {
  id: int("id").autoincrement().primaryKey(),
  ownerId: int("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  appointmentId: int("appointmentId").notNull().references(() => appointments.id, { onDelete: "cascade" }),
  channel: mysqlEnum("channel", ["email", "sms"]).notNull(),
  status: mysqlEnum("status", ["pending_configuration", "sent", "failed", "not_requested"]).default("pending_configuration").notNull(),
  detail: varchar("detail", { length: 240 }),
  sentAt: bigint("sentAt", { mode: "number" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [
  index("booking_confirmations_appointment_idx").on(table.appointmentId, table.channel),
  index("booking_confirmations_owner_idx").on(table.ownerId, table.createdAt),
]);

/** A token is sent only to the booked client; its SHA-256 hash is retained for lookup. */
export const bookingManagementLinks = mysqlTable("bookingManagementLinks", {
  id: int("id").autoincrement().primaryKey(),
  ownerId: int("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  appointmentId: int("appointmentId").notNull().unique().references(() => appointments.id, { onDelete: "cascade" }),
  tokenHash: varchar("tokenHash", { length: 64 }).notNull().unique(),
  expiresAt: bigint("expiresAt", { mode: "number" }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [
  index("booking_management_links_owner_idx").on(table.ownerId, table.expiresAt),
]);

/** Owners can customize confirmation copy with a small set of validated placeholders. */
export const notificationTemplates = mysqlTable("notificationTemplates", {
  id: int("id").autoincrement().primaryKey(),
  ownerId: int("ownerId").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  emailSubject: varchar("emailSubject", { length: 240 }).notNull(),
  emailBody: text("emailBody").notNull(),
  smsBody: varchar("smsBody", { length: 480 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

/** Browser endpoints are public subscription credentials, scoped to the workspace owner. */
export const pushSubscriptions = mysqlTable("pushSubscriptions", {
  id: int("id").autoincrement().primaryKey(),
  ownerId: int("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  endpoint: varchar("endpoint", { length: 2048 }).notNull(),
  p256dh: varchar("p256dh", { length: 512 }).notNull(),
  auth: varchar("auth", { length: 512 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [
  index("push_subscriptions_owner_idx").on(table.ownerId),
  uniqueIndex("push_subscriptions_owner_endpoint_uq").on(table.ownerId, table.endpoint),
]);

export const availabilityWindows = mysqlTable("availabilityWindows", {
  id: int("id").autoincrement().primaryKey(),
  ownerId: int("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  weekday: int("weekday").notNull(),
  startMinute: int("startMinute").notNull(),
  endMinute: int("endMinute").notNull(),
  timezone: varchar("timezone", { length: 64 }).default("America/Los_Angeles").notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [index("availability_owner_weekday_idx").on(table.ownerId, table.weekday)]);

/**
 * Provider credentials are stored only as application-encrypted ciphertext once live authorization
 * is enabled. The UI can safely show the connection state without reading confidential credentials.
 */
export const calendarConnections = mysqlTable("calendarConnections", {
  id: int("id").autoincrement().primaryKey(),
  ownerId: int("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  provider: mysqlEnum("provider", ["google", "outlook", "icloud"]).notNull(),
  status: mysqlEnum("status", ["setup_required", "connected", "attention_required", "disconnected"]).default("setup_required").notNull(),
  syncEnabled: boolean("syncEnabled").default(false).notNull(),
  accountEmail: varchar("accountEmail", { length: 320 }),
  encryptedCredentials: text("encryptedCredentials"),
  caldavUrl: varchar("caldavUrl", { length: 512 }),
  syncCursor: text("syncCursor"),
  lastSyncedAt: timestamp("lastSyncedAt"),
  webhookExpiresAt: timestamp("webhookExpiresAt"),
  lastError: varchar("lastError", { length: 320 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [
  index("calendar_connections_owner_idx").on(table.ownerId),
  index("calendar_connections_owner_provider_idx").on(table.ownerId, table.provider),
]);

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
export type Appointment = typeof appointments.$inferSelect;
export type AppointmentAccent = "forest" | "coral" | "sand";
export type CalendarConnection = typeof calendarConnections.$inferSelect;
export type CalendarProvider = "google" | "outlook" | "icloud";
export type RecurrenceFrequency = "daily" | "weekly" | "monthly";
export type PushSubscription = typeof pushSubscriptions.$inferSelect;

// schema extension probe

export const calendars = mysqlTable("calendars", {
  id: int("id").autoincrement().primaryKey(),
  connectionId: int("connectionId").notNull().references(() => calendarConnections.id, { onDelete: "cascade" }),
  ownerId: int("ownerId").notNull().references(() => users.id, { onDelete: "cascade" }),
  externalId: varchar("externalId", { length: 512 }).notNull(),
  name: varchar("name", { length: 320 }).notNull(),
  timezone: varchar("timezone", { length: 128 }),
  selected: boolean("selected").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [uniqueIndex("calendars_connection_external_uidx").on(table.connectionId, table.externalId), index("calendars_owner_idx").on(table.ownerId)]);

export const externalEvents = mysqlTable("externalEvents", {
  id: int("id").autoincrement().primaryKey(),
  calendarId: int("calendarId").notNull().references(() => calendars.id, { onDelete: "cascade" }),
  appointmentId: int("appointmentId").references(() => appointments.id, { onDelete: "set null" }),
  providerEventId: varchar("providerEventId", { length: 512 }).notNull(),
  etag: varchar("etag", { length: 512 }),
  title: text("title"),
  startsAt: timestamp("startsAt").notNull(),
  endsAt: timestamp("endsAt").notNull(),
  timezone: varchar("timezone", { length: 128 }),
  cancelled: boolean("cancelled").default(false).notNull(),
  deleted: boolean("deleted").default(false).notNull(),
  recurrenceData: text("recurrenceData"),
  lastProviderUpdatedAt: timestamp("lastProviderUpdatedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [uniqueIndex("external_events_calendar_provider_uidx").on(table.calendarId, table.providerEventId), index("external_events_appointment_idx").on(table.appointmentId)]);

export const syncStates = mysqlTable("syncStates", {
  id: int("id").autoincrement().primaryKey(),
  connectionId: int("connectionId").notNull().references(() => calendarConnections.id, { onDelete: "cascade" }),
  calendarId: int("calendarId").references(() => calendars.id, { onDelete: "cascade" }),
  cursor: text("cursor"),
  lastSuccessfulSyncAt: timestamp("lastSuccessfulSyncAt"),
  lastAttemptAt: timestamp("lastAttemptAt"),
  lastError: text("lastError"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [uniqueIndex("sync_states_connection_calendar_uidx").on(table.connectionId, table.calendarId)]);

export const syncRuns = mysqlTable("syncRuns", {
  id: int("id").autoincrement().primaryKey(),
  connectionId: int("connectionId").notNull().references(() => calendarConnections.id, { onDelete: "cascade" }),
  status: mysqlEnum("status", ["running", "completed", "failed"]).default("running").notNull(),
  importedCount: int("importedCount").default(0).notNull(),
  updatedCount: int("updatedCount").default(0).notNull(),
  deletedCount: int("deletedCount").default(0).notNull(),
  error: text("error"),
  startedAt: timestamp("startedAt").defaultNow().notNull(),
  completedAt: timestamp("completedAt"),
}, (table) => [index("sync_runs_connection_started_idx").on(table.connectionId, table.startedAt)]);

export const syncJobs = mysqlTable("syncJobs", {
  id: int("id").autoincrement().primaryKey(),
  jobKey: varchar("jobKey", { length: 255 }).notNull().unique(),
  type: varchar("type", { length: 64 }).notNull(),
  payload: text("payload").notNull(),
  status: mysqlEnum("status", ["PENDING", "RUNNING", "COMPLETED", "FAILED", "RETRYING", "CANCELLED"]).default("PENDING").notNull(),
  attempts: int("attempts").default(0).notNull(),
  maxAttempts: int("maxAttempts").default(5).notNull(),
  workerId: varchar("workerId", { length: 128 }),
  leaseUntil: timestamp("leaseUntil"),
  nextRetryAt: timestamp("nextRetryAt"),
  startedAt: timestamp("startedAt"),
  completedAt: timestamp("completedAt"),
  failedAt: timestamp("failedAt"),
  error: text("error"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [index("sync_jobs_status_retry_idx").on(table.status, table.nextRetryAt), index("sync_jobs_lease_idx").on(table.leaseUntil)]);
