import { NextResponse, type NextRequest } from "next/server";
import { BASE } from "@/lib/base";
import { authenticateRequest, ensureDemoUsers, loadUsers, userRole } from "@/lib/users";

/**
 * Authentication and role routing in front of every page and API route.
 * - People sign in on /login (session cookie ip_session); scripts can send Basic auth (curl -u).
 * - Accounts live in data/users.json with a role (admin | investor). The demo logins are created when none exist.
 * - Investors may not open /admin/* (redirected to /) nor the admin-only APIs (403). Admins land on /admin; they see
 *   the investor portal only while "viewing as" an investor (the (investor) layout enforces that).
 * - Route handlers verify again (session + role + data scope), so nothing trusts a client-set header.
 * - Public: /login, health, MCP (authenticates itself), and invite acceptance (/invite/<token>, /api/invite/*).
 * We never send WWW-Authenticate, so browsers never show their native sign-in dialog.
 */
const PUBLIC = new Set(["/api/health", "/api/mcp", "/login", "/api/login", "/api/logout"]);
const PUBLIC_PREFIXES = ["/invite/", "/api/invite/", "/api/ai/dl/" /* Area D: short-lived document links (token = authorisation) */];
/** APIs only admins may call (handlers check too). /api/runs/<id> and its stream stay open: investors may follow their own runs. */
const ADMIN_API_PREFIXES = ["/api/agents", "/api/ai-log", "/api/sandbox", "/api/settings", "/api/demo", "/api/view-as"];

function isAdminApi(p: string): boolean {
  if (ADMIN_API_PREFIXES.some((x) => p === x || p.startsWith(`${x}/`))) return true;
  // The run list and run control are admin-only; a single run (and its stream) is checked by the handler.
  if (p === "/api/runs") return true;
  if (/^\/api\/runs\/[^/]+\/(cancel|files)(\/|$)/.test(p)) return true;
  return false;
}

export async function proxy(req: NextRequest) {
  // In the proxy the pathname still includes the basePath (when serving under a sub-path); compare without it.
  const raw = req.nextUrl.pathname;
  const p = BASE && raw.startsWith(BASE) ? raw.slice(BASE.length) || "/" : raw;
  if (PUBLIC.has(p) || PUBLIC_PREFIXES.some((x) => p.startsWith(x))) return NextResponse.next();
  if (!loadUsers().length) ensureDemoUsers();
  const user = await authenticateRequest(req.headers);
  if (!user) {
    if (p.startsWith("/api/")) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
    // `next` is relative to the base path; the login page adds BASE back.
    const login = new URL(`${BASE}/login`, req.url);
    if (p !== "/") login.searchParams.set("next", `${p}${req.nextUrl.search}`);
    return NextResponse.redirect(login);
  }
  if (userRole(user) !== "admin") {
    if (p.startsWith("/api/") && isAdminApi(p)) return NextResponse.json({ error: "Only advisors can do this" }, { status: 403 });
    if (p === "/admin" || p.startsWith("/admin/")) return NextResponse.redirect(new URL(`${BASE}/`, req.url));
  }
  return NextResponse.next();
}

export const config = {
  // "/" is listed explicitly: under a basePath the second pattern requires a trailing slash, so the bare
  // base path (/apps/investor-portal) would otherwise skip authentication.
  matcher: ["/", "/((?!_next/|favicon.ico|icon.png|royc-logo.png|royc-wordmark.png).*)"],
};
