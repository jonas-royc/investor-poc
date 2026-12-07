import { getAiCall } from "@/lib/ai-log";
import { adminGuard, notFound } from "@/lib/session";

export const dynamic = "force-dynamic";

/** One model call: the full request sent to the provider and the response it streamed back. */
export async function GET(_req: Request, { params }: { params: Promise<{ kind: string; id: string; seq: string }> }) {
  const g = await adminGuard();
  if (g instanceof Response) return g;
  const { kind, id, seq } = await params;
  const call = await getAiCall(kind, decodeURIComponent(id), Number(seq));
  return call ? Response.json(call) : notFound("Call not found");
}
