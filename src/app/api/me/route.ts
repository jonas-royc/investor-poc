import { db, ready } from "@/lib/portal/db";
import { currentSession, unauthorized } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * The signed-in person: { user, username, name, role, investorId?, investorName?, viewAs? }.
 * `viewAs` is set when an admin is viewing the investor portal as an investor (ip_view_as cookie; POST /api/view-as).
 */
export async function GET() {
  await ready();
  const s = await currentSession((id) => db().investors.find((i) => i.id === id)?.name);
  if (!s) return unauthorized();
  const investorName = s.investorId ? db().investors.find((i) => i.id === s.investorId)?.name : undefined;
  return Response.json({ user: s.user, username: s.user, name: s.name, role: s.role, investorId: s.investorId, investorName, viewAs: s.viewAs });
}
