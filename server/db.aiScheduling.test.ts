/* CalSync AI persistence tests: approved drafts create appointment types and replace only the weekdays explicitly reviewed. */
import type { SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { describe, expect, it } from "vitest";
import { applyAiScheduleProposal, createScheduleAppointment, getAiProposalReplacementWeekdays } from "./db";

describe("approved AI scheduling persistence", () => {
  it("creates the reviewed appointment type and replaces availability only for the requested weekdays", async () => {
    const inserts: unknown[] = [];
    const deletes: unknown[] = [];
    const fakeDb = {
      transaction: async (callback: (transaction: {
        insert: () => { values: (values: unknown) => void };
        delete: () => { where: (condition: unknown) => void };
      }) => Promise<void>) => callback({
        insert: () => ({ values: (values: unknown) => { inserts.push(values); } }),
        delete: () => ({ where: (condition: unknown) => { deletes.push(condition); } }),
      }),
    };

    const result = await applyAiScheduleProposal({
      ownerId: 42,
      appointmentType: { name: "Leadership coaching", durationMinutes: 60, bufferMinutes: 15, color: "forest" },
      availability: {
        timezone: "America/Los_Angeles",
        windows: [
          { weekday: 1, startMinute: 540, endMinute: 720 },
          { weekday: 1, startMinute: 780, endMinute: 960 },
          { weekday: 3, startMinute: 600, endMinute: 900 },
        ],
      },
    }, fakeDb);

    expect(result).toEqual({ appointmentTypeCreated: true, availabilityWindowsUpdated: 3, eventCreated: false });
    expect(deletes).toHaveLength(2);
    const dialect = new MySqlDialect();
    expect(deletes.map((condition) => dialect.sqlToQuery(condition as SQL).params)).toEqual([
      [42, 1],
      [42, 3],
    ]);
    expect(inserts).toContainEqual({ ownerId: 42, name: "Leadership coaching", durationMinutes: 60, bufferMinutes: 15, color: "forest" });
    expect(inserts).toContainEqual([
      { ownerId: 42, timezone: "America/Los_Angeles", weekday: 1, startMinute: 540, endMinute: 720 },
      { ownerId: 42, timezone: "America/Los_Angeles", weekday: 1, startMinute: 780, endMinute: 960 },
      { ownerId: 42, timezone: "America/Los_Angeles", weekday: 3, startMinute: 600, endMinute: 900 },
    ]);
  });

  it("deduplicates and targets only the exact weekdays supplied in the reviewed proposal", () => {
    expect(getAiProposalReplacementWeekdays([
      { weekday: 3 },
      { weekday: 1 },
      { weekday: 3 },
      { weekday: 5 },
    ])).toEqual([1, 3, 5]);
  });
});

describe("createScheduleAppointment attendee persistence", () => {
  function fakeDbWithCapturedInserts() {
    const inserts: unknown[] = [];
    const fakeDb = { insert: () => ({ values: (values: unknown) => { inserts.push(values); return Promise.resolve(); } }) };
    return { fakeDb: fakeDb as never, inserts };
  }

  it("persists the attendee list as a JSON array in the appointment row", async () => {
    const { fakeDb, inserts } = fakeDbWithCapturedInserts();
    await createScheduleAppointment({ ownerId: 42, title: "Team sync", startAt: 1786800000000, endAt: 1786803600000, accent: "forest", attendees: [" alice@example.com ", "bob@example.com"] }, fakeDb);
    expect(inserts).toContainEqual({ ownerId: 42, title: "Team sync", startAt: 1786800000000, endAt: 1786803600000, accent: "forest", status: "open", attendees: JSON.stringify(["alice@example.com", "bob@example.com"]) });
  });

  it("persists a null attendee column when no attendees are supplied", async () => {
    const { fakeDb, inserts } = fakeDbWithCapturedInserts();
    await createScheduleAppointment({ ownerId: 42, title: "Solo block", startAt: 1786800000000, endAt: 1786803600000, accent: "sand" }, fakeDb);
    expect(inserts).toContainEqual(expect.objectContaining({ ownerId: 42, title: "Solo block", attendees: null }));
  });
});
