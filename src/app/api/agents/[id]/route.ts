import { agentChangesSchema, getAgent, updateAgent } from "@/lib/agents";
import { adminGuard, notFound } from "@/lib/session";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const g = await adminGuard();
  if (g instanceof Response) return g;
  const agent = await getAgent((await params).id);
  return agent ? Response.json(agent) : notFound("Agent not found");
}

export async function PATCH(req: Request, { params }: Ctx) {
  const g = await adminGuard();
  if (g instanceof Response) return g;
  const user = g.user;
  const body = (await req.json()) as Record<string, unknown>;
  const { summary, ...rest } = body;
  const parsed = agentChangesSchema.safeParse(rest);
  if (!parsed.success) return Response.json({ error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") }, { status: 400 });
  try {
    const agent = await updateAgent((await params).id, parsed.data, String(summary ?? ""), user);
    return Response.json({ agent });
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}
