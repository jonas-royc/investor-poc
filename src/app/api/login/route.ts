import { BASE } from "@/lib/base";
import { audit, userActor } from "@/lib/portal/audit";
import { db, persist, ready } from "@/lib/portal/db";
import { getUserRecord, SESSION_COOKIE, SESSION_MAX_AGE, VIEW_AS_COOKIE, createSessionToken, userRole, verifyPassword } from "@/lib/users";

export const dynamic = "force-dynamic";

/**
 * Sign in: { username, password } → session cookie + { user, role, investorId?, redirect }.
 * `redirect` is where the role lands: investors on "/" (investor portal), admins on "/admin".
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { username?: string; password?: string };
  const username = body.username?.trim().toLowerCase();
  const password = body.password;
  const user = username && password ? await verifyPassword(username, password) : null;
  await ready();
  if (!user) {
    // Failed sign-ins are logged (username as typed, truncated), never the password.
    audit({ actor: { type: "system", id: "auth", name: "Sign-in" } }, "auth.login_failed", "user", undefined, undefined, `Failed sign-in for "${(username ?? "").slice(0, 40)}"`);
    persist();
    return Response.json({ error: "Wrong username or password" }, { status: 401 });
  }
  const role = userRole(user);
  const investorId = role === "investor" ? getUserRecord(user)?.investorId : undefined;
  if (investorId) {
    const inv = db().investors.find((i) => i.id === investorId);
    if (inv) inv.lastLoginAt = new Date().toISOString();
  }
  audit({ actor: userActor(user) }, "auth.login", "user", user, investorId, `${userActor(user).name} signed in`, undefined, { feed: false });
  persist();
  // Behind a TLS-terminating proxy (Caddy) the request arrives over http; trust its forwarded proto.
  const https = req.headers.get("x-forwarded-proto") === "https" || new URL(req.url).protocol === "https:";
  const secure = https ? "; Secure" : "";
  const path = BASE || "/";
  const headers = new Headers();
  headers.append("set-cookie", `${SESSION_COOKIE}=${createSessionToken(user)}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE}${secure}`);
  headers.append("set-cookie", `${VIEW_AS_COOKIE}=; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=0`);
  return Response.json({ user, role, investorId, redirect: role === "investor" ? "/" : "/admin" }, { headers });
}
