// Agent and run types. Client-safe: no server imports.

export type Effort = "low" | "medium" | "high";

export const AGENT_ICONS = [
  "bot",
  "receipt",
  "landmark",
  "scale",
  "file-search",
  "banknote",
  "calculator",
  "pie-chart",
  "shield-check",
  "mail",
  "inbox",
  "calendar-check",
  "trending-up",
  "sparkles",
  "hand-coins",
  "users",
  "file-text",
  "send",
] as const;
export type AgentIcon = (typeof AGENT_ICONS)[number];

/**
 * Events that start agents automatically (see startAutomation in src/lib/automations.ts and Settings.automations):
 * - prefill_documents_uploaded: KYC documents uploaded for onboarding prefill (Onboarding Prefill)
 * - onboarding_submitted: an account's KYC package was submitted (KYC Pre-check)
 * - document_published: a notice / report / statement was published to an investor (Document Explainer)
 * - message_received: an investor wrote to their advisors (Inbox Triage)
 * - invite_accepted, subscription_submitted: available for area agents
 */
export type AgentEvent = "prefill_documents_uploaded" | "onboarding_submitted" | "document_published" | "message_received" | "invite_accepted" | "subscription_submitted";

export interface AgentTrigger {
  /** manual: started by people or other agents. event: started automatically when the named event happens. */
  kind: "manual" | "event";
  event?: AgentEvent;
}

export interface AgentVersion {
  version: number;
  at: string;
  by: string;
  summary: string;
  previous?: Pick<AgentDefinition, "name" | "description" | "instructions" | "tools" | "effort" | "maxSteps" | "codeExecution">;
}

export interface AgentDefinition {
  id: string;
  name: string;
  description: string;
  icon: AgentIcon;
  /** The agent's role, method and output format (system prompt). */
  instructions: string;
  /** MCP tool names this agent may call (least privilege). The portal MCP server only exposes these to its runs (and never admin tools to investor-scoped runs). Names of tools that don't exist yet are ignored. */
  tools: string[];
  /** Gives the agent a run_python tool in an isolated Docker sandbox (no network) with portal dataset exports. */
  codeExecution?: boolean;
  effort: Effort;
  maxSteps: number;
  starterTasks: string[];
  trigger: AgentTrigger;
  enabled: boolean;
  builtIn: boolean;
  version: number;
  history: AgentVersion[];
  createdAt: string;
  updatedAt: string;
}

export type RunStatus = "running" | "completed" | "failed" | "cancelled" | "interrupted";

export type RunEvent =
  | { type: "log"; at: string; level: "info" | "warn" | "error"; message: string }
  | { type: "step"; at: string; step: number }
  | { type: "reasoning"; at: string; text: string }
  | { type: "text"; at: string; text: string }
  | {
      type: "tool";
      at: string;
      toolCallId: string;
      toolName: string;
      server?: string;
      input: unknown;
      output?: unknown;
      isError?: boolean;
      state: "input-streaming" | "running" | "done" | "error";
      finishedAt?: string;
    };

export interface Run {
  id: string;
  agentId: string;
  agentName: string;
  agentVersion: number;
  task: string;
  status: RunStatus;
  /** user: started from the UI; automation: started by an event (documents uploaded, onboarding submitted…); copilot/agent: delegated; api: external MCP client. */
  source: "user" | "automation" | "copilot" | "agent" | "api";
  /** Username the run acts for — decides the run's access scope (an investor's username ⇒ investor-scoped run). */
  owner: string;
  /** Investor the run is about (investor-side runs show results to that investor; full run logs stay admin-only). */
  investorId?: string;
  trigger?: { kind: string; refId?: string; label?: string };
  startedAt: string;
  finishedAt?: string;
  events: RunEvent[];
  result?: string;
  error?: string;
  steps: number;
  usage?: { inputTokens?: number; outputTokens?: number };
  /** Approvals this run requested (filled in from the approvals queue). */
  approvalsRequested?: number;
  /** Files the agent produced in its Python sandbox (charts, CSV, Excel). Served from /api/runs/[id]/files/[...path]. */
  files?: { path: string; size: number; mediaType: string }[];
}

export type RunSummary = Omit<Run, "events"> & { toolCalls: number };

// ---------- AI interaction log (every model call: exact request body and the response it streamed) ----------

/** What a logged model call belongs to: an agent run, a Copilot chat, a document read job, or anything else. */
export type AiLogKind = "run" | "chat" | "document" | "other";

export interface AiConversationMeta {
  kind: AiLogKind;
  id: string;
  label?: string;
  /** Username the conversation acts for (agent runs and Copilot chats). */
  owner?: string;
  firstAt: string;
  lastAt: string;
  calls: number;
  errors: number;
  inputTokens: number;
  outputTokens: number;
  model?: string;
}

/** One content block the model streamed back (assembled from the stream parts). */
export type AiResponseBlock =
  | { type: "text"; text: string; providerMetadata?: unknown }
  | { type: "reasoning"; text: string; providerMetadata?: unknown }
  | { type: "tool-call"; toolCallId: string; toolName: string; input: unknown; providerExecuted?: boolean }
  | { type: string; [key: string]: unknown };

export interface AiCallResponse {
  id?: string;
  modelId?: string;
  timestamp?: string;
  content: AiResponseBlock[];
  finishReason?: { unified?: string; raw?: string };
  usage?: unknown;
  providerMetadata?: unknown;
  warnings?: unknown[];
  /** Provider events that are not content (e.g. Anthropic's message_start with the first usage figures). */
  events?: unknown[];
  /** The provider's request id (response header), for support cases. */
  requestId?: string;
}

export interface AiCallSummary {
  seq: number;
  at: string;
  finishedAt?: string;
  durationMs?: number;
  provider: string;
  model: string;
  status: "ok" | "error" | "aborted";
  error?: string;
  finishReason?: string;
  inputTokens?: number;
  outputTokens?: number;
  messages: number;
  /** Messages this call added to the conversation (the rest were sent before). */
  newMessages: number;
  tools: number;
  /** Short preview of what came back: text start or the tools called. */
  preview?: string;
}

/** A logged call as served to the UI: the full request body (as sent to the provider, large base64 data omitted). */
export interface AiCallRecord extends AiCallSummary {
  url?: string;
  request: unknown;
  response?: AiCallResponse;
}
