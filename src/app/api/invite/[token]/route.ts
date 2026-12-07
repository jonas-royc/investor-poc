import { BASE } from "@/lib/base";
import { audit, userActor } from "@/lib/portal/audit";
import { notifyAdmins } from "@/lib/portal/common";
import { triggerInviteAccepted } from "@/lib/portal/ai-triggers";
import { db, nowIso, persist, ready } from "@/lib/portal/db";
import type { Invite } from "@/lib/portal/types";
import { SESSION_COOKIE, SESSION_MAX_AGE, USERNAME_RE, VIEW_AS_COOKIE, createSessionToken, displayName, getUserRecord, loadUsers, upsertUser } from "@/lib/users";

export const dynamic = "force-dynamic";

/**
 * Public invite acceptance (Area C). No session needed — the token is the credential.
 *   GET  /api/invite/<token>  → invitation details for the landing page (never the token of another invite)
 *   POST /api/invite/<token>  { username, password } → creates the investor login (role investor, linked to the
 *        investor profile), marks the invite accepted, signs the person in and returns where to go (their onboarding).
 */

const today = () => new Date().toISOString().slice(0, 10);
const status = (iv: Invite) => (iv.status === "sent" && iv.expiresAt < today() ? "expired" : iv.status);

function suggestUsername(iv: Invite): string {
  const taken = new Set(loadUsers().map((u) => u.username));
  const base =
    iv.email
      .split("@")[0]
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 28) || "investor";
  let name = /^[a-z0-9]/.test(base) ? base : `i-${base}`;
  for (let n = 2; taken.has(name); n++) name = `${base.slice(0, 26)}-${n}`;
  return name;
}

function findInvite(token: string) {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(token)) return undefined;
  return db().invites.find((x) => x.token === token);
}

/** Where a newly signed-up investor lands: their unfinished onboarding, or "add an account" when they have none. */
function landing(investorId: string): string {
  const accs = db().accounts.filter((a) => a.investorId === investorId);
  const open = accs.find((a) => ["draft", "onboarding", "changes_requested"].includes(a.status));
  if (open) {
    const step = open.onboarding.sequence.find((x) => !open.onboarding.completedStepIds.includes(x)) ?? open.onboarding.sequence[0];
    return step ? `/accounts/${open.id}/onboarding/${step}` : `/accounts/${open.id}/onboarding`;
  }
  return accs.length ? "/" : "/accounts/new?welcome=1";
}

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  await ready();
  const iv = findInvite(token);
  if (!iv) return Response.json({ error: "This invitation link is not valid." }, { status: 404 });
  const inv = db().investors.find((x) => x.id === iv.investorId);
  return Response.json({
    status: status(iv),
    name: iv.name,
    email: iv.email,
    subject: iv.subject,
    message: iv.status === "sent" ? iv.message : undefined,
    expiresAt: iv.expiresAt,
    advisorName: displayName(iv.invitedBy),
    profileName: inv?.name,
    profileType: inv?.type,
    organisation: inv && inv.type === "organization" ? inv.name : undefined,
    suggestedUsername: iv.status === "sent" ? suggestUsername(iv) : undefined,
    acceptedUsername: iv.status === "accepted" ? iv.username : undefined,
  });
}

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  await ready();
  const iv = findInvite(token);
  if (!iv) return Response.json({ error: "This invitation link is not valid." }, { status: 404 });
  const st = status(iv);
  if (st !== "sent") return Response.json({ error: st === "accepted" ? "This invitation has already been accepted — sign in instead." : st === "expired" ? "This invitation has expired. Ask your advisor to send a new one." : "This invitation is no longer valid." }, { status: 410 });
  const body = (await req.json().catch(() => ({}))) as { username?: string; password?: string; acceptTerms?: boolean };
  const username = (body.username ?? "").trim().toLowerCase();
  const password = body.password ?? "";
  if (!USERNAME_RE.test(username)) return Response.json({ error: "Username: 1–32 lowercase letters, digits or dashes, starting with a letter or digit." }, { status: 400 });
  if (getUserRecord(username)) return Response.json({ error: `The username "${username}" is taken — choose another.` }, { status: 409 });
  if (password.length < 10) return Response.json({ error: "Choose a password of at least 10 characters." }, { status: 400 });
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) return Response.json({ error: "Use letters and at least one digit in your password." }, { status: 400 });
  if (body.acceptTerms === false) return Response.json({ error: "Please accept the terms of use to continue." }, { status: 400 });
  const inv = db().investors.find((x) => x.id === iv.investorId);
  if (!inv) return Response.json({ error: "The investor profile for this invitation no longer exists." }, { status: 410 });

  upsertUser({ username, password, role: "investor", investorId: inv.id, name: iv.name, email: iv.email });

  const at = nowIso();
  iv.status = "accepted";
  iv.acceptedAt = at;
  iv.username = username;
  const email = iv.email.toLowerCase();
  const member = inv.members.find((m) => m.email.toLowerCase() === email);
  if (member) {
    member.status = "active";
    member.username = username;
  } else inv.members.push({ id: `mbr_${Date.now().toString(36)}`, name: iv.name, email, role: "owner", status: "active", username });
  if (!inv.username && (inv.type === "person" || inv.email.toLowerCase() === email)) inv.username = username;
  if (inv.status === "invited") inv.status = "onboarding";
  inv.lastLoginAt = at;
  for (const a of db().accounts.filter((x) => x.investorId === inv.id)) {
    const acc = a.access.find((x) => x.email?.toLowerCase() === email && x.status === "pending");
    if (acc) {
      acc.status = "active";
      acc.username = username;
    }
  }
  const actor = userActor(username);
  audit({ actor }, "invite.accept", "invite", iv.id, inv.id, `Accepted the invitation and created the portal login "${username}"`);
  audit({ actor }, "auth.login", "user", username, inv.id, `${iv.name} signed in for the first time`, undefined, { feed: false });
  notifyAdmins("INVITE_ACCEPTED", `${iv.name} accepted the invitation${inv.name !== iv.name ? ` (${inv.name})` : ""}`, `/admin/investors/${inv.id}`, { investorId: inv.id });
  persist();
  void triggerInviteAccepted({ actor }, iv.id); // Area D: invite_accepted → Invite Assistant follow-up (fire-and-forget)

  const https = req.headers.get("x-forwarded-proto") === "https" || new URL(req.url).protocol === "https:";
  const path = BASE || "/";
  const headers = new Headers();
  headers.append("set-cookie", `${SESSION_COOKIE}=${createSessionToken(username)}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE}${https ? "; Secure" : ""}`);
  headers.append("set-cookie", `${VIEW_AS_COOKIE}=; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=0`);
  return Response.json({ ok: true, username, investorId: inv.id, redirect: landing(inv.id) }, { headers });
}
