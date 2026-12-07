import "server-only";
import { z } from "zod";
import { audit, userActor } from "./portal/audit";
import { db, nowIso, persist, ready } from "./portal/db";
import { agentTools } from "./portal/tools";
import { AGENT_ICONS, type AgentDefinition } from "./types";

export const agentChangesSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  description: z.string().max(400).optional(),
  icon: z.enum(AGENT_ICONS).optional(),
  instructions: z.string().min(20).optional(),
  tools: z.array(z.string()).optional(),
  codeExecution: z.boolean().optional(),
  effort: z.enum(["low", "medium", "high"]).optional(),
  maxSteps: z.number().int().min(1).max(100).optional(),
  starterTasks: z.array(z.string()).max(6).optional(),
  enabled: z.boolean().optional(),
});

export async function listAgents(): Promise<AgentDefinition[]> {
  await ready();
  return db().agents;
}

export async function getAgent(id: string): Promise<AgentDefinition | undefined> {
  await ready();
  return db().agents.find((a) => a.id === id);
}

/** Edit an agent: every change is a new version with a snapshot of what it replaced. */
export async function updateAgent(id: string, changes: z.infer<typeof agentChangesSchema>, summary: string, by: string) {
  await ready();
  const agent = db().agents.find((a) => a.id === id);
  if (!agent) throw new Error(`No agent ${id}`);
  if (changes.tools) {
    // Tools that don't exist (yet) are allowed in seeds but not in edits made in the UI.
    const valid = new Set(agentTools().map((t) => t.name));
    const bad = changes.tools.filter((t) => !valid.has(t) && !agent.tools.includes(t));
    if (bad.length) throw new Error(`Unknown or user-only tools: ${bad.join(", ")}`);
  }
  const previous = { name: agent.name, description: agent.description, instructions: agent.instructions, tools: agent.tools, effort: agent.effort, maxSteps: agent.maxSteps, codeExecution: agent.codeExecution };
  const onlyToggle = Object.keys(changes).every((k) => k === "enabled");
  Object.assign(agent, Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)));
  agent.updatedAt = nowIso();
  if (!onlyToggle) {
    agent.version += 1;
    agent.history.push({ version: agent.version, at: agent.updatedAt, by, summary: summary || "Updated", previous });
  }
  const fields = Object.keys(changes).filter((k) => (changes as Record<string, unknown>)[k] !== undefined);
  audit(
    { actor: userActor(by) },
    onlyToggle ? "agent.toggle" : "agent.update",
    "agent",
    agent.id,
    undefined,
    onlyToggle ? `${agent.enabled ? "Enabled" : "Disabled"} agent ${agent.name}` : `Updated agent ${agent.name} to v${agent.version} (${fields.join(", ")})${summary ? `: ${summary}` : ""}`,
  );
  persist();
  return agent;
}
