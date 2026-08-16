/* CalSync tRPC contracts: protected workspace scheduling, integration controls, and review-first AI scheduling proposals. */
import { COOKIE_NAME } from "@shared/const";
import { z } from "zod";
import { appointmentTypeProposalSchema, availabilityWindowProposalSchema, createSchedulingProposal } from "./aiScheduling";
import { calendarEventProposalSchema, createCalendarEventProposal } from "./aiEventComposer";
import * as db from "./db";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";

const scheduleWindowInput = z.object({
  startAt: z.number().int().nonnegative(),
  endAt: z.number().int().nonnegative(),
}).refine((value) => value.endAt > value.startAt, { message: "The schedule window must end after it begins." });

const scheduleMutationInput = z.object({
  startAt: z.number().int().nonnegative(),
  endAt: z.number().int().nonnegative(),
}).refine((value) => value.endAt > value.startAt, { message: "An appointment must end after it begins." });

const calendarProviderInput = z.object({ provider: z.enum(["google", "outlook", "icloud"]) });
const recurrenceInput = scheduleMutationInput.safeExtend({
  title: z.string().trim().min(2).max(160),
  accent: z.enum(["forest", "coral", "sand"]),
  appointmentTypeId: z.number().int().positive().nullable().optional(),
  frequency: z.enum(["daily", "weekly", "monthly"]),
  interval: z.number().int().min(1).max(12).default(1),
  occurrenceCount: z.number().int().min(2).max(52).default(8),
});

const aiSchedulingProposalInput = z.object({
  appointmentType: appointmentTypeProposalSchema.nullable(),
  availability: z.object({
    timezone: z.string().trim().min(3).max(64),
    windows: z.array(availabilityWindowProposalSchema).max(7),
  }).nullable(),
  needsClarification: z.boolean(),
});
const calendarEventProposalInput = calendarEventProposalSchema;

function getRequestOrigin(req: { get?: (name: string) => string | undefined; headers?: Record<string, string | string[] | undefined> }) {
  const getHeader = (name: string) => {
    const viaGetter = typeof req.get === "function" ? req.get(name) : undefined;
    const viaHeaders = req.headers?.[name] ?? req.headers?.[name.toLowerCase()];
    return viaGetter ?? (Array.isArray(viaHeaders) ? viaHeaders[0] : viaHeaders);
  };
  const host = getHeader("host") || "localhost:3000";
  const forwardedProtocol = getHeader("x-forwarded-proto")?.split(",")[0]?.trim();
  const protocol = forwardedProtocol || (host.startsWith("localhost") ? "http" : "https");
  return `${protocol}://${host}`;
}

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query((opts) => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),
  schedule: router({
    list: publicProcedure.input(scheduleWindowInput).query(async ({ ctx, input }) => {
      if (!ctx.user) return { appointments: [] };
      return { appointments: await db.listSchedule(ctx.user.id, input.startAt, input.endAt) };
    }),
    ensureWorkspace: protectedProcedure.mutation(async ({ ctx }) => db.ensureScheduleWorkspace(ctx.user.id)),
    create: protectedProcedure.input(scheduleMutationInput.safeExtend({
      title: z.string().trim().min(2).max(160),
      accent: z.enum(["forest", "coral", "sand"]),
    })).mutation(async ({ ctx, input }) => db.createScheduleAppointment({ ownerId: ctx.user.id, ...input })),
    reschedule: protectedProcedure.input(scheduleMutationInput.safeExtend({
      id: z.number().int().positive(),
    })).mutation(async ({ ctx, input }) => db.rescheduleAppointment({ ownerId: ctx.user.id, ...input })),
    createRecurring: protectedProcedure.input(recurrenceInput).mutation(async ({ ctx, input }) => db.createRecurringAppointment({ ownerId: ctx.user.id, ...input })),
    cancelRecurring: protectedProcedure.input(z.object({ appointmentId: z.number().int().positive(), scope: z.enum(["instance", "series"]) }))
      .mutation(async ({ ctx, input }) => db.cancelRecurringAppointment({ ownerId: ctx.user.id, ...input })),
    editRecurringInstance: protectedProcedure.input(scheduleMutationInput.safeExtend({
      appointmentId: z.number().int().positive(),
      title: z.string().trim().min(2).max(160).optional(),
    })).mutation(async ({ ctx, input }) => db.editRecurringAppointmentInstance({ ownerId: ctx.user.id, ...input })),
    updateRecurring: protectedProcedure.input(z.object({ seriesId: z.number().int().positive(), title: z.string().trim().min(2).max(160), frequency: z.enum(["daily", "weekly", "monthly"]), interval: z.number().int().min(1).max(12) }))
      .mutation(async ({ ctx, input }) => db.updateRecurringSeries({ ownerId: ctx.user.id, ...input })),
  }),
  notifications: router({
    list: protectedProcedure.query(async ({ ctx }) => ({ notifications: await db.listInAppNotifications(ctx.user.id) })),
    markRead: protectedProcedure.input(z.object({ ids: z.array(z.number().int().positive()).max(50).optional() })).mutation(async ({ ctx, input }) => db.markInAppNotificationsRead(ctx.user.id, input.ids)),
  }),
  push: router({
    status: protectedProcedure.query(async ({ ctx }) => db.getPushStatus(ctx.user.id)),
    subscribe: protectedProcedure.input(z.object({
      endpoint: z.string().url().max(2048),
      p256dh: z.string().min(16).max(512),
      auth: z.string().min(8).max(512),
    })).mutation(async ({ ctx, input }) => db.savePushSubscription({ ownerId: ctx.user.id, ...input })),
    unsubscribe: protectedProcedure.input(z.object({ endpoint: z.string().url().max(2048) }))
      .mutation(async ({ ctx, input }) => db.deletePushSubscription({ ownerId: ctx.user.id, endpoint: input.endpoint })),
  }),
  bookingPage: router({
    mine: protectedProcedure.query(async ({ ctx }) => ({ page: await db.getMyBookingPage(ctx.user.id) })),
  }),
  publicBooking: router({
    page: publicProcedure.input(z.object({ slug: z.string().trim().min(3).max(80) })).query(async ({ input }) => ({ page: await db.getPublicBookingPage(input.slug) })),
    slots: publicProcedure.input(z.object({ slug: z.string().trim().min(3).max(80), appointmentTypeId: z.number().int().positive(), dayStart: z.number().int().nonnegative() })).query(async ({ input }) => db.listPublicBookingSlots(input)),
    create: publicProcedure.input(z.object({
      slug: z.string().trim().min(3).max(80),
      appointmentTypeId: z.number().int().positive(),
      startAt: z.number().int().positive(),
      clientName: z.string().trim().min(2).max(160),
      clientEmail: z.string().trim().email().max(320),
      clientPhone: z.string().trim().regex(/^\+[1-9]\d{6,14}$/, "Enter a phone number in international format, for example +14155550123.").max(32).nullable().optional(),
      smsConsent: z.boolean().default(false),
    }).superRefine((value, context) => {
      if (value.smsConsent && !value.clientPhone) {
        context.addIssue({ code: "custom", path: ["clientPhone"], message: "A mobile number is required when SMS confirmation is selected." });
      }
    }))
      .mutation(async ({ ctx, input }) => db.createPublicBooking({ ...input, manageBaseUrl: getRequestOrigin(ctx.req) })),
    manage: publicProcedure.input(z.object({ token: z.string().trim().min(32).max(128) })).query(async ({ input }) => ({ booking: await db.getPublicBookingManagement(input.token) })),
    reschedule: publicProcedure.input(z.object({ token: z.string().trim().min(32).max(128), startAt: z.number().int().positive() }))
      .mutation(async ({ input }) => db.reschedulePublicBooking(input)),
    cancel: publicProcedure.input(z.object({ token: z.string().trim().min(32).max(128) }))
      .mutation(async ({ input }) => db.cancelPublicBooking(input.token)),
  }),
  notificationSettings: router({
    get: protectedProcedure.query(async ({ ctx }) => ({ template: await db.getNotificationTemplate(ctx.user.id) })),
    save: protectedProcedure.input(z.object({
      emailSubject: z.string().trim().min(4).max(240),
      emailBody: z.string().trim().min(12).max(5000),
      smsBody: z.string().trim().min(12).max(480),
    })).mutation(async ({ ctx, input }) => db.saveNotificationTemplate({ ownerId: ctx.user.id, ...input })),
  }),
  calendarConnections: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      await db.ensureScheduleWorkspace(ctx.user.id);
      return { connections: await db.listCalendarConnections(ctx.user.id) };
    }),
    setSyncEnabled: protectedProcedure.input(calendarProviderInput.extend({ syncEnabled: z.boolean() }))
      .mutation(async ({ ctx, input }) => db.setCalendarSyncEnabled({ ownerId: ctx.user.id, ...input })),
    refresh: protectedProcedure.input(calendarProviderInput)
      .mutation(async ({ ctx, input }) => db.refreshCalendarConnection({ ownerId: ctx.user.id, ...input })),
    disconnect: protectedProcedure.input(calendarProviderInput)
      .mutation(async ({ ctx, input }) => db.disconnectCalendarConnection({ ownerId: ctx.user.id, ...input })),
  }),
  aiScheduling: router({
    propose: protectedProcedure.input(z.object({ instruction: z.string().trim().min(6).max(1200) }))
      .mutation(async ({ input }) => ({ proposal: await createSchedulingProposal(input.instruction) })),
    applyProposal: protectedProcedure.input(aiSchedulingProposalInput)
      .mutation(async ({ ctx, input }) => {
        if (input.needsClarification) throw new Error("Answer the clarifying question before applying a scheduling draft.");
        if (!input.appointmentType && !input.availability?.windows.length) throw new Error("Review a proposal with at least one change before applying it.");
        return db.applyAiScheduleProposal({ ownerId: ctx.user.id, appointmentType: input.appointmentType, availability: input.availability });
      }),
    eventPropose: protectedProcedure.input(z.object({ instruction: z.string().trim().min(6).max(1200), referenceTime: z.number().int().positive(), timezone: z.string().trim().min(3).max(64) }))
      .mutation(async ({ input }) => ({ proposal: await createCalendarEventProposal(input) })),
    applyEventProposal: protectedProcedure.input(calendarEventProposalInput)
      .mutation(async ({ ctx, input }) => {
        if (input.needsClarification || !input.title || !input.startAt || !input.endAt || !input.accent) {
          throw new Error("Answer the clarifying question and review a complete event draft before saving.");
        }
        return db.createScheduleAppointment({ ownerId: ctx.user.id, title: input.title, startAt: input.startAt, endAt: input.endAt, accent: input.accent, attendees: input.attendees.map((attendee) => attendee.email).filter((email): email is string => typeof email === "string" && email.trim().length > 0) });
      }),
  }),
});

export type AppRouter = typeof appRouter;
