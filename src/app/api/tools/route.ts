import { scopeFor } from "@/lib/portal/access";
import { userActor } from "@/lib/portal/audit";
import { ready } from "@/lib/portal/db";
import { toolCatalog } from "@/lib/portal/tools";
import { currentUser, unauthorized } from "@/lib/session";

export const dynamic = "force-dynamic";

/** The tool catalog the signed-in person can use (admins: all; investors: audience "all"/"user" tools), with effect and approval policy. */
export async function GET() {
  const user = await currentUser();
  if (!user) return unauthorized();
  await ready();
  return Response.json(toolCatalog(scopeFor(userActor(user))));
}
