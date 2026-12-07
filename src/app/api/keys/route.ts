import { audit, userActor } from "@/lib/portal/audit";
import { db, persist, ready } from "@/lib/portal/db";
import { createApiKey, revokeApiKey } from "@/lib/mcp-auth";
import { currentUser, unauthorized } from "@/lib/session";
import { userRole } from "@/lib/users";

export const dynamic = "force-dynamic";

/**
 * API keys for external MCP clients. The secret is shown once, at creation. A key acts with its owner's role and
 * scope: admins see and revoke every key; investors only their own.
 */
export async function GET() {
  const user = await currentUser();
  if (!user) return unauthorized();
  await ready();
  const admin = userRole(user) === "admin";
  return Response.json(db().apiKeys.filter((k) => admin || k.owner === user).map(({ hash: _h, ...k }) => k));
}

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return unauthorized();
  await ready();
  const { name } = (await req.json()) as { name?: string };
  const { key, secret } = await createApiKey(user, name ?? "MCP client");
  audit({ actor: userActor(user) }, "apikey.create", "api_key", key.id, undefined, `Created API key "${key.name}" (${key.prefix}…)`);
  persist();
  const { hash: _h, ...pub } = key;
  return Response.json({ key: pub, secret });
}

export async function DELETE(req: Request) {
  const user = await currentUser();
  if (!user) return unauthorized();
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return Response.json({ error: "id is required" }, { status: 400 });
  await ready();
  const key = db().apiKeys.find((k) => k.id === id);
  if (!key || (userRole(user) !== "admin" && key.owner !== user)) return Response.json({ error: "API key not found" }, { status: 404 });
  await revokeApiKey(id);
  audit({ actor: userActor(user) }, "apikey.revoke", "api_key", id, undefined, `Revoked API key "${key.name}" (${key.prefix}…)`);
  persist();
  return Response.json({ ok: true });
}
