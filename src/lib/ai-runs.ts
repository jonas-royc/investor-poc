import "server-only";
import { getUserRecord, loadUsers } from "./users";
import { canSeeDocument, scopeFor } from "./portal/access";
import { userActor } from "./portal/audit";
import { db, ready } from "./portal/db";
import type { Run } from "./types";

/**
 * Area D — starting agents from inline AI widgets (AgentRunButton, AiSummaryCard) and the investor-safe view of a run.
 *
 * Investor-side runs are started on behalf of the investor and visible to them only as results (SPEC §8.3): an
 * investor following a run gets its status and — only when the run acted in their own scope — its final message.
 * Full run logs (tool calls, reasoning) stay admin-only.
 */

export type SummaryKind = "investor" | "document" | "dashboard" | "portfolio";

/** The investor's own login, so investor-side runs act in the investor's scope (never seeing advisor-only data). */
export function investorUsername(investorId: string): string | undefined {
  const inv = db().investors.find((i) => i.id === investorId);
  if (inv?.username && getUserRecord(inv.username)?.investorId === investorId) return inv.username;
  return loadUsers().find((u) => u.role === "investor" && u.investorId === investorId)?.username;
}

export interface RunPlan {
  agentId: string;
  task: string;
  owner: string;
  investorId?: string;
  trigger: { kind: string; refId?: string; label?: string };
}

/** Work out which agent writes a summary card, as whom, with which task. Throws a readable Error when not allowed. */
export async function planSummaryRun(user: string, kind: SummaryKind, id?: string): Promise<RunPlan> {
  await ready();
  const s = db();
  const scope = scopeFor(userActor(user));
  const admin = scope.kind === "admin";
  const ownInvestor = scope.kind === "investor" ? scope.investorId : null;
  switch (kind) {
    case "dashboard":
      if (!admin) throw new Error("Only advisors can refresh the briefing");
      return { agentId: "advisor-briefing", task: "Write today's briefing for the advisor dashboard.", owner: user, trigger: { kind: "summary", label: "Dashboard briefing" } };
    case "investor": {
      if (!admin) throw new Error("Only advisors can refresh this summary");
      const inv = s.investors.find((i) => i.id === id);
      if (!inv) throw new Error("Investor not found");
      return { agentId: "investor-snapshot", task: `Refresh the AI summary card for ${inv.name} (${inv.id}).`, owner: user, investorId: inv.id, trigger: { kind: "summary", refId: inv.id, label: inv.name } };
    }
    case "document": {
      const d = s.documents.find((x) => x.id === id);
      if (!d || !canSeeDocument({ scope }, d)) throw new Error("Document not found");
      const investorId = d.investorId ?? s.accounts.find((a) => a.id === d.accountId)?.investorId ?? s.holdings.find((h) => h.id === d.holdingId)?.investorId;
      // Shared fund documents (data room) are summarised once for everyone: only advisors may (re)generate them.
      if (!admin && (!investorId || investorId !== ownInvestor)) throw new Error("Only your advisor can write the summary of a shared fund document — use “Ask about this document” instead");
      return { agentId: "document-explainer", task: `Write a plain-language summary for document ${d.id} ("${d.title}").`, owner: user, investorId, trigger: { kind: "summary", refId: d.id, label: d.title } };
    }
    case "portfolio": {
      if (!admin && id && id !== ownInvestor) throw new Error("Investor not found"); // never another investor's card
      const investorId = admin ? id : (ownInvestor ?? undefined);
      const inv = s.investors.find((i) => i.id === investorId);
      if (!inv) throw new Error("Investor not found");
      // Always in the investor's own scope, so the card can never contain advisor-only facts.
      const owner = admin ? investorUsername(inv.id) : user;
      if (!owner) throw new Error(`${inv.name} has no portal login yet — the insight card runs in the investor's own scope`);
      return { agentId: "portfolio-insight", task: `Write the home insight card for ${inv.name} (${inv.id}).`, owner, investorId: inv.id, trigger: { kind: "summary", refId: inv.id, label: admin ? `${inv.name} · requested by ${user}` : inv.name } };
    }
  }
}

/** Start a planned run. */
export async function startPlannedRun(plan: RunPlan, source: Run["source"] = "user"): Promise<string> {
  await ready();
  const agent = db().agents.find((a) => a.id === plan.agentId);
  if (!agent) throw new Error(`Agent ${plan.agentId} is not installed`);
  if (!agent.enabled) throw new Error(`${agent.name} is disabled`);
  const { startAgentRun } = await import("./runner");
  return startAgentRun(agent, plan.task, source, plan.owner, plan.trigger, { investorId: plan.investorId }).run.id;
}

/** What an investor may see of a run started for them: status and, for runs in their own scope, the final message. */
export function investorRunView<T extends Partial<Run>>(run: T, user: string): T {
  const own = run.owner === user;
  return {
    ...run,
    task: own ? run.task : undefined,
    owner: own ? run.owner : "advisor",
    events: [],
    result: own ? run.result : undefined,
    error: run.error ? "The assistant could not finish this task." : undefined,
    files: undefined,
    usage: undefined,
  } as T;
}
