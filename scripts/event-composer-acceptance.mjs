import { createCalendarEventProposal } from "../server/aiEventComposer.ts";

const referenceTime = new Date("2026-08-14T08:00:00.000Z").getTime();
const proposal = await createCalendarEventProposal({
  instruction: "Create a 45-minute project kickoff on August 18, 2026 at 10:00 AM.",
  referenceTime,
  timezone: "America/Los_Angeles",
});

if (proposal.needsClarification || !proposal.title || !proposal.startAt || !proposal.endAt) {
  throw new Error("Expected a complete review-only event proposal for an explicit event request.");
}

console.log(JSON.stringify(proposal, null, 2));
