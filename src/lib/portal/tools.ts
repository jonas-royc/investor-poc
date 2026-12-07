import "server-only";

// Area tool modules register themselves with def() when imported. Order matters only for overrides: a later module
// may re-def() a tool of an earlier one with the same name to enhance it (keep its input backwards compatible).
import "./tools/platform"; // Foundation: platform tools + core read tools (shared baseline)
import "./tools/investor"; // Area A — investor portal: portfolio, opportunities, subscriptions, redemptions, documents, messages
import "./tools/onboarding"; // Area B — onboarding & KYC: steps, submit, prefill, change requests, accounts
import "./tools/admin"; // Area C — admin portal: invites, proposals, communications, outbox, GP simulator
import "./tools/ai"; // Area D — AI: notes/reviews, screening, document summaries, triage, suitability

export {
  agentTools,
  allTools,
  approvalVisible,
  decideApproval,
  executeTool,
  getTool,
  policyFor,
  toolCatalog,
  toolJsonSchema,
  type PortalTool,
  type ToolResult,
} from "./registry";
