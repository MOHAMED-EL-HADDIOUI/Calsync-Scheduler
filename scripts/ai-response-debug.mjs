import { createSchedulingProposal } from "../server/aiScheduling.ts";

// Acceptance/debug harness for the AI scheduling parser. This calls the same
// createSchedulingProposal the tRPC route uses, so prompt, schema, and model
// config can never drift between the harness and production. AI credentials and
// base URL are read from AI_API_KEY / AI_BASE_URL (with legacy fallbacks) via
// server/_core/env.ts — no env resolution or URLs live in this script.

const instruction = "Create a 45-minute discovery call with a 15-minute buffer.";

const proposal = await createSchedulingProposal(instruction);

if (proposal.needsClarification) {
  throw new Error(`Expected a review-only proposal without clarification, got: ${proposal.clarifyingQuestion}`);
}

console.log(JSON.stringify(proposal, null, 2));
