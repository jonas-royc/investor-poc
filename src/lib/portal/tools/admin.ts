import "server-only";
import { z } from "zod";
import { displayName, getUserRecord, loadUsers } from "../../users";
import { assertInvestorAccess, assertProposalAccess, assertSubscriptionAccess, assertThreadAccess, filterByScope, isAdmin, requireAdmin } from "../access";
import { audit, diffFields } from "../audit";
import { accountLabel, activity, getOpportunity, investorName, notifyInvestor, opportunityName, opportunityShortName, portfolioTotals, sendEmail, sendToInvestor, shareClassOf, supersedeReminderApprovals, upcomingCalls, continueLinkFor } from "../common";
import { db, newId, newToken, nowIso } from "../db";
import { def, zAccountId, zInvestorId, zLimit, zOpportunityId } from "../registry";
import type { Communication, Investor, Invite, Message, MessageThread, OutboxKind, Proposal, RiskProfile, Segment } from "../types";
import { PortalError, addDays, daysBetween, fmtMoney, round2, today, type Ctx } from "../util";
import "./admin-gp";

/**
 * AREA C — Admin (advisor) portal tools: dashboard, investor profiles, invites (single + bulk), proposals,
 * communications, outbox, reminders, the advisor inbox, subscription cancellation, opportunity interest and users.
 * The GP simulator (simulate_gp_response, issue_capital_call, issue_distribution, publish_quarterly_report,
 * list_gp_exchanges) lives in ./admin-gp.ts. Almost everything here is audience "admin"; list_proposals and
 * get_proposal are open to investors (scoped to their own, never drafts).
 */

// =====================================================================
// helpers
// =====================================================================

const SEGMENTS = ["Private Banking", "Wealth Management", "Family Office", "Institutional"] as const;
const RISK = ["conservative", "balanced", "growth", "aggressive"] as const;
const STATUSES = ["invited", "onboarding", "active", "inactive"] as const;
const LANGS = ["en", "da", "sv", "no", "de"] as const;
const COUNTRY_LANG: Record<string, Investor["language"]> = { DK: "da", SE: "sv", NO: "no", DE: "de", CH: "de", AT: "de" };
/** Indicative FX to EUR for dashboard totals (clearly labelled as indicative in the UI). */
export const FX_TO_EUR: Record<string, number> = { EUR: 1, USD: 0.92, GBP: 1.17, CHF: 1.05, SEK: 0.088, DKK: 0.134, NOK: 0.086 };
const toEur = (n: number, ccy: string) => n * (FX_TO_EUR[ccy] ?? 1);

const EMAIL_RE = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[a-z]{2,}$/i;
const normEmail = (e: string) => e.trim().toLowerCase();

function nextClientNumber(): string {
  const nums = db().investors.map((i) => Number(i.clientNumber.replace(/\D/g, "")) || 0);
  return `NH-${Math.max(1000, ...nums) + 1}`;
}

const advisorUsernames = () => loadUsers().filter((u) => u.role !== "investor").map((u) => u.username);

function assertAdvisor(username: string) {
  if (!advisorUsernames().includes(username)) throw new PortalError(`Unknown advisor ${username} — use an admin username (${advisorUsernames().join(", ")})`);
  return username;
}

/** The advisor username to record: the person, or the user an agent/API acts for (falls back to the investor's advisor). */
const actingAdvisor = (ctx: Ctx, fallback = "advisor") => (ctx.actor.type === "user" ? ctx.actor.id : ctx.actor.onBehalfOf && ctx.actor.onBehalfOf !== "system" ? ctx.actor.onBehalfOf : fallback);

function findInvestorByEmail(email: string): Investor | undefined {
  const e = normEmail(email);
  return db().investors.find((i) => normEmail(i.email) === e || i.members.some((m) => normEmail(m.email) === e));
}

function openInviteFor(email: string): Invite | undefined {
  const e = normEmail(email);
  return db().invites.find((iv) => normEmail(iv.email) === e && (iv.status === "draft" || (iv.status === "sent" && iv.expiresAt >= today())));
}

/** Effective invite status: a sent invite past its expiry date counts as expired. */
export const inviteStatus = (iv: Invite): Invite["status"] => (iv.status === "sent" && iv.expiresAt < today() ? "expired" : iv.status);

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

function defaultInviteMessage(name: string, advisor: string, organisation?: string) {
  return `Dear ${firstName(name)},\n\nI am pleased to invite you${organisation ? ` on behalf of ${organisation}` : ""} to the Nordhavn Investor Portal. There you can complete your onboarding online, follow your private markets investments, read notices and reports, and reach me directly with any questions.\n\nThe link below is personal and valid for 30 days.\n\nKind regards,\n${displayName(advisor)}\nNordhavn Private Bank`;
}

const holdingsOf = (investorId: string) => db().holdings.filter((h) => h.investorId === investorId && h.status === "active");

// =====================================================================
// Dashboard
// =====================================================================

def({
  name: "get_admin_dashboard",
  title: "Advisor dashboard",
  category: "Investors",
  effect: "read",
  audience: "admin",
  description:
    "The advisor dashboard for all Nordhavn investors: AUM (NAV, commitments, unfunded per currency and an indicative EUR total), investors by status, onboarding funnel (account statuses, stalled onboardings), capital calls due in 30 days and overdue, approvals waiting, open subscriptions, invites, unread messages, recent agent runs and a prioritised 'needs attention' list with links.",
  input: z.object({ stalledDays: z.number().int().min(1).max(120).optional().describe("Onboardings without an update for this many days count as stalled (default 14)") }),
  handler: async (_ctx, i) => {
    const s = db();
    const t = today();
    const stalledDays = i.stalledDays ?? 14;
    const active = s.holdings.filter((h) => h.status === "active");
    const totals = portfolioTotals(active);
    const eur = totals.reduce(
      (a, x) => ({ nav: a.nav + toEur(x.nav, x.currency), commitment: a.commitment + toEur(x.commitment, x.currency), unfunded: a.unfunded + toEur(x.unfunded, x.currency), called: a.called + toEur(x.called, x.currency), distributed: a.distributed + toEur(x.distributed, x.currency) }),
      { nav: 0, commitment: 0, unfunded: 0, called: 0, distributed: 0 },
    );
    const investorsByStatus = Object.fromEntries(STATUSES.map((st) => [st, s.investors.filter((x) => x.status === st).length]));
    const funnelOrder = ["draft", "onboarding", "changes_requested", "submitted", "approved", "rejected", "inactive"] as const;
    const onboardingFunnel = funnelOrder.map((st) => ({ status: st, count: s.accounts.filter((a) => a.status === st).length }));
    const inProgress = s.accounts.filter((a) => ["draft", "onboarding", "changes_requested"].includes(a.status));
    const stalled = inProgress.filter((a) => a.onboarding.updatedAt && daysBetween(a.onboarding.updatedAt.slice(0, 10), t) >= stalledDays);
    const calls30 = upcomingCalls(30);
    const overdue = s.transactions.filter((x) => x.type === "capital_call" && x.status === "overdue");
    const callsByCcy = new Map<string, number>();
    for (const c of calls30) callsByCcy.set(c.currency, (callsByCcy.get(c.currency) ?? 0) + c.amount);
    const pendingApprovals = s.approvals.filter((a) => a.status === "pending");
    const openSubs = s.subscriptions.filter((x) => ["draft", "awaiting_signature", "signed", "submitted_to_gp"].includes(x.status));

    // Needs attention (prioritised)
    type Item = { kind: string; severity: "high" | "medium" | "low"; title: string; detail: string; href: string; investorId?: string; at?: string };
    const items: Item[] = [];
    for (const c of overdue) items.push({ kind: "overdue_call", severity: "high", title: `Overdue capital call — ${investorName(c.investorId)}`, detail: `${opportunityShortName(c.opportunityId)} · ${fmtMoney(c.amount, c.currency)} was due ${c.dueDate}`, href: `/admin/capital-activity?status=overdue`, investorId: c.investorId, at: c.dueDate });
    for (const c of calls30.filter((x) => x.status !== "overdue" && (x.dueDate ?? x.date) <= addDays(t, 7)))
      items.push({ kind: "call_due_soon", severity: "medium", title: `Capital call due ${c.dueDate} — ${investorName(c.investorId)}`, detail: `${opportunityShortName(c.opportunityId)} · ${fmtMoney(c.amount, c.currency)}`, href: `/admin/investors/${c.investorId}?tab=portfolio`, investorId: c.investorId, at: c.dueDate });
    for (const th of s.threads.filter((x) => x.unreadBy.includes("advisors") || x.status === "waiting_on_advisor"))
      items.push({ kind: "message", severity: th.triage?.priority === "high" ? "high" : "medium", title: `Message waiting — ${investorName(th.investorId)}`, detail: th.subject, href: `/admin/messages?thread=${th.id}`, investorId: th.investorId, at: th.updatedAt });
    if (pendingApprovals.length) items.push({ kind: "approvals", severity: "high", title: `${pendingApprovals.length} approval${pendingApprovals.length === 1 ? "" : "s"} waiting`, detail: pendingApprovals.slice(0, 3).map((a) => a.title).join(" · "), href: "/admin/approvals", at: pendingApprovals.at(-1)?.requestedAt });
    for (const a of s.accounts.filter((x) => x.status === "submitted"))
      items.push({ kind: "submitted", severity: "low", title: `With the GP — ${a.name} (${a.number})`, detail: `Submitted ${a.onboarding.submittedAt?.slice(0, 10) ?? ""}${a.onboarding.precheck ? ` · pre-check: ${a.onboarding.precheck.findings.filter((f) => f.level === "attention").length} attention point(s)` : " · no pre-check yet"}`, href: `/admin/accounts/${a.id}`, investorId: a.investorId, at: a.onboarding.submittedAt });
    for (const a of s.accounts.filter((x) => x.status === "changes_requested")) {
      const cr = a.onboarding.changeRequests.filter((c) => !c.resolvedAt).at(-1);
      items.push({ kind: "changes_requested", severity: "medium", title: `Changes requested — ${a.name} (${a.number})`, detail: cr ? `${cr.message.slice(0, 110)}${cr.message.length > 110 ? "…" : ""}` : "Waiting for the investor", href: `/admin/accounts/${a.id}`, investorId: a.investorId, at: cr?.at });
    }
    for (const a of stalled.sort((x, y) => (x.onboarding.updatedAt ?? "").localeCompare(y.onboarding.updatedAt ?? "")).slice(0, 6))
      items.push({ kind: "stalled", severity: "medium", title: `Onboarding stalled — ${a.name} (${a.number})`, detail: `${a.onboarding.completedStepIds.length}/${a.onboarding.sequence.length} steps · no update for ${daysBetween(a.onboarding.updatedAt!.slice(0, 10), t)} days`, href: `/admin/accounts/${a.id}`, investorId: a.investorId, at: a.onboarding.updatedAt });
    for (const x of s.subscriptions.filter((x) => x.status === "awaiting_signature"))
      items.push({ kind: "awaiting_signature", severity: "low", title: `Awaiting signature — ${investorName(x.investorId)}`, detail: `${opportunityShortName(x.opportunityId)} · ${fmtMoney(x.amount, x.currency)} · prepared ${x.createdAt.slice(0, 10)}`, href: `/admin/subscriptions/${x.id}`, investorId: x.investorId, at: x.createdAt });
    for (const a of s.accounts.filter((x) => x.kycExpiresAt && x.kycExpiresAt <= addDays(t, 60) && x.status === "approved"))
      items.push({ kind: "kyc_expiry", severity: a.kycExpiresAt! < t ? "high" : "low", title: `KYC ${a.kycExpiresAt! < t ? "expired" : "expiring"} — ${a.name} (${a.number})`, detail: `KYC valid until ${a.kycExpiresAt}`, href: `/admin/accounts/${a.id}`, investorId: a.investorId, at: a.kycExpiresAt });
    for (const iv of s.invites.filter((x) => x.status === "sent" && x.expiresAt >= t && x.expiresAt <= addDays(t, 7)))
      items.push({ kind: "invite_expiring", severity: "low", title: `Invite expires ${iv.expiresAt} — ${iv.name}`, detail: `Sent ${iv.sentAt?.slice(0, 10)} · ${iv.remindersSent ?? 0} reminder(s)`, href: `/admin/invites?status=sent`, investorId: iv.investorId, at: iv.expiresAt });
    const sev = { high: 0, medium: 1, low: 2 };
    const rank = ["overdue_call", "approvals", "message", "call_due_soon", "changes_requested", "stalled", "kyc_expiry", "awaiting_signature", "submitted", "invite_expiring"];
    items.sort((a, b) => sev[a.severity] - sev[b.severity] || rank.indexOf(a.kind) - rank.indexOf(b.kind) || (a.at ?? "").localeCompare(b.at ?? ""));

    const { listRuns } = await import("../../runner");
    const runs = await listRuns({ limit: 6 });
    const topInvestors = s.investors
      .map((inv) => ({ id: inv.id, name: inv.name, nav: round2(holdingsOf(inv.id).reduce((a, h) => a + toEur(h.nav, h.currency), 0)) }))
      .filter((x) => x.nav > 0)
      .sort((a, b) => b.nav - a.nav)
      .slice(0, 5);
    const byAssetClass = new Map<string, number>();
    for (const h of active) {
      const o = s.opportunities.find((x) => x.id === h.opportunityId);
      byAssetClass.set(o?.assetClass ?? "Other", (byAssetClass.get(o?.assetClass ?? "Other") ?? 0) + toEur(h.nav, h.currency));
    }
    return {
      today: t,
      aum: { byCurrency: totals, indicativeEur: Object.fromEntries(Object.entries(eur).map(([k, v]) => [k, Math.round(v)])), fxNote: "Indicative EUR using fixed FX (USD 0.92, GBP 1.17, CHF 1.05)" },
      allocationByAssetClass: [...byAssetClass.entries()].map(([assetClass, navEur]) => ({ assetClass, navEur: Math.round(navEur) })).sort((a, b) => b.navEur - a.navEur),
      investors: { total: s.investors.length, byStatus: investorsByStatus },
      accounts: s.accounts.length,
      holdings: active.length,
      onboardingFunnel,
      onboarding: { inProgress: inProgress.length, stalled: stalled.length, stalledDays, submitted: s.accounts.filter((a) => a.status === "submitted").length, changesRequested: s.accounts.filter((a) => a.status === "changes_requested").length },
      capitalCalls: {
        next30Days: calls30.filter((c) => c.status !== "overdue").length,
        amountsByCurrency: [...callsByCcy.entries()].map(([currency, amount]) => ({ currency, amount: round2(amount) })),
        overdue: overdue.length,
        investorsAffected: new Set(calls30.map((c) => c.investorId)).size,
        upcoming: calls30
          .sort((a, b) => (a.dueDate ?? a.date).localeCompare(b.dueDate ?? b.date))
          .slice(0, 8)
          .map((c) => ({ id: c.id, investorId: c.investorId, investor: investorName(c.investorId), opportunity: opportunityShortName(c.opportunityId), amount: c.amount, currency: c.currency, dueDate: c.dueDate, status: c.status })),
      },
      approvalsWaiting: pendingApprovals.length,
      confirmationsWaiting: pendingApprovals.filter((a) => a.investorConfirmable).length,
      subscriptions: { open: openSubs.length, byStatus: Object.fromEntries(["draft", "awaiting_signature", "signed", "submitted_to_gp"].map((st) => [st, openSubs.filter((x) => x.status === st).length])) },
      invites: { sent: s.invites.filter((x) => inviteStatus(x) === "sent").length, drafts: s.invites.filter((x) => x.status === "draft").length, acceptedLast30Days: s.invites.filter((x) => x.acceptedAt && x.acceptedAt.slice(0, 10) >= addDays(t, -30)).length },
      messages: { waitingOnAdvisor: s.threads.filter((x) => x.unreadBy.includes("advisors") || x.status === "waiting_on_advisor").length },
      topInvestors,
      recentAgentRuns: runs.map((r) => ({ id: r.id, agent: r.agentName, agentId: r.agentId, status: r.status, startedAt: r.startedAt, owner: r.owner, source: r.source })),
      needsAttention: items.slice(0, 30),
    };
  },
});

// =====================================================================
// Investors
// =====================================================================

const zProfile = {
  name: z.string().min(2).optional(),
  type: z.enum(["person", "organization"]).optional(),
  email: z.string().optional(),
  phone: z.string().optional(),
  country: z.string().length(2).optional().describe("ISO country code: DK, SE, NO, DE, CH, GB …"),
  language: z.enum(LANGS).optional(),
  advisor: z.string().optional().describe("Advisor (admin) username, e.g. advisor or advisor2"),
  status: z.enum(STATUSES).optional(),
  segment: z.enum(SEGMENTS).optional(),
  riskProfile: z.enum(RISK).optional(),
  investmentObjectives: z.string().optional(),
  liquidityNeeds: z.enum(["low", "medium", "high"]).optional(),
  investableAssets: z.number().nonnegative().optional().describe("Approximate investable assets in EUR"),
  notes: z.string().optional().describe("Internal advisor notes (never shown to the investor)"),
  tags: z.array(z.string()).optional(),
};

def({
  name: "create_investor",
  title: "Create investor profile",
  category: "Investors",
  effect: "draft",
  audience: "admin",
  description: "Create a new investor (client) profile — a person or an organization — with contact details, segment, risk profile, objectives, liquidity needs and advisor. Fails if an investor with the same email exists. To give them portal access, create_invite with the returned investorId.",
  input: z.object({ ...zProfile, name: z.string().min(2), email: z.string(), country: z.string().length(2) }),
  handler: (ctx, i) => {
    const email = normEmail(i.email);
    if (!EMAIL_RE.test(email)) throw new PortalError(`"${i.email}" is not a valid email address`);
    const dup = findInvestorByEmail(email);
    if (dup) throw new PortalError(`An investor with ${email} already exists: ${dup.name} (${dup.clientNumber}, ${dup.id})`);
    const advisor = i.advisor ? assertAdvisor(i.advisor) : actingAdvisor(ctx);
    const country = i.country.toUpperCase();
    const inv: Investor = {
      id: newId("inv"),
      clientNumber: nextClientNumber(),
      name: i.name.trim(),
      type: i.type ?? "person",
      email,
      phone: i.phone,
      country,
      language: i.language ?? COUNTRY_LANG[country] ?? "en",
      advisor,
      status: i.status ?? "onboarding",
      segment: (i.segment ?? "Private Banking") as Segment,
      riskProfile: (i.riskProfile ?? "balanced") as RiskProfile,
      investmentObjectives: i.investmentObjectives ?? "To be discussed at the first meeting.",
      liquidityNeeds: i.liquidityNeeds ?? "medium",
      investableAssets: i.investableAssets ?? 0,
      notes: i.notes,
      tags: i.tags ?? [],
      members: i.type === "organization" ? [] : [{ id: newId("mbr"), name: i.name.trim(), email, role: "owner", status: "pending" }],
      createdAt: nowIso(),
      activity: [],
    };
    db().investors.push(inv);
    audit(ctx, "investor.create", "investor", inv.id, inv.id, `Created the investor profile ${inv.name} (${inv.clientNumber})`, undefined, { feed: false, href: `/admin/investors/${inv.id}` });
    return { id: inv.id, clientNumber: inv.clientNumber, name: inv.name, status: inv.status, url: `/admin/investors/${inv.id}` };
  },
});

def({
  name: "update_investor",
  title: "Update investor profile",
  category: "Investors",
  effect: "draft",
  audience: "admin",
  description:
    "Edit an investor profile: contact details, status, segment, risk profile, investment objectives, liquidity needs, investable assets, advisor, internal notes and tags. Can also add a member (person linked to the profile: owner, viewer or signatory) or remove one. Every change is audited with old/new values.",
  input: z.object({
    investorId: zInvestorId,
    ...zProfile,
    addMember: z.object({ name: z.string().min(2), email: z.string(), role: z.enum(["owner", "viewer", "signatory"]) }).optional(),
    removeMemberId: z.string().optional(),
    reason: z.string().optional().describe("Why (kept on the audit log), e.g. 'annual suitability review'"),
  }),
  handler: (ctx, i) => {
    const inv = assertInvestorAccess(ctx, i.investorId);
    const { investorId: _id, addMember, removeMemberId, reason, ...rest } = i;
    const changes: Record<string, unknown> = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
    if (typeof changes.email === "string") {
      const e = normEmail(changes.email as string);
      if (!EMAIL_RE.test(e)) throw new PortalError(`"${changes.email}" is not a valid email address`);
      const dup = findInvestorByEmail(e);
      if (dup && dup.id !== inv.id) throw new PortalError(`${e} already belongs to ${dup.name} (${dup.clientNumber})`);
      changes.email = e;
    }
    if (typeof changes.country === "string") changes.country = (changes.country as string).toUpperCase();
    if (typeof changes.advisor === "string") assertAdvisor(changes.advisor as string);
    const diff = diffFields(inv as unknown as Record<string, unknown>, changes);
    Object.assign(inv, changes);
    const extra: string[] = [];
    if (addMember) {
      const e = normEmail(addMember.email);
      if (!EMAIL_RE.test(e)) throw new PortalError(`"${addMember.email}" is not a valid email address`);
      if (inv.members.some((m) => normEmail(m.email) === e)) throw new PortalError(`${e} is already a member of ${inv.name}`);
      inv.members.push({ id: newId("mbr"), name: addMember.name.trim(), email: e, role: addMember.role, status: "pending" });
      extra.push(`added ${addMember.name} as ${addMember.role}`);
      diff.push({ field: "members", from: null, to: `${addMember.name} <${e}> (${addMember.role})` });
    }
    if (removeMemberId) {
      const m = inv.members.find((x) => x.id === removeMemberId);
      if (!m) throw new PortalError(`Member ${removeMemberId} not found on ${inv.name}`);
      if (m.username && m.username === inv.username) throw new PortalError("The profile's own login cannot be removed");
      inv.members = inv.members.filter((x) => x.id !== removeMemberId);
      extra.push(`removed ${m.name}`);
      diff.push({ field: "members", from: `${m.name} <${m.email}>`, to: null });
    }
    if (!diff.length) return { ok: true, changed: 0 };
    const fields = diff.map((d) => d.field).filter((f, k, a) => a.indexOf(f) === k);
    const internal = fields.every((f) => ["notes", "tags", "advisor", "riskProfile", "segment", "status"].includes(f));
    audit(ctx, "investor.update", "investor", inv.id, inv.id, `Updated the profile of ${inv.name}: ${[...fields.filter((f) => f !== "members"), ...extra].join(", ")}${reason ? ` — ${reason}` : ""}`, diff, { feed: !internal, href: "/settings" });
    return { ok: true, changed: diff.length, fields };
  },
});

// =====================================================================
// Invites
// =====================================================================

const inviteRow = (iv: Invite) => {
  const inv = db().investors.find((x) => x.id === iv.investorId);
  return {
    id: iv.id,
    name: iv.name,
    email: iv.email,
    investorId: iv.investorId,
    investor: inv?.name,
    clientNumber: inv?.clientNumber,
    investorStatus: inv?.status,
    status: inviteStatus(iv),
    storedStatus: iv.status,
    subject: iv.subject,
    message: iv.message,
    sentAt: iv.sentAt,
    acceptedAt: iv.acceptedAt,
    expiresAt: iv.expiresAt,
    invitedBy: iv.invitedBy,
    invitedByName: displayName(iv.invitedBy),
    batchId: iv.batchId,
    personalisedBy: iv.personalisedBy,
    createdAt: iv.createdAt,
    username: iv.username,
    remindersSent: iv.remindersSent ?? 0,
    link: iv.status === "sent" ? `/invite/${iv.token}` : undefined,
    isMemberInvite: Boolean(inv && normEmail(inv.email) !== normEmail(iv.email)),
  };
};

def({
  name: "create_invite",
  title: "Create invite (draft)",
  category: "Invites",
  effect: "draft",
  audience: "admin",
  description:
    "Create a draft portal invitation. Without investorId a new investor profile (status invited) is created for the invitee; with investorId the invite is for an existing profile (e.g. inviting a member of an organization, or giving an existing client portal access). Dedupes: fails if the email already belongs to an investor (pass that investorId instead) or has an open invite. Write a personalised message (otherwise a default one is used). Nothing is sent: send_invites does that.",
  input: z.object({
    name: z.string().min(2),
    email: z.string(),
    investorId: zInvestorId.optional().describe("Existing investor profile to link the invite to (member / existing client). Omit for a new prospect."),
    type: z.enum(["person", "organization"]).optional().describe("Profile type for a new prospect (default person)"),
    organizationName: z.string().optional().describe("For a new organization prospect: the organization's name (the invitee is its contact person)"),
    country: z.string().length(2).optional(),
    segment: z.enum(SEGMENTS).optional(),
    advisor: z.string().optional().describe("Advisor username; defaults to the inviting advisor"),
    memberRole: z.enum(["owner", "viewer", "signatory"]).optional().describe("Role when inviting a member to an existing profile (default owner)"),
    subject: z.string().optional(),
    message: z.string().optional().describe("Personalised welcome message (plain text). Default: a standard welcome from the advisor."),
    notes: z.string().optional().describe("Internal notes about the prospect (kept on the profile, never shown to them)"),
    batchId: z.string().optional().describe("Groups invites created together (bulk invite)"),
  }),
  handler: (ctx, i) => {
    const email = normEmail(i.email);
    if (!EMAIL_RE.test(email)) throw new PortalError(`"${i.email}" is not a valid email address`);
    const open = openInviteFor(email);
    if (open) throw new PortalError(`${email} already has an open invite (${open.id}, ${inviteStatus(open)})`);
    const advisor = i.advisor ? assertAdvisor(i.advisor) : actingAdvisor(ctx);
    let inv: Investor;
    if (i.investorId) {
      inv = assertInvestorAccess(ctx, i.investorId);
      const member = inv.members.find((m) => normEmail(m.email) === email);
      if (member?.username || (normEmail(inv.email) === email && inv.username)) throw new PortalError(`${email} already has a portal login on ${inv.name}`);
      if (!member && normEmail(inv.email) !== email) inv.members.push({ id: newId("mbr"), name: i.name.trim(), email, role: i.memberRole ?? "owner", status: "pending" });
    } else {
      const dup = findInvestorByEmail(email);
      if (dup) throw new PortalError(`${email} already belongs to ${dup.name} (${dup.clientNumber}, ${dup.id}) — pass investorId to invite them to that profile`);
      const country = (i.country ?? "DK").toUpperCase();
      const org = i.type === "organization";
      inv = {
        id: newId("inv"),
        clientNumber: nextClientNumber(),
        name: org ? (i.organizationName?.trim() || i.name.trim()) : i.name.trim(),
        type: org ? "organization" : "person",
        email,
        country,
        language: COUNTRY_LANG[country] ?? "en",
        advisor,
        status: "invited",
        segment: (i.segment ?? (org ? "Family Office" : "Private Banking")) as Segment,
        riskProfile: "balanced",
        investmentObjectives: "To be discussed.",
        liquidityNeeds: "medium",
        investableAssets: 0,
        notes: i.notes,
        tags: ["prospect"],
        members: [{ id: newId("mbr"), name: i.name.trim(), email, role: "owner", status: "pending" }],
        createdAt: nowIso(),
        activity: [],
      };
      db().investors.push(inv);
      audit(ctx, "investor.create", "investor", inv.id, inv.id, `Created the prospect profile ${inv.name} (${inv.clientNumber})`, undefined, { feed: false });
    }
    const iv: Invite = {
      id: newId("ivt"),
      email,
      name: i.name.trim(),
      investorId: inv.id,
      token: newToken(),
      status: "draft",
      subject: i.subject ?? "Your invitation to the Nordhavn Investor Portal",
      message: i.message?.trim() || defaultInviteMessage(i.name, advisor, inv.type === "organization" ? inv.name : undefined),
      expiresAt: addDays(today(), 30),
      invitedBy: advisor,
      batchId: i.batchId,
      personalisedBy: ctx.actor.type === "agent" ? ctx.actor.id : undefined,
      createdAt: nowIso(),
      remindersSent: 0,
    };
    db().invites.push(iv);
    audit(ctx, "invite.create", "invite", iv.id, inv.id, `Drafted a portal invitation for ${iv.name} (${email})`, undefined, { feed: false, href: "/admin/invites" });
    return inviteRow(iv);
  },
});

def({
  name: "update_invite",
  title: "Edit draft invite",
  category: "Invites",
  effect: "draft",
  audience: "admin",
  description: "Edit a draft invite before it is sent: name, email, subject or the personalised message.",
  input: z.object({ inviteId: z.string(), name: z.string().min(2).optional(), email: z.string().optional(), subject: z.string().optional(), message: z.string().optional() }),
  handler: (ctx, i) => {
    const iv = db().invites.find((x) => x.id === i.inviteId);
    if (!iv) throw new PortalError(`Invite ${i.inviteId} not found`);
    if (iv.status !== "draft") throw new PortalError(`Only draft invites can be edited (this one is ${inviteStatus(iv)})`);
    const changes: Record<string, unknown> = {};
    if (i.name) changes.name = i.name.trim();
    if (i.subject !== undefined) changes.subject = i.subject;
    if (i.message !== undefined) changes.message = i.message;
    if (i.email) {
      const e = normEmail(i.email);
      if (!EMAIL_RE.test(e)) throw new PortalError(`"${i.email}" is not a valid email address`);
      const other = openInviteFor(e);
      if (other && other.id !== iv.id) throw new PortalError(`${e} already has an open invite`);
      changes.email = e;
    }
    const diff = diffFields(iv as unknown as Record<string, unknown>, changes);
    Object.assign(iv, changes);
    if (ctx.actor.type === "agent") iv.personalisedBy = ctx.actor.id;
    // Keep the prospect profile in step while it is still only a prospect.
    const inv = db().investors.find((x) => x.id === iv.investorId);
    if (inv && inv.status === "invited" && inv.type === "person") {
      if (changes.name) inv.name = changes.name as string;
      if (changes.email) {
        inv.email = changes.email as string;
        const m = inv.members.find((x) => x.role === "owner");
        if (m) m.email = changes.email as string;
      }
    }
    if (diff.length) audit(ctx, "invite.update", "invite", iv.id, iv.investorId, `Edited the draft invitation for ${iv.name}`, diff, { feed: false });
    return inviteRow(iv);
  },
});

def({
  name: "list_invites",
  title: "List invites",
  category: "Invites",
  effect: "read",
  audience: "admin",
  description: "Portal invitations with status (draft, sent, accepted, expired, revoked — a sent invite past its expiry counts as expired), invitee, linked investor profile, who invited, when sent/accepted, expiry, reminders and batch. Filter by status, text or batch.",
  input: z.object({ status: z.enum(["draft", "sent", "accepted", "expired", "revoked"]).optional(), q: z.string().optional(), batchId: z.string().optional(), limit: zLimit }),
  handler: (_ctx, i) => {
    const q = i.q?.toLowerCase();
    return db()
      .invites.filter((iv) => (!i.status || inviteStatus(iv) === i.status) && (!i.batchId || iv.batchId === i.batchId) && (!q || `${iv.name} ${iv.email}`.toLowerCase().includes(q)))
      .sort((a, b) => (b.sentAt ?? b.createdAt).localeCompare(a.sentAt ?? a.createdAt))
      .slice(0, i.limit ?? 300)
      .map(inviteRow);
  },
});

// ---------- bulk invite parsing ----------

const HEADER_ALIASES: Record<string, string[]> = {
  name: ["name", "full name", "fullname", "contact", "contact name", "investor", "client", "navn", "namn"],
  firstName: ["first name", "firstname", "given name", "fornavn", "förnamn"],
  lastName: ["last name", "lastname", "surname", "family name", "efternavn", "efternamn"],
  email: ["email", "e-mail", "mail", "email address", "e-mail address", "e-post", "epost"],
  country: ["country", "land", "country code", "residence"],
  type: ["type", "profile type", "investor type", "kind"],
  organization: ["organization", "organisation", "company", "entity", "firm", "selskab", "företag"],
  segment: ["segment"],
  note: ["note", "notes", "comment", "comments", "remarks", "context", "interest", "interests"],
  advisor: ["advisor", "adviser", "rm", "relationship manager"],
};

function splitRow(line: string, delim: string): string[] {
  if (delim === "\t") return line.split("\t").map((c) => c.trim());
  const out: string[] = [];
  let cell = "";
  let q = false;
  for (let k = 0; k < line.length; k++) {
    const c = line[k];
    if (q) {
      if (c === '"' && line[k + 1] === '"') {
        cell += '"';
        k++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) {
      out.push(cell.trim());
      cell = "";
    } else cell += c;
  }
  out.push(cell.trim());
  return out;
}

const COUNTRY_NAMES: Record<string, string> = { denmark: "DK", danmark: "DK", sweden: "SE", sverige: "SE", norway: "NO", norge: "NO", germany: "DE", deutschland: "DE", switzerland: "CH", schweiz: "CH", "united kingdom": "GB", uk: "GB", england: "GB", finland: "FI", netherlands: "NL", austria: "AT", luxembourg: "LU", france: "FR" };
const normCountry = (v?: string) => {
  if (!v) return undefined;
  const t = v.trim();
  if (/^[a-z]{2}$/i.test(t)) return t.toUpperCase();
  return COUNTRY_NAMES[t.toLowerCase()];
};
const TLD_COUNTRY: Record<string, string> = { dk: "DK", se: "SE", no: "NO", de: "DE", ch: "CH", uk: "GB", fi: "FI", nl: "NL", at: "AT" };

interface ParsedRow {
  row: number;
  name: string;
  email: string;
  type: "person" | "organization";
  organizationName?: string;
  country?: string;
  segment?: string;
  advisor?: string;
  note?: string;
}

const EMAIL_G = /[^\s<>(),;"]+@[^\s<>(),;"]+\.[a-z]{2,}/gi;

/** Split a free-text line into one segment per email address; null when it has several but no separator between them. */
function splitProspectLine(l: string): string[] | null {
  const emails = [...l.matchAll(EMAIL_G)];
  if (emails.length <= 1) return [l];
  const out: string[] = [];
  let start = 0;
  for (let k = 1; k < emails.length; k++) {
    const prevEnd = (emails[k - 1].index ?? 0) + emails[k - 1][0].length;
    const between = l.slice(prevEnd, emails[k].index);
    let depth = 0;
    let cut = -1;
    for (let j = 0; j < between.length; j++) {
      const ch = between[j];
      if (ch === "(") depth++;
      else if (ch === ")") depth = Math.max(0, depth - 1);
      else if ((ch === ";" || ch === ",") && depth === 0) cut = j;
    }
    if (cut < 0) return null;
    out.push(l.slice(start, prevEnd + cut).trim());
    start = prevEnd + cut + 1;
  }
  out.push(l.slice(start).trim());
  return out.filter(Boolean);
}

export function parseInviteList(text: string): { rows: ParsedRow[]; format: string; skipped: { row: number; text: string; reason: string }[] } {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").map((l) => l.trimEnd());
  const nonEmpty = lines.map((l, k) => ({ l, k: k + 1 })).filter((x) => x.l.trim());
  if (!nonEmpty.length) return { rows: [], format: "empty", skipped: [] };
  const first = nonEmpty[0].l;
  const delim = first.includes("\t") ? "\t" : (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ";" : ",";
  const headerCells = splitRow(first, delim).map((c) => c.toLowerCase().replace(/[*:]/g, "").trim());
  const colOf = (key: string) => headerCells.findIndex((h) => HEADER_ALIASES[key].includes(h));
  const hasHeader = colOf("email") >= 0 && (colOf("name") >= 0 || colOf("firstName") >= 0 || colOf("organization") >= 0);
  const rows: ParsedRow[] = [];
  const skipped: { row: number; text: string; reason: string }[] = [];

  if (hasHeader) {
    const c = Object.fromEntries(Object.keys(HEADER_ALIASES).map((k) => [k, colOf(k)])) as Record<string, number>;
    for (const { l, k } of nonEmpty.slice(1)) {
      const cells = splitRow(l, delim);
      const get = (key: string) => (c[key] >= 0 ? cells[c[key]]?.trim() || undefined : undefined);
      const name = get("name") ?? [get("firstName"), get("lastName")].filter(Boolean).join(" ");
      const email = get("email") ?? "";
      const org = get("organization");
      const typeRaw = get("type")?.toLowerCase();
      const type = typeRaw && /org|entity|company|corp|trust|found|family office|institution/.test(typeRaw) ? "organization" : org && !name ? "organization" : typeRaw ? "person" : org ? "organization" : "person";
      if (!name && !org && !email) continue;
      rows.push({ row: k, name: name || org || "", email, type, organizationName: org, country: normCountry(get("country")), segment: get("segment"), advisor: get("advisor"), note: get("note") });
    }
    return { rows, format: delim === "\t" ? "spreadsheet rows (tab-separated) with header" : `CSV with header (${delim === ";" ? "semicolon" : "comma"})`, skipped };
  }

  // Free text: one prospect per line — "Name <email> notes", "Name, email, notes", "email Name (notes)". A line with
  // several email addresses ("Ole Berg ole@x.no; Lise Holm lise@y.dk", "A <a@x>, B <b@y>") is split into one
  // prospect per address at the last ; or , (outside parentheses) between them, or flagged — never folded into a note.
  const segments: { l: string; k: number }[] = [];
  for (const { l, k } of nonEmpty) {
    const parts = splitProspectLine(l);
    if (!parts) {
      skipped.push({ row: k, text: l.slice(0, 120), reason: "Several email addresses on one line — separate the prospects with ; or a new line" });
      continue;
    }
    for (const part of parts) segments.push({ l: part, k });
  }
  for (const { l, k } of segments) {
    const m = l.match(/[^\s<>(),;"]+@[^\s<>(),;"]+\.[a-z]{2,}/i);
    if (!m) {
      skipped.push({ row: k, text: l.slice(0, 120), reason: "No email address found" });
      continue;
    }
    const email = m[0];
    const before = l.slice(0, m.index).replace(/[<(\[]\s*$/, "").replace(/[-–—:,;|\t]+\s*$/, "").trim();
    let after = l.slice((m.index ?? 0) + email.length).replace(/^\s*[>)\]]/, "").replace(/^[\s,;:|\t–—-]+/, "").trim();
    let name = before.replace(/^\d+[.)]\s*/, "").replace(/^["']|["']$/g, "").trim();
    let note: string | undefined;
    const paren = after.match(/^\((.*)\)$/) ?? l.match(/\(([^)]*)\)/);
    if (!name) {
      // "email Name (notes)" or "email, Name, notes"
      const parts = after.split(/[,;|\t]/).map((x) => x.trim()).filter(Boolean);
      name = (parts.shift() ?? "").replace(/\(.*\)/, "").trim();
      after = parts.join(", ");
    }
    note = (paren?.[1] ?? after.replace(/^\(|\)$/g, "")).trim() || undefined;
    if (!name) {
      const local = email.split("@")[0].replace(/[._-]+/g, " ");
      name = local.replace(/\b\w/g, (ch) => ch.toUpperCase());
    }
    const orgHint = note && /family office|holding|ab\b|a\/s|aps\b|gmbh|ltd|foundation|stiftelse|trust|pension/i.test(`${name} ${note}`);
    rows.push({ row: k, name, email, type: orgHint && /holding|ab\b|a\/s|aps\b|gmbh|ltd|foundation|stiftelse|trust|pension/i.test(name) ? "organization" : "person", note });
  }
  return { rows, format: "free text (one prospect per line)", skipped };
}

def({
  name: "bulk_invite_parse",
  title: "Parse a prospect list for bulk invite",
  category: "Invites",
  effect: "read",
  audience: "admin",
  description:
    "Parse a pasted list of prospects — CSV (comma or semicolon) or spreadsheet rows (tab-separated) with a header row (name / first name + last name, email, country, type, organization, segment, notes, advisor), or free text with one prospect per line ('Anna Holm <anna@x.dk> met at the Aarhus seminar'). Returns normalised rows with validation and dedupe against existing investors, open invites and duplicates within the list. Creates nothing — use create_invite per new row.",
  input: z.object({ text: z.string().min(1).max(200_000), defaultCountry: z.string().length(2).optional() }),
  handler: (_ctx, i) => {
    const parsed = parseInviteList(i.text);
    const seen = new Map<string, number>();
    const rows = parsed.rows.map((r) => {
      const email = normEmail(r.email);
      const issues: string[] = [];
      let status: "new" | "duplicate_investor" | "duplicate_invite" | "duplicate_in_list" | "invalid" = "new";
      let existingInvestorId: string | undefined;
      let existingInvestor: string | undefined;
      let existingInviteId: string | undefined;
      if (!email) {
        issues.push("Email missing");
        status = "invalid";
      } else if (!EMAIL_RE.test(email)) {
        issues.push(`"${r.email}" is not a valid email`);
        status = "invalid";
      }
      if (!r.name) {
        issues.push("Name missing");
        status = "invalid";
      }
      if (status === "new") {
        const inv = findInvestorByEmail(email);
        const open = openInviteFor(email);
        if (seen.has(email)) {
          status = "duplicate_in_list";
          issues.push(`Same email as row ${seen.get(email)}`);
        } else if (inv) {
          status = "duplicate_investor";
          existingInvestorId = inv.id;
          existingInvestor = `${inv.name} (${inv.clientNumber}, ${inv.status})`;
          issues.push(`Already an investor: ${existingInvestor}`);
        } else if (open) {
          status = "duplicate_invite";
          existingInviteId = open.id;
          existingInvestorId = open.investorId;
          issues.push(`Open invite ${inviteStatus(open)} on ${open.createdAt.slice(0, 10)}`);
        }
        if (!seen.has(email)) seen.set(email, r.row);
      }
      if (r.advisor && !advisorUsernames().includes(r.advisor)) issues.push(`Unknown advisor "${r.advisor}" — the inviting advisor will be used`);
      const tld = email.split(".").pop() ?? "";
      const country = r.country ?? TLD_COUNTRY[tld] ?? i.defaultCountry?.toUpperCase();
      return { ...r, email, country, status, issues, existingInvestorId, existingInvestor, existingInviteId, advisor: r.advisor && advisorUsernames().includes(r.advisor) ? r.advisor : undefined };
    });
    return {
      format: parsed.format,
      rows,
      skipped: parsed.skipped,
      summary: {
        total: rows.length,
        new: rows.filter((r) => r.status === "new").length,
        duplicates: rows.filter((r) => r.status.startsWith("duplicate")).length,
        invalid: rows.filter((r) => r.status === "invalid").length + parsed.skipped.length,
      },
    };
  },
});

def({
  name: "send_invites",
  title: "Send invites",
  category: "Invites",
  effect: "commit",
  audience: "admin",
  description: "Send draft invitations (simulated email with the personal /invite/<token> link, valid 30 days). Expired invites can be re-sent with a fresh link. Agents' calls wait for approval.",
  input: z.object({ inviteIds: z.array(z.string()).min(1).max(200) }),
  describe: (i) => {
    const ivs = i.inviteIds.map((id) => db().invites.find((x) => x.id === id));
    const missing = i.inviteIds.filter((_, k) => !ivs[k]);
    if (missing.length) throw new PortalError(`Invite(s) not found: ${missing.join(", ")}`);
    const names = ivs.map((x) => `${x!.name} <${x!.email}>`);
    return { title: `Send ${ivs.length} portal invitation${ivs.length === 1 ? "" : "s"}`, summary: `${names.slice(0, 8).join(", ")}${names.length > 8 ? ` and ${names.length - 8} more` : ""}`, investorId: ivs.length === 1 ? ivs[0]!.investorId : undefined };
  },
  handler: (ctx, i) => {
    const sent: string[] = [];
    const skipped: { id: string; reason: string }[] = [];
    for (const id of i.inviteIds) {
      const iv = db().invites.find((x) => x.id === id);
      if (!iv) {
        skipped.push({ id, reason: "not found" });
        continue;
      }
      const st = inviteStatus(iv);
      if (st !== "draft" && st !== "expired") {
        skipped.push({ id, reason: `already ${st}` });
        continue;
      }
      const inv = db().investors.find((x) => x.id === iv.investorId);
      if (st === "expired") iv.token = newToken();
      iv.status = "sent";
      iv.sentAt = nowIso();
      iv.expiresAt = addDays(today(), 30);
      sendEmail(ctx, { to: iv.email, toName: iv.name, investorId: iv.investorId, subject: iv.subject ?? "Your invitation to the Nordhavn Investor Portal", body: `${iv.message}\n\nAccept your invitation: /invite/${iv.token}\n(valid until ${iv.expiresAt})`, kind: "invite", link: `/invite/${iv.token}`, refId: iv.id });
      audit(ctx, "invite.send", "invite", iv.id, iv.investorId, `Sent a portal invitation to ${iv.name} (${iv.email})${inv && inv.name !== iv.name ? ` for ${inv.name}` : ""}`, undefined, { feed: false, href: "/admin/invites" });
      sent.push(iv.id);
    }
    if (!sent.length) throw new PortalError(`Nothing sent: ${skipped.map((s) => `${s.id} ${s.reason}`).join("; ")}`);
    return { sent: sent.length, inviteIds: sent, skipped };
  },
});

def({
  name: "revoke_invite",
  title: "Revoke invite",
  category: "Invites",
  effect: "draft",
  audience: "admin",
  description: "Revoke a draft or sent invitation so its link no longer works.",
  input: z.object({ inviteId: z.string(), reason: z.string().optional() }),
  handler: (ctx, i) => {
    const iv = db().invites.find((x) => x.id === i.inviteId);
    if (!iv) throw new PortalError(`Invite ${i.inviteId} not found`);
    if (iv.status === "accepted" || iv.status === "revoked") throw new PortalError(`The invite is already ${iv.status}`);
    iv.status = "revoked";
    audit(ctx, "invite.revoke", "invite", iv.id, iv.investorId, `Revoked the invitation for ${iv.name} (${iv.email})${i.reason ? ` — ${i.reason}` : ""}`, undefined, { feed: false });
    return inviteRow(iv);
  },
});

def({
  name: "send_invite_reminder",
  title: "Send invite reminder",
  category: "Invites",
  effect: "commit",
  audience: "admin",
  description: "Remind an invitee who has not accepted yet (simulated email with the same link; extends the link to at least 14 days). Optional personal note. Agents' calls wait for approval.",
  input: z.object({ inviteId: z.string(), message: z.string().optional() }),
  describe: (i) => {
    const iv = db().invites.find((x) => x.id === i.inviteId);
    if (!iv) throw new PortalError(`Invite ${i.inviteId} not found`);
    return { title: `Remind ${iv.name} about the portal invitation`, summary: i.message ?? `Reminder email to ${iv.email} (sent ${iv.sentAt?.slice(0, 10) ?? "—"}, ${iv.remindersSent ?? 0} earlier reminder(s))`, investorId: iv.investorId };
  },
  handler: (ctx, i) => {
    const iv = db().invites.find((x) => x.id === i.inviteId);
    if (!iv) throw new PortalError(`Invite ${i.inviteId} not found`);
    if (iv.status !== "sent") throw new PortalError(`Only sent invites can be reminded (this one is ${inviteStatus(iv)})`);
    if (iv.expiresAt < addDays(today(), 14)) iv.expiresAt = addDays(today(), 14);
    iv.remindersSent = (iv.remindersSent ?? 0) + 1;
    const body = `${i.message ? `${i.message}\n\n` : `Dear ${firstName(iv.name)},\n\nA friendly reminder that your invitation to the Nordhavn Investor Portal is waiting for you. It only takes a few minutes to set your password and start your onboarding.\n\n`}Accept your invitation: /invite/${iv.token}\n(valid until ${iv.expiresAt})\n\nKind regards,\n${displayName(iv.invitedBy)}`;
    sendEmail(ctx, { to: iv.email, toName: iv.name, investorId: iv.investorId, subject: "Reminder: your Nordhavn Investor Portal invitation", body, kind: "invite_reminder", link: `/invite/${iv.token}`, refId: iv.id });
    audit(ctx, "invite.remind", "invite", iv.id, iv.investorId, `Sent invitation reminder ${iv.remindersSent} to ${iv.name}`, undefined, { feed: false });
    return inviteRow(iv);
  },
});

// =====================================================================
// Proposals
// =====================================================================

const zItems = z
  .array(
    z.object({
      opportunityId: zOpportunityId,
      amount: z.number().positive(),
      shareClassId: z.string().optional(),
      note: z.string().optional().describe("Why this opportunity / sizing (one or two sentences)"),
    }),
  )
  .min(1)
  .max(8);

function buildItems(items: z.infer<typeof zItems>): Proposal["items"] {
  return items.map((it) => {
    const o = getOpportunity(it.opportunityId);
    const sc = shareClassOf(o.id, it.shareClassId);
    if (it.shareClassId && sc?.id !== it.shareClassId) throw new PortalError(`Share class ${it.shareClassId} not found on ${o.name}`);
    if (o.status === "closed") throw new PortalError(`${o.name} is closed for new subscriptions`);
    return { opportunityId: o.id, amount: round2(it.amount), currency: sc?.currency ?? o.currency, shareClassId: sc?.id, note: it.note };
  });
}

const proposalView = (ctx: Ctx, p: Proposal) => {
  const s = db();
  const pending = isAdmin(ctx) ? s.approvals.find((a) => a.status === "pending" && a.toolName === "send_proposal" && (a.input as { proposalId?: string }).proposalId === p.id) : undefined;
  return {
    ...p,
    pendingApproval: pending ? { approvalId: pending.id, requestedBy: pending.requestedBy.name, requestedAt: pending.requestedAt } : undefined,
    investor: investorName(p.investorId),
    account: p.accountId ? accountLabel(p.accountId) : undefined,
    items: p.items.map((it) => {
      const o = s.opportunities.find((x) => x.id === it.opportunityId);
      const sc = o?.shareClasses.find((c) => c.id === it.shareClassId);
      return { ...it, opportunity: o?.name ?? it.opportunityId, shortName: o?.shortName, assetClass: o?.assetClass, structure: o?.structure, status: o?.status, minimumInvestment: sc?.min ?? o?.minimumInvestment, shareClass: sc?.name, riskLevel: o?.riskLevel };
    }),
    totals: Object.entries(p.items.reduce<Record<string, number>>((a, it) => ({ ...a, [it.currency]: (a[it.currency] ?? 0) + it.amount }), {})).map(([currency, amount]) => ({ currency, amount })),
    ...(isAdmin(ctx) ? {} : { runId: undefined }),
  };
};

def({
  name: "create_proposal",
  title: "Create investment proposal (draft)",
  category: "Proposals",
  effect: "draft",
  audience: "admin",
  description:
    "Draft an investment proposal for an investor: one or more opportunities with suggested amounts (and share class), a rationale in Markdown (why it fits their objectives, risk profile, liquidity; risks), optionally for a specific account. Drafts are invisible to the investor until send_proposal.",
  input: z.object({ investorId: zInvestorId, accountId: zAccountId.optional(), title: z.string().min(3), items: zItems, rationale: z.string().min(10).describe("Markdown"), aiGenerated: z.boolean().optional() }),
  handler: (ctx, i) => {
    const inv = assertInvestorAccess(ctx, i.investorId);
    let accountId: string | undefined;
    if (i.accountId) {
      const acc = db().accounts.find((a) => (a.id === i.accountId || a.number === i.accountId) && a.investorId === inv.id);
      if (!acc) throw new PortalError(`Account ${i.accountId} not found on ${inv.name}`);
      accountId = acc.id;
    }
    const p: Proposal = {
      id: newId("prp"),
      investorId: inv.id,
      accountId,
      title: i.title.trim(),
      items: buildItems(i.items),
      rationale: i.rationale,
      status: "draft",
      createdBy: ctx.actor,
      createdAt: nowIso(),
      aiGenerated: i.aiGenerated ?? ctx.actor.type === "agent",
      runId: ctx.actor.runId,
    };
    db().proposals.push(p);
    audit(ctx, "proposal.create", "proposal", p.id, inv.id, `Drafted the proposal "${p.title}" for ${inv.name}`, undefined, { feed: false, href: `/admin/proposals/${p.id}` });
    return proposalView(ctx, p);
  },
});

def({
  name: "update_proposal",
  title: "Edit draft proposal",
  category: "Proposals",
  effect: "draft",
  audience: "admin",
  description: "Edit a draft proposal: title, account, items (replaces the list) or rationale.",
  input: z.object({ proposalId: z.string(), title: z.string().min(3).optional(), accountId: zAccountId.nullable().optional(), items: zItems.optional(), rationale: z.string().optional() }),
  handler: (ctx, i) => {
    const p = assertProposalAccess(ctx, i.proposalId);
    if (p.status !== "draft") throw new PortalError(`Only draft proposals can be edited (this one is ${p.status})`);
    const changes: Record<string, unknown> = {};
    if (i.title) changes.title = i.title.trim();
    if (i.rationale !== undefined) changes.rationale = i.rationale;
    if (i.items) changes.items = buildItems(i.items);
    if (i.accountId === null) changes.accountId = undefined;
    else if (i.accountId) {
      const acc = db().accounts.find((a) => (a.id === i.accountId || a.number === i.accountId) && a.investorId === p.investorId);
      if (!acc) throw new PortalError(`Account ${i.accountId} not found on ${investorName(p.investorId)}`);
      changes.accountId = acc.id;
    }
    const diff = diffFields(p as unknown as Record<string, unknown>, changes);
    Object.assign(p, changes);
    if (diff.length) audit(ctx, "proposal.update", "proposal", p.id, p.investorId, `Edited the draft proposal "${p.title}"`, diff.map((d) => (d.field === "rationale" ? { ...d, from: "…", to: "…" } : d)), { feed: false });
    return proposalView(ctx, p);
  },
});

def({
  name: "send_proposal",
  title: "Send proposal to investor",
  category: "Proposals",
  effect: "commit",
  audience: "admin",
  description: "Send a draft proposal to the investor: it appears in their portal (Opportunities → proposals), they get a notification and a (simulated) email. Agents' calls wait for approval.",
  input: z.object({ proposalId: z.string(), message: z.string().optional().describe("Optional short cover note for the email") }),
  describe: (i, ctx) => {
    const p = assertProposalAccess(ctx, i.proposalId);
    return { title: `Send proposal "${p.title}" to ${investorName(p.investorId)}`, summary: p.items.map((it) => `${opportunityShortName(it.opportunityId)} ${fmtMoney(it.amount, it.currency)}`).join(" · "), investorId: p.investorId };
  },
  handler: (ctx, i) => {
    const p = assertProposalAccess(ctx, i.proposalId);
    if (p.status !== "draft") throw new PortalError(`The proposal was already ${p.status}`);
    p.status = "sent";
    p.sentAt = nowIso();
    const inv = assertInvestorAccess(ctx, p.investorId);
    const from = displayName(actingAdvisor(ctx, inv.advisor));
    sendToInvestor(ctx, inv.id, {
      subject: `${from} sent you an investment proposal`,
      body: `${i.message ? `${i.message}\n\n` : ""}Your advisor has prepared a proposal: ${p.title}.\n\n${p.items.map((it) => `• ${opportunityName(it.opportunityId)} — ${fmtMoney(it.amount, it.currency)}`).join("\n")}\n\nOpen it in the Nordhavn Investor Portal to read the rationale and respond.`,
      kind: "proposal",
      link: `/opportunities?proposal=${p.id}`,
      refId: p.id,
      notify: { type: "PROPOSAL_RECEIVED", title: `New proposal: ${p.title}`, href: `/opportunities?proposal=${p.id}` },
    });
    audit(ctx, "proposal.send", "proposal", p.id, inv.id, `Sent the proposal "${p.title}"`, undefined, { href: `/opportunities?proposal=${p.id}` });
    return proposalView(ctx, p);
  },
});

def({
  name: "list_proposals",
  title: "List proposals",
  category: "Proposals",
  effect: "read",
  description: "Investment proposals from advisors to investors with status (draft, sent, viewed, accepted, declined), items and totals. Investors see only their own sent proposals (never drafts). Filter by investor or status.",
  input: z.object({ investorId: zInvestorId.optional(), status: z.enum(["draft", "sent", "viewed", "accepted", "declined"]).optional(), limit: zLimit }),
  handler: (ctx, i) =>
    filterByScope(ctx, db().proposals)
      .filter((p) => (isAdmin(ctx) || p.status !== "draft") && (!i.investorId || p.investorId === i.investorId) && (!i.status || p.status === i.status))
      .sort((a, b) => (b.sentAt ?? b.createdAt).localeCompare(a.sentAt ?? a.createdAt))
      .slice(0, i.limit ?? 200)
      .map((p) => {
        const v = proposalView(ctx, p);
        return { ...v, rationale: p.rationale.length > 280 ? `${p.rationale.slice(0, 280)}…` : p.rationale };
      }),
});

def({
  name: "get_proposal",
  title: "Get proposal",
  category: "Proposals",
  effect: "read",
  description: "One proposal with its items (opportunity, amount, share class, minimum, risk level), rationale, status history and the investor's comment.",
  input: z.object({ proposalId: z.string() }),
  handler: (ctx, i) => proposalView(ctx, assertProposalAccess(ctx, i.proposalId)),
});

// =====================================================================
// Communications (bulk messages) & recipients
// =====================================================================

const zFilter = z
  .object({
    investorIds: z.array(z.string()).optional().describe("Explicit investors (combined with the other filters as AND when both are given)"),
    status: z.array(z.enum(STATUSES)).optional(),
    segment: z.array(z.enum(SEGMENTS)).optional(),
    country: z.array(z.string()).optional(),
    riskProfile: z.array(z.enum(RISK)).optional(),
    type: z.enum(["person", "organization"]).optional(),
    advisor: z.string().optional(),
    opportunityIds: z.array(z.string()).optional().describe("Holders (active holdings) of any of these opportunities"),
    accountStatus: z.array(z.string()).optional().describe("Investors with at least one account in one of these statuses (e.g. onboarding, changes_requested)"),
    tag: z.string().optional(),
  })
  .describe("Recipient filter; all given criteria must match");

type RecipientFilter = z.infer<typeof zFilter>;

function resolveRecipients(f: RecipientFilter): Investor[] {
  const s = db();
  return s.investors.filter(
    (inv) =>
      (!f.investorIds?.length || f.investorIds.includes(inv.id)) &&
      (!f.status?.length || f.status.includes(inv.status)) &&
      (!f.segment?.length || f.segment.includes(inv.segment)) &&
      (!f.country?.length || f.country.map((c) => c.toUpperCase()).includes(inv.country)) &&
      (!f.riskProfile?.length || f.riskProfile.includes(inv.riskProfile)) &&
      (!f.type || inv.type === f.type) &&
      (!f.advisor || inv.advisor === f.advisor) &&
      (!f.tag || inv.tags.includes(f.tag)) &&
      (!f.opportunityIds?.length || s.holdings.some((h) => h.investorId === inv.id && h.status === "active" && f.opportunityIds!.includes(h.opportunityId))) &&
      (!f.accountStatus?.length || s.accounts.some((a) => a.investorId === inv.id && f.accountStatus!.includes(a.status))),
  );
}

const recipientRow = (inv: Investor) => ({ id: inv.id, name: inv.name, clientNumber: inv.clientNumber, email: inv.email, country: inv.country, segment: inv.segment, status: inv.status, advisor: inv.advisor });

function describeFilter(f?: Record<string, unknown>): string {
  if (!f) return "Hand-picked";
  // Seeded / agent-written filters may hold single values instead of arrays.
  const arr = (x: unknown): string[] => (Array.isArray(x) ? x.map(String) : x ? [String(x)] : []);
  const parts: string[] = [];
  const opps = arr(f.opportunityIds);
  if (opps.length) parts.push(`holders of ${opps.map((id) => opportunityShortName(id)).join(", ")}`);
  if (arr(f.status).length) parts.push(`status ${arr(f.status).join("/")}`);
  if (arr(f.segment).length) parts.push(arr(f.segment).join("/"));
  if (arr(f.country).length) parts.push(arr(f.country).join("/"));
  if (arr(f.riskProfile).length) parts.push(`risk ${arr(f.riskProfile).join("/")}`);
  if (f.type) parts.push(f.type === "person" ? "persons" : "organizations");
  if (typeof f.advisor === "string" && f.advisor) parts.push(`clients of ${displayName(f.advisor)}`);
  if (arr(f.accountStatus).length) parts.push(`accounts ${arr(f.accountStatus).join("/")}`);
  if (f.tag) parts.push(`tag ${String(f.tag)}`);
  const ids = arr(f.investorIds);
  if (ids.length && parts.length === 0) return `${ids.length} hand-picked investor(s)`;
  return parts.join(" · ") || "All investors";
}

def({
  name: "preview_recipients",
  title: "Preview communication recipients",
  category: "Communications",
  effect: "read",
  audience: "admin",
  description: "Resolve a recipient filter (holders of opportunities, investor status, segment, country, risk profile, profile type, advisor, account status, tag, or explicit investor ids) to the list of investors who would receive a communication.",
  input: z.object({ filter: zFilter }),
  handler: (_ctx, i) => {
    const r = resolveRecipients(i.filter);
    return { count: r.length, description: describeFilter(i.filter), recipients: r.map(recipientRow) };
  },
});

const commView = (c: Communication) => ({ ...c, recipients: c.recipientInvestorIds.length, recipientNames: c.recipientInvestorIds.slice(0, 6).map((id) => investorName(id)), audience: describeFilter(c.recipientFilter) });

def({
  name: "save_communication_draft",
  title: "Save communication draft",
  category: "Communications",
  effect: "draft",
  audience: "admin",
  description:
    "Create or update a draft communication (a message from Nordhavn to a group of investors): subject, Markdown body, recipients (explicit investor ids and/or a filter — see preview_recipients) and whether to also email (the platform notification is always sent). Pass communicationId to update an existing draft.",
  input: z.object({ communicationId: z.string().optional(), subject: z.string().min(3), body: z.string().min(3), recipientInvestorIds: z.array(z.string()).optional(), filter: zFilter.optional(), email: z.boolean().optional() }),
  handler: (ctx, i) => {
    let ids: string[];
    if (i.filter) ids = resolveRecipients({ ...i.filter, investorIds: i.recipientInvestorIds?.length ? i.recipientInvestorIds : i.filter.investorIds }).map((x) => x.id);
    else if (i.recipientInvestorIds) {
      for (const id of i.recipientInvestorIds) assertInvestorAccess(ctx, id);
      ids = [...new Set(i.recipientInvestorIds)];
    } else ids = [];
    const s = db();
    if (i.communicationId) {
      const c = s.communications.find((x) => x.id === i.communicationId);
      if (!c) throw new PortalError(`Communication ${i.communicationId} not found`);
      if (c.status !== "draft") throw new PortalError("This communication was already sent");
      c.subject = i.subject;
      c.body = i.body;
      if (i.filter || i.recipientInvestorIds) {
        c.recipientInvestorIds = ids;
        c.recipientFilter = i.filter ? (i.filter as Record<string, unknown>) : { investorIds: ids };
      }
      if (i.email !== undefined) c.channels = { platform: true, email: i.email };
      c.updatedAt = nowIso();
      if (ctx.actor.type === "agent") c.aiGenerated = true;
      audit(ctx, "communication.update", "communication", c.id, undefined, `Updated the draft communication "${c.subject}" (${c.recipientInvestorIds.length} recipients)`, undefined, { feed: false });
      return commView(c);
    }
    const c: Communication = {
      id: newId("com"),
      subject: i.subject,
      body: i.body,
      recipientInvestorIds: ids,
      recipientFilter: i.filter ? (i.filter as Record<string, unknown>) : { investorIds: ids },
      channels: { platform: true, email: i.email ?? false },
      status: "draft",
      createdBy: ctx.actor,
      createdAt: nowIso(),
      aiGenerated: ctx.actor.type === "agent" || undefined,
    };
    s.communications.push(c);
    audit(ctx, "communication.create", "communication", c.id, undefined, `Drafted the communication "${c.subject}" (${ids.length} recipients)`, undefined, { feed: false });
    return commView(c);
  },
});

def({
  name: "delete_communication_draft",
  title: "Discard communication draft",
  category: "Communications",
  effect: "draft",
  audience: "admin",
  description: "Discard a draft communication that has not been sent.",
  input: z.object({ communicationId: z.string() }),
  handler: (ctx, i) => {
    const s = db();
    const c = s.communications.find((x) => x.id === i.communicationId);
    if (!c) throw new PortalError(`Communication ${i.communicationId} not found`);
    if (c.status !== "draft") throw new PortalError("Sent communications cannot be deleted");
    s.communications = s.communications.filter((x) => x.id !== c.id);
    audit(ctx, "communication.discard", "communication", c.id, undefined, `Discarded the draft "${c.subject}"`, undefined, { feed: false });
    return { ok: true };
  },
});

def({
  name: "list_communications",
  title: "List communications",
  category: "Communications",
  effect: "read",
  audience: "admin",
  description: "Communications (bulk messages to investors): drafts and sent, with subject, body, audience, number of recipients, channels, who created/sent them and when.",
  input: z.object({ status: z.enum(["draft", "sent"]).optional(), communicationId: z.string().optional(), limit: zLimit }),
  handler: (_ctx, i) =>
    db()
      .communications.filter((c) => (!i.status || c.status === i.status) && (!i.communicationId || c.id === i.communicationId))
      .sort((a, b) => (b.sentAt ?? b.updatedAt ?? b.createdAt).localeCompare(a.sentAt ?? a.updatedAt ?? a.createdAt))
      .slice(0, i.limit ?? 200)
      .map(commView),
});

def({
  name: "send_communication",
  title: "Send communication",
  category: "Communications",
  effect: "commit",
  audience: "admin",
  description: "Send a draft communication: every recipient gets a platform notification with the message (and a simulated email when the email channel is on). Agents' calls wait for approval.",
  input: z.object({ communicationId: z.string() }),
  describe: (i) => {
    const c = db().communications.find((x) => x.id === i.communicationId);
    if (!c) throw new PortalError(`Communication ${i.communicationId} not found`);
    return { title: `Send "${c.subject}" to ${c.recipientInvestorIds.length} investor${c.recipientInvestorIds.length === 1 ? "" : "s"}`, summary: `${describeFilter(c.recipientFilter)} · platform${c.channels.email ? " + email" : ""}\n\n${c.body.slice(0, 400)}` };
  },
  handler: (ctx, i) => {
    const c = db().communications.find((x) => x.id === i.communicationId);
    if (!c) throw new PortalError(`Communication ${i.communicationId} not found`);
    if (c.status !== "draft") throw new PortalError("This communication was already sent");
    if (!c.recipientInvestorIds.length) throw new PortalError("The communication has no recipients");
    for (const id of c.recipientInvestorIds) {
      const inv = db().investors.find((x) => x.id === id);
      if (!inv) continue;
      notifyInvestor(inv.id, "COMMUNICATION", c.subject, `/notifications?id=${c.id}`, c.body);
      if (c.channels.email) sendEmail(ctx, { to: inv.email, toName: inv.name, investorId: inv.id, subject: c.subject, body: c.body, kind: "communication", link: "/notifications", refId: c.id });
      inv.activity.push({ ...activity(ctx.actor, "communication.received", `Message from Nordhavn: ${c.subject}`), href: "/notifications" });
    }
    c.status = "sent";
    c.sentAt = nowIso();
    c.sentBy = ctx.actor;
    audit(ctx, "communication.send", "communication", c.id, undefined, `Sent "${c.subject}" to ${c.recipientInvestorIds.length} investors (platform${c.channels.email ? " + email" : ""})`, undefined, { feed: false });
    return commView(c);
  },
});

// =====================================================================
// Outbox & reminders
// =====================================================================

def({
  name: "list_outbox",
  title: "List outbox (simulated emails)",
  category: "Communications",
  effect: "read",
  audience: "admin",
  description: "Simulated emails sent to investors and prospects: invites and reminders, onboarding reminders, KYC updates, capital call notices and reminders, distribution notices, report alerts, proposals, communications and message notifications. Filter by investor, kind or text.",
  input: z.object({ investorId: z.string().optional(), kind: z.string().optional(), q: z.string().optional(), limit: zLimit }),
  handler: (_ctx, i) => {
    const q = i.q?.toLowerCase();
    return db()
      .outbox.filter((m) => (!i.investorId || m.investorId === i.investorId) && (!i.kind || m.kind === i.kind) && (!q || `${m.to} ${m.toName ?? ""} ${m.subject} ${m.body}`.toLowerCase().includes(q)))
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, i.limit ?? 300)
      .map((m) => ({ ...m, investor: m.investorId ? investorName(m.investorId) : undefined }));
  },
});

const REMINDER_KINDS = ["onboarding_reminder", "capital_call_reminder", "kyc_changes_requested", "subscription_update", "other"] as const;
const REMINDER_TITLES: Record<string, string> = { onboarding_reminder: "Onboarding reminder", capital_call_reminder: "Capital call reminder", kyc_changes_requested: "KYC change request reminder", subscription_update: "Subscription reminder", other: "Reminder" };

def({
  name: "send_investor_reminder",
  title: "Send reminder to investor",
  category: "Communications",
  effect: "commit",
  audience: "admin",
  description:
    "Send a reminder to an investor — onboarding not finished, capital call due or overdue (capital-call-reminder), KYC changes outstanding, subscription awaiting signature, or other — as a (simulated) email plus a portal notification. Give a clear subject and a short, polite, personalised body; optionally link it to an account, transaction or subscription. Agents' calls wait for approval.",
  input: z.object({
    investorId: zInvestorId,
    kind: z.enum(REMINDER_KINDS),
    subject: z.string().min(3),
    body: z.string().min(10),
    accountId: zAccountId.optional(),
    transactionId: z.string().optional(),
    subscriptionId: z.string().optional(),
  }),
  describe: (i, ctx) => {
    const inv = assertInvestorAccess(ctx, i.investorId);
    // describe() runs when the request is queued: one pending reminder per investor and kind (and transaction) at a time.
    const dup = db().approvals.find((a) => {
      if (a.status !== "pending" || a.toolName !== "send_investor_reminder") return false;
      const x = a.input as { investorId?: string; kind?: string; transactionId?: string };
      return x.investorId === inv.id && x.kind === i.kind && (x.transactionId ?? null) === (i.transactionId ?? null);
    });
    if (dup) throw new PortalError(`An identical ${(REMINDER_TITLES[i.kind] ?? "reminder").toLowerCase()} to ${inv.name} is already waiting for approval (${dup.id}, “${(dup.input as { subject?: string }).subject ?? dup.title}”). Do not queue another one — approve, edit or reject that request in Approvals.`);
    return { title: `${REMINDER_TITLES[i.kind] ?? "Reminder"} to ${inv.name}`, summary: `${i.subject}\n\n${i.body.slice(0, 500)}`, investorId: inv.id };
  },
  handler: (ctx, i) => {
    const inv = assertInvestorAccess(ctx, i.investorId);
    const s = db();
    let link = "/";
    let refId: string | undefined;
    if (i.transactionId) {
      const t = s.transactions.find((x) => x.id === i.transactionId && x.investorId === inv.id);
      if (!t) throw new PortalError(`Transaction ${i.transactionId} not found on ${inv.name}`);
      link = `/portfolio/${t.holdingId}`;
      refId = t.id;
    } else if (i.subscriptionId) {
      const sub = assertSubscriptionAccess(ctx, i.subscriptionId);
      if (sub.investorId !== inv.id) throw new PortalError(`Subscription ${i.subscriptionId} not found on ${inv.name}`);
      link = `/opportunities/${sub.opportunityId}/invest?subscription=${sub.id}`;
      refId = sub.id;
    } else if (i.accountId) {
      const acc = s.accounts.find((a) => (a.id === i.accountId || a.number === i.accountId) && a.investorId === inv.id);
      if (!acc) throw new PortalError(`Account ${i.accountId} not found on ${inv.name}`);
      link = continueLinkFor(acc);
      refId = acc.id;
    } else if (i.kind === "onboarding_reminder" || i.kind === "kyc_changes_requested") {
      // No account named: link the investor's first account that is still being set up.
      const open = s.accounts.filter((a) => a.investorId === inv.id && ["changes_requested", "onboarding", "draft"].includes(a.status));
      const acc = open.find((a) => a.status === "changes_requested") ?? open[0];
      if (acc) {
        link = continueLinkFor(acc);
        refId = acc.id;
      }
    }
    const kind: OutboxKind = i.kind === "other" ? "notification" : i.kind;
    const m = sendToInvestor(ctx, inv.id, { subject: i.subject, body: i.body, kind, link, refId, notify: { type: i.kind === "capital_call_reminder" ? "CAPITAL_CALL" : i.kind === "subscription_update" ? "SUBSCRIPTION_UPDATE" : "GENERAL", title: i.subject, href: link } });
    audit(ctx, "reminder.send", "investor", inv.id, inv.id, `Sent a reminder: ${i.subject}`, undefined, { href: link });
    // A reminder of the same kind was just sent: other queued ones for this investor are now duplicates.
    supersedeReminderApprovals(ctx, inv.id, (x) => x.kind === i.kind && (x.transactionId ?? null) === (i.transactionId ?? null), `${REMINDER_TITLES[i.kind] ?? "Reminder"} sent to ${inv.name} in the meantime`);
    return { ok: true, outboxId: m.id, to: m.to, link };
  },
});

// =====================================================================
// Advisor inbox (message threads)
// =====================================================================

const unreadForAdvisors = (t: MessageThread) => t.unreadBy.includes("advisors");

const threadRow = (t: MessageThread) => {
  const visible = t.messages.filter((m) => !m.draft);
  const last = visible.at(-1);
  return {
    id: t.id,
    investorId: t.investorId,
    investor: investorName(t.investorId),
    accountId: t.accountId,
    subject: t.subject,
    status: t.status,
    unread: unreadForAdvisors(t),
    assignedTo: t.assignedTo,
    assignedToName: t.assignedTo ? displayName(t.assignedTo) : undefined,
    messages: visible.length,
    hasDraft: t.messages.some((m) => m.draft),
    lastMessage: last ? { from: last.fromName ?? last.from, fromRole: last.fromRole, at: last.at, preview: last.body.replace(/\s+/g, " ").slice(0, 160) } : undefined,
    triage: t.triage,
    updatedAt: t.updatedAt,
    createdAt: t.createdAt,
  };
};

def({
  name: "list_inbox_threads",
  title: "Advisor inbox",
  category: "Messages",
  effect: "read",
  audience: "admin",
  description: "All secure message threads between investors and advisors (the advisor inbox): subject, investor, status (open, waiting_on_advisor, waiting_on_investor, closed), unread for advisors, assignee, last message preview, AI triage (intent, priority) and whether an AI draft reply is waiting. Filter by status, assignee, investor, unread or text.",
  input: z.object({ status: z.enum(["open", "waiting_on_advisor", "waiting_on_investor", "closed"]).optional(), assignedTo: z.string().optional(), investorId: z.string().optional(), unreadOnly: z.boolean().optional(), q: z.string().optional(), limit: zLimit }),
  handler: (_ctx, i) => {
    const q = i.q?.toLowerCase();
    return db()
      .threads.filter(
        (t) =>
          (!i.status || t.status === i.status) &&
          (!i.assignedTo || t.assignedTo === i.assignedTo) &&
          (!i.investorId || t.investorId === i.investorId) &&
          (!i.unreadOnly || unreadForAdvisors(t)) &&
          (!q || `${t.subject} ${investorName(t.investorId)} ${t.messages.map((m) => m.body).join(" ")}`.toLowerCase().includes(q)),
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, i.limit ?? 300)
      .map(threadRow);
  },
});

def({
  name: "get_inbox_thread",
  title: "Get thread (advisor view)",
  category: "Messages",
  effect: "read",
  audience: "admin",
  description: "One message thread with every message, including AI draft replies that have not been sent (draft: true), the AI triage and the investor's context (accounts, advisor).",
  input: z.object({ threadId: z.string() }),
  handler: (ctx, i) => {
    const t = assertThreadAccess(ctx, i.threadId);
    const inv = db().investors.find((x) => x.id === t.investorId);
    return { ...threadRow(t), messages: t.messages, investorProfile: inv ? { id: inv.id, name: inv.name, clientNumber: inv.clientNumber, email: inv.email, advisor: inv.advisor, advisorName: displayName(inv.advisor), status: inv.status, riskProfile: inv.riskProfile } : undefined };
  },
});

def({
  name: "assign_thread",
  title: "Assign / update thread",
  category: "Messages",
  effect: "draft",
  audience: "admin",
  description: "Assign a message thread to an advisor, change its status (open, waiting_on_advisor, waiting_on_investor, closed) and/or mark it read for the advisor team.",
  input: z.object({ threadId: z.string(), assignedTo: z.string().nullable().optional(), status: z.enum(["open", "waiting_on_advisor", "waiting_on_investor", "closed"]).optional(), markRead: z.boolean().optional() }),
  handler: (ctx, i) => {
    const t = assertThreadAccess(ctx, i.threadId);
    const changes: string[] = [];
    if (i.assignedTo !== undefined) {
      if (i.assignedTo) assertAdvisor(i.assignedTo);
      t.assignedTo = i.assignedTo ?? undefined;
      changes.push(i.assignedTo ? `assigned to ${displayName(i.assignedTo)}` : "unassigned");
    }
    if (i.status && i.status !== t.status) {
      t.status = i.status;
      changes.push(`status ${i.status.replace(/_/g, " ")}`);
    }
    if (i.markRead !== undefined) {
      if (i.markRead) t.unreadBy = t.unreadBy.filter((u) => u !== "advisors");
      else if (!t.unreadBy.includes("advisors")) t.unreadBy.push("advisors");
    }
    if (changes.length) audit(ctx, "thread.update", "thread", t.id, t.investorId, `Thread "${t.subject}": ${changes.join(", ")}`, undefined, { feed: false });
    return threadRow(t);
  },
});

def({
  name: "reply_to_thread",
  title: "Send message to investor (advisor)",
  category: "Messages",
  effect: "commit",
  audience: "admin",
  description:
    "Advisor → investor secure message: reply to a thread (threadId), or start a new thread with an investor (investorId + subject). Can publish an AI draft reply (draftMessageId; body overrides its text). The investor gets a notification and a simulated email. Agents' calls wait for approval.",
  input: z.object({ threadId: z.string().optional(), investorId: zInvestorId.optional(), subject: z.string().optional(), body: z.string().min(1), draftMessageId: z.string().optional(), close: z.boolean().optional().describe("Close the thread after replying") }),
  describe: (i, ctx) => {
    if (i.threadId) {
      const t = assertThreadAccess(ctx, i.threadId);
      return { title: `Reply to ${investorName(t.investorId)}: ${t.subject}`, summary: i.body.slice(0, 600), investorId: t.investorId };
    }
    if (!i.investorId) throw new PortalError("threadId or investorId is required");
    const inv = assertInvestorAccess(ctx, i.investorId);
    return { title: `Message to ${inv.name}: ${i.subject ?? "(no subject)"}`, summary: i.body.slice(0, 600), investorId: inv.id };
  },
  handler: (ctx, i) => {
    requireAdmin(ctx);
    const s = db();
    const advisor = actingAdvisor(ctx);
    let t: MessageThread;
    if (i.threadId) t = assertThreadAccess(ctx, i.threadId);
    else {
      if (!i.investorId) throw new PortalError("threadId or investorId is required");
      if (!i.subject?.trim()) throw new PortalError("A subject is required for a new thread");
      const inv = assertInvestorAccess(ctx, i.investorId);
      t = { id: newId("thr"), investorId: inv.id, subject: i.subject.trim(), messages: [], status: "open", unreadBy: [], createdAt: nowIso(), updatedAt: nowIso(), assignedTo: advisor };
      s.threads.push(t);
    }
    const inv = assertInvestorAccess(ctx, t.investorId);
    let msg: Message;
    const draft = i.draftMessageId ? t.messages.find((m) => m.id === i.draftMessageId && m.draft) : undefined;
    if (i.draftMessageId && !draft) throw new PortalError(`Draft ${i.draftMessageId} not found on this thread`);
    if (draft) {
      draft.draft = false;
      draft.body = i.body;
      draft.at = nowIso();
      draft.from = advisor;
      draft.fromName = displayName(advisor);
      draft.fromRole = "admin";
      msg = draft;
    } else {
      msg = { id: newId("msg"), from: advisor, fromName: displayName(advisor), fromRole: "admin", body: i.body, at: nowIso() };
      t.messages.push(msg);
    }
    t.updatedAt = msg.at;
    t.status = i.close ? "closed" : "waiting_on_investor";
    t.unreadBy = t.unreadBy.filter((u) => u !== "advisors");
    const readers = [inv.username, ...inv.members.map((m) => m.username)].filter((u): u is string => Boolean(u));
    for (const u of new Set(readers)) if (!t.unreadBy.includes(u)) t.unreadBy.push(u);
    t.assignedTo ??= advisor;
    sendToInvestor(ctx, inv.id, {
      subject: `New message from ${msg.fromName}: ${t.subject}`,
      body: `You have a new secure message from ${msg.fromName} in the Nordhavn Investor Portal.\n\nSubject: ${t.subject}\n\nSign in to read and reply.`,
      kind: "message_notification",
      link: `/messages?thread=${t.id}`,
      refId: t.id,
      notify: { type: "MESSAGE_RECEIVED", title: `New message from ${msg.fromName}`, href: `/messages?thread=${t.id}` },
    });
    audit(ctx, "message.send", "thread", t.id, inv.id, `Sent a message: ${t.subject}`, undefined, { href: `/messages?thread=${t.id}` });
    return { threadId: t.id, messageId: msg.id, status: t.status };
  },
});

// =====================================================================
// Subscriptions (admin)
// =====================================================================

def({
  name: "get_subscription_detail",
  title: "Get subscription (advisor view)",
  category: "Subscriptions",
  effect: "read",
  audience: "admin",
  description: "One subscription with every step's data (investment details, source of funds, bank account, professional screening, documents acknowledged, signatories), status, GP exchange, who prepared it, activity, the resulting holding and the proposal it came from.",
  input: z.object({ subscriptionId: z.string() }),
  handler: (ctx, i) => {
    const sub = assertSubscriptionAccess(ctx, i.subscriptionId);
    const s = db();
    const o = s.opportunities.find((x) => x.id === sub.opportunityId);
    return {
      ...sub,
      investor: investorName(sub.investorId),
      account: accountLabel(sub.accountId),
      opportunity: o ? { id: o.id, name: o.name, shortName: o.shortName, structure: o.structure, currency: o.currency, workflowKey: o.workflowKey, status: o.status } : null,
      shareClass: o?.shareClasses.find((c) => c.id === sub.shareClassId),
      gpExchanges: s.gpExchanges.filter((g) => g.refId === sub.id),
      holding: sub.holdingId ? s.holdings.find((h) => h.id === sub.holdingId) : undefined,
      proposal: sub.proposalId ? s.proposals.find((p) => p.id === sub.proposalId) : undefined,
      documents: s.documents.filter((d) => d.subscriptionId === sub.id).map((d) => ({ id: d.id, title: d.title, fileId: d.fileId, category: d.category, uploadedAt: d.uploadedAt })),
    };
  },
});

def({
  name: "cancel_unsigned_subscription",
  title: "Cancel unsigned subscription",
  category: "Subscriptions",
  effect: "commit",
  audience: "admin",
  description: "Cancel a subscription that has not been signed yet (draft or awaiting signature), with a reason that is shown to the investor (cancel-unsigned-subscription). The investor is notified. Agents' calls wait for approval.",
  input: z.object({ subscriptionId: z.string(), reason: z.string().min(3), notifyInvestor: z.boolean().optional().describe("Default true") }),
  describe: (i, ctx) => {
    const sub = assertSubscriptionAccess(ctx, i.subscriptionId);
    return { title: `Cancel the unsigned ${opportunityShortName(sub.opportunityId)} subscription of ${investorName(sub.investorId)}`, summary: `${fmtMoney(sub.amount, sub.currency)} · ${sub.status.replace(/_/g, " ")} — reason: ${i.reason}`, investorId: sub.investorId };
  },
  handler: (ctx, i) => {
    const sub = assertSubscriptionAccess(ctx, i.subscriptionId);
    if (!["draft", "awaiting_signature"].includes(sub.status)) throw new PortalError(`Only unsigned subscriptions (draft or awaiting signature) can be cancelled — this one is ${sub.status.replace(/_/g, " ")}`);
    const before = sub.status;
    sub.status = "cancelled";
    sub.cancelledReason = i.reason;
    sub.updatedAt = nowIso();
    sub.activity.push(activity(ctx.actor, "subscription.cancel", `Cancelled the unsigned subscription`, i.reason));
    // Withdraw pending signature confirmations for it.
    for (const a of db().approvals.filter((x) => x.status === "pending" && x.input.subscriptionId === sub.id)) {
      a.status = "rejected";
      a.decidedBy = ctx.actor;
      a.decidedAt = nowIso();
      a.comment = `Subscription cancelled: ${i.reason}`;
    }
    const o = opportunityShortName(sub.opportunityId);
    if (i.notifyInvestor !== false)
      sendToInvestor(ctx, sub.investorId, {
        subject: `Your ${o} subscription was cancelled`,
        body: `Your subscription to ${opportunityName(sub.opportunityId)} (${fmtMoney(sub.amount, sub.currency)}) was cancelled before signature.\n\nReason: ${i.reason}\n\nContact your advisor if you have any questions.`,
        kind: "subscription_update",
        link: "/opportunities",
        refId: sub.id,
        notify: { type: "SUBSCRIPTION_UPDATE", title: `${o} subscription cancelled`, href: `/opportunities/${sub.opportunityId}` },
      });
    audit(ctx, "subscription.cancel", "subscription", sub.id, sub.investorId, `Cancelled the unsigned ${o} subscription (${fmtMoney(sub.amount, sub.currency)}) — ${i.reason}`, [{ field: "status", from: before, to: "cancelled" }], { href: `/opportunities/${sub.opportunityId}` });
    return { id: sub.id, status: sub.status, cancelledReason: sub.cancelledReason };
  },
});

// =====================================================================
// Opportunities: interest per opportunity (admin)
// =====================================================================

def({
  name: "list_opportunity_interest",
  title: "Interest per opportunity",
  category: "Opportunities",
  effect: "read",
  audience: "admin",
  description:
    "Per opportunity, how Nordhavn's clients are engaged: holders and total commitment/NAV, open subscriptions (count and amount by status), accepted subscriptions, proposals that include it (sent/accepted/declined) and investors who asked about it in messages. With opportunityId: the detailed lists (holders, subscriptions, proposals).",
  input: z.object({ opportunityId: zOpportunityId.optional() }),
  handler: (_ctx, i) => {
    const s = db();
    const opps = s.opportunities.filter((o) => !i.opportunityId || o.id === i.opportunityId);
    if (i.opportunityId && !opps.length) throw new PortalError(`Opportunity ${i.opportunityId} not found`);
    return opps.map((o) => {
      const holdings = s.holdings.filter((h) => h.opportunityId === o.id && h.status === "active");
      const subs = s.subscriptions.filter((x) => x.opportunityId === o.id);
      const open = subs.filter((x) => ["draft", "awaiting_signature", "signed", "submitted_to_gp"].includes(x.status));
      const props = s.proposals.filter((p) => p.items.some((it) => it.opportunityId === o.id));
      const mentions = s.threads.filter((t) => `${t.subject} ${t.messages.map((m) => m.body).join(" ")}`.toLowerCase().includes(o.shortName.split(" ")[0].toLowerCase()));
      const base = {
        id: o.id,
        name: o.name,
        shortName: o.shortName,
        manager: o.manager,
        assetClass: o.assetClass,
        structure: o.structure,
        status: o.status,
        currency: o.currency,
        minimumInvestment: o.minimumInvestment,
        riskLevel: o.riskLevel,
        eligibility: o.eligibility,
        closingDate: o.closingDate,
        targetReturn: o.targetReturn,
        holders: new Set(holdings.map((h) => h.investorId)).size,
        commitment: round2(holdings.reduce((a, h) => a + h.commitment, 0)),
        nav: round2(holdings.reduce((a, h) => a + h.nav, 0)),
        unfunded: round2(holdings.reduce((a, h) => a + h.unfunded, 0)),
        openSubscriptions: open.length,
        openSubscriptionAmount: round2(open.reduce((a, x) => a + x.amount, 0)),
        openByStatus: Object.fromEntries(["draft", "awaiting_signature", "signed", "submitted_to_gp"].map((st) => [st, open.filter((x) => x.status === st).length])),
        proposals: { total: props.length, open: props.filter((p) => p.status === "sent" || p.status === "viewed").length, accepted: props.filter((p) => p.status === "accepted").length, declined: props.filter((p) => p.status === "declined").length },
        messageMentions: mentions.length,
      };
      if (!i.opportunityId) return base;
      return {
        ...base,
        holderList: holdings.map((h) => ({ holdingId: h.id, investorId: h.investorId, investor: investorName(h.investorId), account: accountLabel(h.accountId), commitment: h.commitment, called: h.called, nav: h.nav, unfunded: h.unfunded, currency: h.currency, inceptionDate: h.inceptionDate })),
        subscriptionList: subs.map((x) => ({ id: x.id, investorId: x.investorId, investor: investorName(x.investorId), account: accountLabel(x.accountId), amount: x.amount, currency: x.currency, status: x.status, createdAt: x.createdAt, createdBy: x.createdBy })),
        proposalList: props.map((p) => ({ id: p.id, investorId: p.investorId, investor: investorName(p.investorId), title: p.title, status: p.status, amount: p.items.find((it) => it.opportunityId === o.id)?.amount, currency: p.items.find((it) => it.opportunityId === o.id)?.currency, sentAt: p.sentAt, aiGenerated: p.aiGenerated })),
        interestedInvestors: mentions.map((t) => ({ threadId: t.id, investorId: t.investorId, investor: investorName(t.investorId), subject: t.subject, at: t.updatedAt })),
      };
    });
  },
});

// =====================================================================
// Users (Settings → Users)
// =====================================================================

def({
  name: "list_portal_users",
  title: "List portal logins",
  category: "Investors",
  effect: "read",
  audience: "admin",
  description: "Portal logins (data/users.json): username, display name, role (admin = advisor, investor), linked investor profile, email, created date and last sign-in. Never returns password hashes.",
  input: z.object({}),
  handler: () => {
    const s = db();
    const lastLogin = new Map<string, string>();
    for (const e of s.audit) if (e.action === "auth.login" && e.actor.type === "user") lastLogin.set(e.actor.id, e.at);
    return loadUsers().map((u) => {
      const inv = u.investorId ? s.investors.find((x) => x.id === u.investorId) : undefined;
      return { username: u.username, name: u.name ?? u.username, role: u.role === "investor" ? "investor" : "admin", investorId: u.investorId, investor: inv?.name, clientNumber: inv?.clientNumber, email: u.email ?? (getUserRecord(u.username)?.email || inv?.email), createdAt: u.createdAt, lastLoginAt: lastLogin.get(u.username) ?? inv?.lastLoginAt, clients: u.role === "investor" ? undefined : s.investors.filter((x) => x.advisor === u.username).length };
    });
  },
});
