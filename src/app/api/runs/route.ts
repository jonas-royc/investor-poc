import { listRuns } from "@/lib/runner";
import { adminGuard } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const g = await adminGuard();
  if (g instanceof Response) return g;
  const url = new URL(req.url);
  const runs = await listRuns({
    agentId: url.searchParams.get("agentId") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
    limit: Number(url.searchParams.get("limit")) || 100,
  });
  return Response.json(runs);
}
