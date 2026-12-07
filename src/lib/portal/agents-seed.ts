import "server-only";
import type { AgentDefinition } from "../types";
import { ADMIN_AGENTS } from "./agents/admin";
import { AI_AGENTS } from "./agents/ai";
import { INVESTOR_AGENTS } from "./agents/investor";
import { ONBOARDING_AGENTS } from "./agents/onboarding";

export type AgentSeed = Omit<AgentDefinition, "version" | "history" | "createdAt" | "updatedAt" | "builtIn" | "enabled">;

/**
 * Built-in agents. Each area contributes its specialists in ./agents/<area>.ts. Tool names may reference tools that
 * don't exist yet (TOOL NAME CONTRACT in docs/FOUNDATION.md): the MCP server simply doesn't offer missing tools.
 * agents-sync.ts adds new seeds and updates unedited ones at startup and on every demo reset.
 */
export const AGENT_SEEDS: AgentSeed[] = [...ONBOARDING_AGENTS, ...ADMIN_AGENTS, ...INVESTOR_AGENTS, ...AI_AGENTS];
