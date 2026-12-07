import { startPlannedRun } from "@/lib/ai-runs";
import { rememberOrigin } from "@/lib/origin";
import { db, ready } from "@/lib/portal/db";
import { adminGuard } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * Start an agent from an inline AI button (AgentRunButton) — advisors only. Like POST /api/agents/<id>/runs, plus an
 * optional investorId (the run is linked to that investor, shows on their page) and a short label for the run list.
 * Body: { agentId, task, investorId?, refId?, label? } → { runId }.
 */
export async function POST(req: Request) {
  rememberOrigin(req);
  const g = await adminGuard();
  if (g instanceof Response) return g;
  const { agentId, task, investorId, refId, label } = (await req.json().catch(() => ({}))) as { agentId?: string; task?: string; investorId?: string; refId?: string; label?: string };
  if (!agentId || !task?.trim()) return Response.json({ error: "agentId and task are required" }, { status: 400 });
  await ready();
  if (investorId && !db().investors.some((i) => i.id === investorId)) return Response.json({ error: "Investor not found" }, { status: 404 });
  try {
    const runId = await startPlannedRun({ agentId, task: task.trim(), owner: g.user, investorId, trigger: { kind: "inline", refId: refId ?? investorId, label: label?.slice(0, 80) } });
    return Response.json({ runId });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}
