import { getAgent } from "@/lib/agents";
import { rememberOrigin } from "@/lib/origin";
import { startAgentRun } from "@/lib/runner";
import { adminGuard, notFound } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  rememberOrigin(req);
  const g = await adminGuard();
  if (g instanceof Response) return g;
  const user = g.user;
  const agent = await getAgent((await params).id);
  if (!agent) return notFound("Agent not found");
  if (!agent.enabled) return Response.json({ error: "This agent is disabled" }, { status: 400 });
  const { task } = (await req.json()) as { task?: string };
  if (!task?.trim()) return Response.json({ error: "task is required" }, { status: 400 });
  const { run } = startAgentRun(agent, task.trim(), "user", user);
  return Response.json({ runId: run.id });
}
