import "server-only";
import { db, settings } from "./portal/db";
import type { Actor, Settings } from "./portal/types";

/**
 * Event-driven automations: the system hands work to AI agents as soon as it arrives.
 * Area code calls `startAutomation` (typically from a tool's `after` hook) after an event: KYC documents uploaded for
 * prefill, an onboarding submitted, a document published, an investor message received. Each automation can be
 * switched off under Settings → Automations. Agents' own actions never trigger automations, which prevents loops.
 *
 * Scope: by default the run acts for the person who caused the event (an investor ⇒ investor-scoped run). Pass
 * `runAs: "system"` for advisor-side work the investor's action triggers (e.g. the KYC pre-check after an investor
 * submits): the run is then admin-scoped. Pass `investorId` so the run is linked to the investor it is about.
 */
export async function startAutomation(opts: {
  setting: keyof Settings["automations"];
  agentId: string;
  task: string;
  actor: Actor;
  trigger: { kind: string; refId?: string; label?: string };
  runAs?: string;
  investorId?: string;
}): Promise<string | null> {
  if (opts.actor.type === "agent" || !settings().automations[opts.setting]) return null;
  const agent = db().agents.find((a) => a.id === opts.agentId && a.enabled);
  if (!agent) return null;
  const { startAgentRun } = await import("./runner");
  const owner = opts.runAs ?? (opts.actor.type === "user" ? opts.actor.id : (opts.actor.onBehalfOf ?? "system"));
  return startAgentRun(agent, opts.task, "automation", owner, opts.trigger, { investorId: opts.investorId }).run.id;
}
