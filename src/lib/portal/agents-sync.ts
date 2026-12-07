import "server-only";
import type { AgentDefinition } from "../types";
import { AGENT_SEEDS } from "./agents-seed";
import type { DbState } from "./db";

const PRODUCT_FIELDS = ["name", "icon", "description", "instructions", "tools", "codeExecution", "effort", "maxSteps", "starterTasks", "trigger"] as const;

/**
 * Bring built-in agents in an existing install up to date with this release: add new built-in agents, and update
 * built-in agents nobody has edited (empty history). Agents a person has changed are left alone.
 * Returns true when something changed.
 */
export function syncBuiltInAgents(state: DbState): boolean {
  let changed = false;
  const now = new Date().toISOString();
  for (const seed of AGENT_SEEDS) {
    const existing = state.agents.find((a) => a.id === seed.id);
    if (!existing) {
      state.agents.push({ ...seed, builtIn: true, enabled: true, version: 1, history: [], createdAt: now, updatedAt: now } as AgentDefinition);
      changed = true;
      continue;
    }
    if (!existing.builtIn || existing.history.length > 0) continue;
    for (const f of PRODUCT_FIELDS) {
      const next = (seed as Partial<AgentDefinition>)[f];
      if (JSON.stringify(existing[f]) !== JSON.stringify(next)) {
        (existing as unknown as Record<string, unknown>)[f] = next;
        existing.updatedAt = now;
        changed = true;
      }
    }
  }
  return changed;
}
