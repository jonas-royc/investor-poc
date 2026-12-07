import { BASE } from "@/lib/base";
import { audit, userActor } from "@/lib/portal/audit";
import { persist, ready } from "@/lib/portal/db";
import { currentUser } from "@/lib/session";
import { SESSION_COOKIE, VIEW_AS_COOKIE } from "@/lib/users";

export const dynamic = "force-dynamic";

export async function POST() {
  const user = await currentUser();
  if (user) {
    await ready();
    audit({ actor: userActor(user) }, "auth.logout", "user", user, undefined, `${userActor(user).name} signed out`);
    persist();
  }
  const path = BASE || "/";
  const headers = new Headers();
  headers.append("set-cookie", `${SESSION_COOKIE}=; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=0`);
  headers.append("set-cookie", `${VIEW_AS_COOKIE}=; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=0`);
  return Response.json({ ok: true }, { headers });
}
