import { deleteChat, getChat } from "@/lib/chats";
import { currentUser, unauthorized } from "@/lib/session";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const user = await currentUser();
  if (!user) return unauthorized();
  const { id } = await params;
  return Response.json((await getChat(user, id)) ?? { id, messages: [] });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const user = await currentUser();
  if (!user) return unauthorized();
  await deleteChat(user, (await params).id);
  return Response.json({ ok: true });
}
