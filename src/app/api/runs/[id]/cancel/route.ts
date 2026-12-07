import { cancelRun } from "@/lib/runner";
import { adminGuard } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await adminGuard();
  if (g instanceof Response) return g;
  return Response.json({ cancelled: cancelRun((await params).id) });
}
