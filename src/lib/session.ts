import "server-only";
import { headers } from "next/headers";
import { authenticateRequest, cookieValue, displayName, getUserRecord, userRole, VIEW_AS_COOKIE, type UserRole } from "./users";

/** The signed-in username for this request (session cookie or Basic auth header, verified), or null. */
export async function currentUser(): Promise<string | null> {
  return authenticateRequest(await headers());
}

export interface PortalSession {
  user: string;
  name: string;
  role: UserRole;
  /** Investor logins: their investor profile. */
  investorId?: string;
  /**
   * Admins only: the investor whose portal they are viewing (ip_view_as cookie). The actor and the access scope stay
   * the admin's (SPEC §6) — pages just render that investor's data, and actions are recorded "on behalf of".
   */
  viewAs?: { investorId: string; name: string };
}

/**
 * The signed-in person with role and impersonation state. `viewAsName` resolves the investor's display name (pass
 * a lookup to avoid importing the db here; /api/me does).
 */
export async function currentSession(viewAsName?: (investorId: string) => string | undefined): Promise<PortalSession | null> {
  const h = await headers();
  const user = await authenticateRequest(h);
  if (!user) return null;
  const role = userRole(user);
  const s: PortalSession = { user, name: displayName(user), role };
  if (role === "investor") s.investorId = getUserRecord(user)?.investorId;
  else {
    const viewAs = cookieValue(h.get("cookie"), VIEW_AS_COOKIE);
    if (viewAs && /^inv_[a-z0-9_]+$/i.test(viewAs)) {
      const name = viewAsName ? viewAsName(viewAs) : viewAs;
      if (name) s.viewAs = { investorId: viewAs, name };
    }
  }
  return s;
}

/** The signed-in admin's username, or null (not signed in, or an investor). */
export async function currentAdmin(): Promise<string | null> {
  const user = await currentUser();
  return user && userRole(user) === "admin" ? user : null;
}

export const unauthorized = () => Response.json({ error: "Not signed in" }, { status: 401 });
export const notFound = (what = "Not found") => Response.json({ error: what }, { status: 404 });
export const forbidden = (why: string) => Response.json({ error: why }, { status: 403 });
/** For admin-only route handlers: 401 when not signed in, 403 for investors. */
export async function adminGuard(): Promise<{ user: string } | Response> {
  const user = await currentUser();
  if (!user) return unauthorized();
  if (userRole(user) !== "admin") return forbidden("Only advisors can do this");
  return { user };
}
