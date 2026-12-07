import { listAiConversations } from "@/lib/ai-log";
import { adminGuard } from "@/lib/session";
import type { AiLogKind } from "@/lib/types";

export const dynamic = "force-dynamic";

/** Logged AI conversations (newest first). `?kinds=chat,document` narrows the kinds. */
export async function GET(req: Request) {
  const g = await adminGuard();
  if (g instanceof Response) return g;
  const kinds = new URL(req.url).searchParams.get("kinds")?.split(",").filter(Boolean) as AiLogKind[] | undefined;
  return Response.json(await listAiConversations(kinds?.length ? kinds : undefined));
}
