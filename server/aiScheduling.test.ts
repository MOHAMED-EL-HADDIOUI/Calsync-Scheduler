/* CalSync AI scheduling parser tests: validate that structured drafts remain bounded and require clarification when incomplete. */
import { describe, expect, it } from "vitest";
import { parseSchedulingProposal } from "./aiScheduling";

describe("AI scheduling proposal parser", () => {
  it("accepts a reviewable appointment type and weekday availability proposal", () => {
    const proposal = parseSchedulingProposal(JSON.stringify({
      summary: "Add a 45-minute discovery call and open Monday afternoons.",
      appointmentType: { name: "Discovery call", durationMinutes: 45, bufferMinutes: 15, color: "forest" },
      availability: { timezone: "America/Los_Angeles", windows: [{ weekday: 0, startMinute: 780, endMinute: 1020 }] },
      assumptions: ["Monday afternoon means 1:00 PM to 5:00 PM."],
      needsClarification: false,
      clarifyingQuestion: null,
    }));

    expect(proposal.appointmentType?.name).toBe("Discovery call");
    expect(proposal.availability?.windows).toHaveLength(1);
  });

  it("rejects a ready proposal that contains no appointment type or availability change", () => {
    expect(() => parseSchedulingProposal(JSON.stringify({
      summary: "No changes are needed right now.",
      appointmentType: null,
      availability: null,
      assumptions: [],
      needsClarification: false,
      clarifyingQuestion: null,
    }))).toThrow(/at least one change/i);
  });

  it("requires a clarifying question when the instruction is ambiguous", () => {
    expect(() => parseSchedulingProposal(JSON.stringify({
      summary: "A duration is needed before an appointment type can be drafted.",
      appointmentType: null,
      availability: null,
      assumptions: [],
      needsClarification: true,
      clarifyingQuestion: null,
    }))).toThrow(/clarifying question/i);
  });
});
