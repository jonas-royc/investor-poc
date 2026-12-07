import { listChats } from "@/lib/chats";
import { currentUser, unauthorized } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await currentUser();
  if (!user) return unauthorized();
  return Response.json(await listChats(user));
}
