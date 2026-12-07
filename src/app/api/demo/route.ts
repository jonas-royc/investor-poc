import { ready, reseedDemo } from "@/lib/portal/db";
import { clearRuns, hasActiveRuns } from "@/lib/runner";
import { adminGuard } from "@/lib/session";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Demo data controls (admins only; not exposed to agents or MCP).
 *   { action: "reset", keepAgents?: boolean }  rebuild the original demo state (keeps accounts, API keys, settings)
 */
export async function POST(req: Request) {
  const g = await adminGuard();
  if (g instanceof Response) return g;
  const { action, keepAgents = true } = (await req.json().catch(() => ({}))) as { action?: string; keepAgents?: boolean };
  await ready();
  try {
    if (action === "reset") {
      if (hasActiveRuns()) return Response.json({ error: "Agents are still running — wait for them to finish or stop them first" }, { status: 409 });
      await reseedDemo({ keepAgents });
      const removed = await clearRuns();
      return Response.json({ summary: `Demo data reset to the starting state. ${removed} agent runs cleared.` });
    }
    return Response.json({ error: "action must be reset" }, { status: 400 });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
