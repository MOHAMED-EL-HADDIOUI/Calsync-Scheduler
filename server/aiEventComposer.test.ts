import { describe, expect, it } from "vitest";
import { parseCalendarEventProposal } from "./aiEventComposer";

describe("calendar event proposal parser", () => {
  it("accepts one complete event that still requires explicit approval", () => {
    const proposal = parseCalendarEventProposal(JSON.stringify({
      summary: "Draft a project kickoff for tomorrow morning.",
      title: "Project kickoff",
      startAt: 1_786_615_200_000,
      endAt: 1_786_617_900_000,
      accent: "coral",
      attendees: [{ name: "Mina Chen", email: "mina@example.com" }],
      assumptions: [],
      needsClarification: false,
      clarifyingQuestion: null,
    }));
    expect(proposal.title).toBe("Project kickoff");
    expect(proposal.endAt).toBeGreaterThan(proposal.startAt!);
    expect(proposal.attendees).toEqual([{ name: "Mina Chen", email: "mina@example.com" }]);
  });

  it("rejects a ready draft when its end time does not follow the start time", () => {
    expect(() => parseCalendarEventProposal(JSON.stringify({
      summary: "Draft a meeting for tomorrow morning.",
      title: "Team meeting",
      startAt: 1_786_617_900_000,
      endAt: 1_786_615_200_000,
      accent: "forest",
      attendees: [],
      assumptions: [],
      needsClarification: false,
      clarifyingQuestion: null,
    }))).toThrow(/end after/i);
  });

  it("requires a clarifying question for incomplete natural-language requests", () => {
    expect(() => parseCalendarEventProposal(JSON.stringify({
      summary: "More event details are needed.",
      title: null,
      startAt: null,
      endAt: null,
      accent: null,
      attendees: [],
      assumptions: [],
      needsClarification: true,
      clarifyingQuestion: null,
    }))).toThrow(/clarification question/i);
  });
});
