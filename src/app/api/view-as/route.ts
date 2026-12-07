import { BASE } from "@/lib/base";
import { userActor } from "@/lib/portal/audit";
import { db, ready } from "@/lib/portal/db";
import { executeTool } from "@/lib/portal/tools";
import { adminGuard } from "@/lib/session";
import { VIEW_AS_COOKIE } from "@/lib/users";

export const dynamic = "force-dynamic";

/**
 * Impersonation (SPEC §6): an admin views the investor portal as an investor.
 *   POST   { investorId }  → sets the ip_view_as cookie (audited via record_impersonation)
 *   DELETE                 → stops viewing as
 * The actor and access scope stay the admin's; investor pages read the cookie (usePortalContext) to pick the investor,
 * and every action is recorded "on behalf of" that investor.
 */
export async function POST(req: Request) {
  const g = await adminGuard();
  if (g instanceof Response) return g;
  await ready();
  const { investorId } = (await req.json().catch(() => ({}))) as { investorId?: string };
  const inv = db().investors.find((i) => i.id === investorId);
  if (!inv) return Response.json({ error: "Investor not found" }, { status: 404 });
  const r = await executeTool("record_impersonation", { investorId: inv.id, action: "enter" }, userActor(g.user));
  if (!r.ok) return Response.json({ error: r.error }, { status: 400 });
  return Response.json(
    { viewAs: { investorId: inv.id, name: inv.name }, redirect: "/" },
    { headers: { "set-cookie": `${VIEW_AS_COOKIE}=${inv.id}; Path=${BASE || "/"}; HttpOnly; SameSite=Lax; Max-Age=${8 * 3600}` } },
  );
}

export async function DELETE(req: Request) {
  const g = await adminGuard();
  if (g instanceof Response) return g;
  await ready();
  const cookie = req.headers.get("cookie") ?? "";
  const current = /(?:^|;\s*)ip_view_as=([^;]+)/.exec(cookie)?.[1];
  if (current && db().investors.some((i) => i.id === current)) await executeTool("record_impersonation", { investorId: current, action: "leave" }, userActor(g.user));
  return Response.json({ ok: true, redirect: "/admin" }, { headers: { "set-cookie": `${VIEW_AS_COOKIE}=; Path=${BASE || "/"}; HttpOnly; SameSite=Lax; Max-Age=0` } });
}
