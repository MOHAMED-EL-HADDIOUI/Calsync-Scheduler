import { describe, expect, it } from "vitest";
import { buildRecurringInstanceTimes, getMissingUpcomingReminderAppointments, getRecurringInstanceEditPlan } from "./db";

describe("buildRecurringInstanceTimes", () => {
  it("creates daily, weekly, and monthly instances with the original duration", () => {
    const startAt = Date.UTC(2026, 0, 5, 16, 0, 0);
    const endAt = startAt + 45 * 60_000;
    const daily = buildRecurringInstanceTimes({ startAt, endAt, frequency: "daily", interval: 1, occurrenceCount: 3 });
    const weekly = buildRecurringInstanceTimes({ startAt, endAt, frequency: "weekly", interval: 1, occurrenceCount: 3 });
    const monthly = buildRecurringInstanceTimes({ startAt, endAt, frequency: "monthly", interval: 1, occurrenceCount: 3 });

    expect(daily.map((item) => item.startAt - startAt)).toEqual([0, 86_400_000, 172_800_000]);
    expect(weekly.map((item) => item.startAt - startAt)).toEqual([0, 7 * 86_400_000, 14 * 86_400_000]);
    expect(new Date(monthly[2]!.startAt).getUTCMonth()).toBe(2);
    expect(daily.every((item) => item.endAt - item.startAt === 45 * 60_000)).toBe(true);
  });

  it("builds an exception patch for only the selected recurring occurrence", () => {
    const target = { id: 41, title: "Team stand-up", recurrenceSeriesId: 9 };
    const untouchedFutureInstance = { id: 42, title: "Team stand-up", recurrenceSeriesId: 9 };
    const plan = getRecurringInstanceEditPlan({ appointmentId: 41, startAt: 1_000, endAt: 2_000 }, target);

    expect(plan).toMatchObject({ targetAppointmentId: target.id, patch: { startAt: 1_000, endAt: 2_000, title: "Team stand-up", isRecurrenceException: true } });
    expect(plan.targetAppointmentId).not.toBe(untouchedFutureInstance.id);
    expect(untouchedFutureInstance).toEqual({ id: 42, title: "Team stand-up", recurrenceSeriesId: 9 });
  });

  it("selects only missing upcoming reminders so repeated notification fetches do not duplicate them", () => {
    const upcoming = [{ id: 71, title: "Discovery call" }, { id: 72, title: "Strategy workshop" }];

    expect(getMissingUpcomingReminderAppointments(upcoming, [71])).toEqual([{ id: 72, title: "Strategy workshop" }]);
    expect(getMissingUpcomingReminderAppointments(upcoming, [71, 72])).toEqual([]);
  });
});
