import { planSummaryRun, startPlannedRun, type SummaryKind } from "@/lib/ai-runs";
import { rememberOrigin } from "@/lib/origin";
import { currentUser, unauthorized } from "@/lib/session";

export const dynamic = "force-dynamic";

const KINDS: SummaryKind[] = ["investor", "document", "dashboard", "portfolio"];

/**
 * (Re)generate an AI summary card (AiSummaryCard): starts the agent that writes it and returns the run id to follow.
 * Body: { kind: "investor" | "document" | "dashboard" | "portfolio", id? }. Advisor-only kinds are refused for
 * investors; investors can only summarise their own documents and portfolio (runs act in their own scope).
 */
export async function POST(req: Request) {
  rememberOrigin(req);
  const user = await currentUser();
  if (!user) return unauthorized();
  const { kind, id } = (await req.json().catch(() => ({}))) as { kind?: SummaryKind; id?: string };
  if (!kind || !KINDS.includes(kind)) return Response.json({ error: "kind must be investor, document, dashboard or portfolio" }, { status: 400 });
  try {
    const plan = await planSummaryRun(user, kind, id);
    const runId = await startPlannedRun(plan);
    return Response.json({ runId, agentId: plan.agentId });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return Response.json({ error: msg }, { status: /not found/i.test(msg) ? 404 : /only advisors/i.test(msg) ? 403 : 400 });
  }
}
