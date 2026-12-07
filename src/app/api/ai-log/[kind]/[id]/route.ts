import { getAiConversation } from "@/lib/ai-log";
import { adminGuard, notFound } from "@/lib/session";

export const dynamic = "force-dynamic";

/** The model calls of one conversation (a run id, `<user>__<chatId>`, a document job key), without their bodies. */
export async function GET(_req: Request, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const g = await adminGuard();
  if (g instanceof Response) return g;
  const { kind, id } = await params;
  const conversation = await getAiConversation(kind, decodeURIComponent(id));
  return conversation ? Response.json(conversation) : notFound("Unknown AI log kind");
}
