import "server-only";
import { z } from "zod";
import { displayName, getUserRecord } from "../../users";
import {
  assertAccountAccess,
  assertDocumentAccess,
  assertHoldingAccess,
  assertInvestorAccess,
  canSeeDocument,
  filterByScope,
  isAdmin,
  requireAdmin,
  resolveInvestorId,
  scopeInvestorId,
} from "../access";
import { audit } from "../audit";
import { accountLabel, investorName, opportunityName, portfolioTotals, upcomingCalls } from "../common";
import { db } from "../db";
import { verifyAudit } from "../integrity";
import { approvalVisible, decideApproval, def, zAccountId, zHoldingId, zInvestorId, zLimit, zOpportunityId } from "../registry";
import type { InvestmentAccount, PortalDocument } from "../types";
import { PortalError, daysBetween, today, type Ctx } from "../util";

/**
 * FOUNDATION — platform tools and the core read tools every area and agent relies on.
 * Areas may enhance a core tool by re-def()-ing the same name in their own module (see tools.ts); keep inputs
 * backwards compatible because agents and pages already call them.
 */

// ---------- helpers ----------

const stripForInvestor = (ctx: Ctx, a: InvestmentAccount) => {
  if (isAdmin(ctx)) return a;
  // The pre-check brief and internal risk rating are advisor-only.
  const { riskRating: _r, ...rest } = a;
  return { ...rest, onboarding: { ...a.onboarding, precheck: undefined } };
};

const accountRow = (a: InvestmentAccount) => ({
  id: a.id,
  number: a.number,
  investorId: a.investorId,
  investor: investorName(a.investorId),
  name: a.name,
  accountType: a.accountType,
  entityType: a.entityType,
  workflowKey: a.workflowKey,
  currency: a.currency,
  status: a.status,
  completedSteps: a.onboarding.completedStepIds.length,
  totalSteps: a.onboarding.sequence.length,
  startedAt: a.onboarding.startedAt,
  updatedAt: a.onboarding.updatedAt,
  submittedAt: a.onboarding.submittedAt,
  daysSinceUpdate: a.onboarding.updatedAt ? daysBetween(a.onboarding.updatedAt.slice(0, 10), today()) : null,
  openChangeRequests: a.onboarding.changeRequests.filter((c) => !c.resolvedAt).length,
  prefillStatus: a.onboarding.prefill?.status,
  kycExpiresAt: a.kycExpiresAt,
});

const docRow = (d: PortalDocument) => ({
  id: d.id,
  title: d.title,
  category: d.category,
  kycType: d.kycType,
  investorId: d.investorId,
  accountId: d.accountId,
  holdingId: d.holdingId,
  opportunityId: d.opportunityId,
  opportunity: d.opportunityId ? opportunityName(d.opportunityId) : undefined,
  date: d.date,
  period: d.period,
  uploadedAt: d.uploadedAt,
  uploadedBy: d.uploadedBy,
  fileId: d.fileId,
  hasSummary: Boolean(d.aiSummary),
  expiresAt: d.expiresAt,
  visibleToInvestor: d.visibleToInvestor,
});

// =====================================================================
// Context
// =====================================================================

def({
  name: "get_my_context",
  title: "Who am I / my scope",
  category: "Investors",
  effect: "read",
  description:
    "Who the caller acts for and their access scope: role (admin = advisor, sees all investors; investor = sees only their own data), display name, and for investors their profile, accounts, portfolio totals per currency, pending confirmations and unread notifications. Call this first.",
  input: z.object({}),
  handler: (ctx) => {
    const username = ctx.actor.type === "user" ? ctx.actor.id : ctx.actor.onBehalfOf;
    const base = { actor: ctx.actor, actsFor: username, name: displayName(username), role: isAdmin(ctx) ? "admin" : "investor", today: today() };
    if (isAdmin(ctx)) {
      const s = db();
      return {
        ...base,
        scope: "All investors of Nordhavn Private Bank",
        counts: {
          investors: s.investors.length,
          accounts: s.accounts.length,
          onboardingInProgress: s.accounts.filter((a) => ["draft", "onboarding", "changes_requested", "submitted"].includes(a.status)).length,
          pendingApprovals: s.approvals.filter((a) => a.status === "pending").length,
          capitalCallsNext30Days: upcomingCalls(30).length,
        },
      };
    }
    const investorId = scopeInvestorId(ctx);
    if (!investorId) return { ...base, scope: "No investor profile linked to this login" };
    const inv = assertInvestorAccess(ctx, investorId);
    const s = db();
    const holdings = s.holdings.filter((h) => h.investorId === investorId && h.status === "active");
    return {
      ...base,
      scope: `Only ${inv.name}'s own data`,
      investor: { id: inv.id, name: inv.name, type: inv.type, advisor: displayName(inv.advisor), advisorUsername: inv.advisor, riskProfile: inv.riskProfile, status: inv.status },
      accounts: s.accounts.filter((a) => a.investorId === investorId).map((a) => ({ id: a.id, number: a.number, name: a.name, accountType: a.accountType, status: a.status })),
      portfolio: portfolioTotals(holdings),
      holdings: holdings.length,
      pendingConfirmations: s.approvals.filter((a) => a.status === "pending" && approvalVisible(ctx.scope, a)).length,
      unreadNotifications: s.notifications.filter((n) => n.audience === "investor" && n.investorId === investorId && !n.readBy.includes(username ?? "")).length,
    };
  },
});

// =====================================================================
// Investors & accounts (core reads)
// =====================================================================

def({
  name: "list_investors",
  title: "List investors",
  category: "Investors",
  effect: "read",
  description:
    "Investor profiles (clients) with status, segment, risk profile, country, advisor, number of accounts and holdings, and the asset classes they hold (active holdings). Investors only see themselves. Filter by text, status, segment, risk profile(s), advisor, country, tag, or exposure: noExposureTo / hasExposureTo an asset class (e.g. \"Infrastructure\", \"Private Credit\") — screen a whole group in one call.",
  input: z.object({
    q: z.string().optional().describe("Text search in name, email, client number, tags"),
    status: z.enum(["invited", "onboarding", "active", "inactive"]).optional(),
    segment: z.string().optional(),
    riskProfile: z.array(z.enum(["conservative", "balanced", "growth", "aggressive"])).optional().describe("Any of these risk profiles"),
    advisor: z.string().optional().describe("Advisor username"),
    country: z.string().optional(),
    tag: z.string().optional(),
    noExposureTo: z.string().optional().describe("Only investors with no active holding in this asset class (case-insensitive, e.g. Infrastructure)"),
    hasExposureTo: z.string().optional().describe("Only investors with an active holding in this asset class"),
    limit: zLimit,
  }),
  handler: (ctx, i) => {
    const s = db();
    const q = i.q?.toLowerCase();
    const classesOf = (investorId: string) => [...new Set(s.holdings.filter((h) => h.investorId === investorId && h.status === "active").map((h) => s.opportunities.find((o) => o.id === h.opportunityId)?.assetClass ?? "Other"))];
    const holds = (investorId: string, cls: string) => classesOf(investorId).some((c) => c.toLowerCase().includes(cls.toLowerCase()));
    return filterByScope(ctx, s.investors.map((x) => ({ ...x, investorId: x.id })))
      .filter(
        (x) =>
          (!q || [x.name, x.email, x.clientNumber, ...x.tags].some((v) => v?.toLowerCase().includes(q))) &&
          (!i.status || x.status === i.status) &&
          (!i.segment || x.segment === i.segment) &&
          (!i.advisor || x.advisor === i.advisor) &&
          (!i.country || x.country === i.country.toUpperCase()) &&
          (!i.tag || x.tags.includes(i.tag)) &&
          (!i.riskProfile?.length || i.riskProfile.includes(x.riskProfile)) &&
          (!i.noExposureTo || !holds(x.id, i.noExposureTo)) &&
          (!i.hasExposureTo || holds(x.id, i.hasExposureTo)),
      )
      .slice(0, i.limit ?? 200)
      .map((x) => ({
        id: x.id,
        clientNumber: x.clientNumber,
        name: x.name,
        type: x.type,
        email: x.email,
        country: x.country,
        segment: x.segment,
        riskProfile: x.riskProfile,
        status: x.status,
        advisor: x.advisor,
        advisorName: displayName(x.advisor),
        tags: x.tags,
        accounts: s.accounts.filter((a) => a.investorId === x.id).length,
        holdings: s.holdings.filter((h) => h.investorId === x.id).length,
        assetClasses: classesOf(x.id),
        lastLoginAt: x.lastLoginAt,
      }));
  },
});

def({
  name: "get_investor",
  title: "Get investor profile",
  category: "Investors",
  effect: "read",
  description: "One investor profile: details, members, accounts (with onboarding status), portfolio totals per currency, open subscriptions, upcoming capital calls and recent activity. Advisors also get notes count and the AI summary.",
  input: z.object({ investorId: zInvestorId.optional() }),
  handler: (ctx, i) => {
    const id = resolveInvestorId(ctx, i.investorId)!;
    const inv = assertInvestorAccess(ctx, id);
    const s = db();
    const holdings = s.holdings.filter((h) => h.investorId === id);
    const { activity, aiSummary, notes, ...profile } = inv;
    return {
      ...profile,
      advisorName: displayName(inv.advisor),
      ...(isAdmin(ctx) ? { notes, aiSummary, notesCount: s.notes.filter((n) => n.investorId === id).length } : {}),
      accounts: s.accounts.filter((a) => a.investorId === id).map(accountRow),
      portfolio: portfolioTotals(holdings.filter((h) => h.status === "active")),
      holdings: holdings.map((h) => ({ id: h.id, opportunity: opportunityName(h.opportunityId), account: accountLabel(h.accountId), currency: h.currency, commitment: h.commitment, nav: h.nav, unfunded: h.unfunded })),
      openSubscriptions: s.subscriptions.filter((x) => x.investorId === id && !["accepted", "rejected", "cancelled", "expired"].includes(x.status)).map((x) => ({ id: x.id, opportunity: opportunityName(x.opportunityId), amount: x.amount, currency: x.currency, status: x.status })),
      upcomingCapitalCalls: upcomingCalls(30, id).map((t) => ({ id: t.id, opportunity: opportunityName(t.opportunityId), amount: t.amount, currency: t.currency, dueDate: t.dueDate, status: t.status })),
      recentActivity: activity.slice(-15).reverse(),
    };
  },
});

def({
  name: "list_accounts",
  title: "List investment accounts",
  category: "Accounts & onboarding",
  effect: "read",
  description: "Investment accounts with onboarding status and progress, days since the onboarding was last updated, open change requests, prefill status and KYC expiry. Filter by investor, status, workflow, account type, or stalled (no update for N days).",
  input: z.object({
    investorId: zInvestorId.optional(),
    status: z.enum(["draft", "onboarding", "submitted", "changes_requested", "approved", "rejected", "inactive"]).optional(),
    workflowKey: z.enum(["royc", "isquared-aut"]).optional(),
    accountType: z.enum(["individual", "joint", "entity"]).optional(),
    stalledDays: z.number().int().optional().describe("Only onboardings (draft/onboarding/changes_requested) not updated for at least this many days"),
    limit: zLimit,
  }),
  handler: (ctx, i) =>
    filterByScope(ctx, db().accounts)
      .filter(
        (a) =>
          (!i.investorId || a.investorId === i.investorId) &&
          (!i.status || a.status === i.status) &&
          (!i.workflowKey || a.workflowKey === i.workflowKey) &&
          (!i.accountType || a.accountType === i.accountType) &&
          (!i.stalledDays ||
            (["draft", "onboarding", "changes_requested"].includes(a.status) && a.onboarding.updatedAt && daysBetween(a.onboarding.updatedAt.slice(0, 10), today()) >= i.stalledDays)),
      )
      .slice(0, i.limit ?? 300)
      .map(accountRow),
});

def({
  name: "get_account",
  title: "Get investment account",
  category: "Accounts & onboarding",
  effect: "read",
  description: "One investment account: holder, type, workflow, status, onboarding (step data, completed steps, sequence, change requests, prefill suggestions), KYC summary, bank accounts, documents, access and activity. Advisors also see the pre-check brief and risk rating.",
  input: z.object({ accountId: zAccountId }),
  handler: (ctx, i) => {
    const a = assertAccountAccess(ctx, i.accountId);
    const docs = db().documents.filter((d) => a.documents.includes(d.id) || d.accountId === a.id).filter((d) => canSeeDocument(ctx, d));
    return { ...stripForInvestor(ctx, a), investor: investorName(a.investorId), documentList: docs.map(docRow) };
  },
});

// =====================================================================
// Opportunities, holdings, transactions, subscriptions (core reads)
// =====================================================================

def({
  name: "list_opportunities",
  title: "List opportunities",
  category: "Opportunities",
  effect: "read",
  description: "The GP's fund catalogue (opportunities): name, manager, asset class, structure (closed_end or evergreen), currency, minimum investment, status (open, upcoming, closed), risk level (SRI 1–7), eligibility and target return.",
  input: z.object({
    status: z.enum(["open", "upcoming", "closed"]).optional(),
    assetClass: z.string().optional(),
    structure: z.enum(["closed_end", "evergreen"]).optional(),
  }),
  handler: (_ctx, i) =>
    db()
      .opportunities.filter((o) => (!i.status || o.status === i.status) && (!i.assetClass || o.assetClass === i.assetClass) && (!i.structure || o.structure === i.structure))
      .map((o) => ({
        id: o.id,
        name: o.name,
        shortName: o.shortName,
        manager: o.manager,
        assetClass: o.assetClass,
        structure: o.structure,
        currency: o.currency,
        minimumInvestment: o.minimumInvestment,
        status: o.status,
        riskLevel: o.riskLevel,
        eligibility: o.eligibility,
        targetReturn: o.targetReturn,
        closingDate: o.closingDate,
        tagline: o.tagline,
        latestNav: o.navHistory.at(-1),
      })),
});

def({
  name: "get_opportunity",
  title: "Get opportunity",
  category: "Opportunities",
  effect: "read",
  description: "Full opportunity page: overview, highlights, key terms, fees, share classes, FAQ, NAV history (evergreen), liquidity, suitability notes and data-room documents.",
  input: z.object({ opportunityId: zOpportunityId }),
  handler: (ctx, i) => {
    const o = db().opportunities.find((x) => x.id === i.opportunityId || x.shortName.toLowerCase() === i.opportunityId.toLowerCase());
    if (!o) throw new PortalError(`Opportunity ${i.opportunityId} not found`);
    const docs = db().documents.filter((d) => d.opportunityId === o.id && d.category === "data_room" && canSeeDocument(ctx, d));
    return { ...o, dataRoom: docs.map(docRow) };
  },
});

def({
  name: "list_holdings",
  title: "List holdings",
  category: "Portfolio",
  effect: "read",
  description: "Holdings (admitted investments) with commitment, called, distributed, NAV, unfunded, units, currency and metrics (TVPI, DPI, RVPI, IRR, total return). Investors see only their own. Filter by investor, account or opportunity.",
  input: z.object({ investorId: zInvestorId.optional(), accountId: zAccountId.optional(), opportunityId: zOpportunityId.optional(), limit: zLimit }),
  handler: (ctx, i) => {
    const accountId = i.accountId ? assertAccountAccess(ctx, i.accountId).id : undefined;
    return filterByScope(ctx, db().holdings)
      .filter((h) => (!i.investorId || h.investorId === i.investorId) && (!accountId || h.accountId === accountId) && (!i.opportunityId || h.opportunityId === i.opportunityId))
      .slice(0, i.limit ?? 500)
      .map((h) => ({ ...h, navHistory: undefined, opportunity: opportunityName(h.opportunityId), account: accountLabel(h.accountId), investor: investorName(h.investorId) }));
  },
});

def({
  name: "get_holding",
  title: "Get holding",
  category: "Portfolio",
  effect: "read",
  description: "One holding with its opportunity, account, metrics, NAV history, full transaction history and related documents (notices, reports, statements).",
  input: z.object({ holdingId: zHoldingId }),
  handler: (ctx, i) => {
    const h = assertHoldingAccess(ctx, i.holdingId);
    const s = db();
    const opp = s.opportunities.find((o) => o.id === h.opportunityId);
    return {
      ...h,
      opportunity: opp ? { id: opp.id, name: opp.name, structure: opp.structure, assetClass: opp.assetClass, manager: opp.manager } : null,
      account: accountLabel(h.accountId),
      transactions: s.transactions.filter((t) => t.holdingId === h.id).sort((a, b) => a.date.localeCompare(b.date)),
      documents: s.documents.filter((d) => d.holdingId === h.id && canSeeDocument(ctx, d)).map(docRow),
    };
  },
});

def({
  name: "list_transactions",
  title: "List transactions",
  category: "Portfolio",
  effect: "read",
  description: "Transactions (capital calls, distributions, subscriptions, redemptions, fees, equalization) with date, due date, amount, currency and status. Filter by investor, account, holding, opportunity, type, status, date range, or upcoming capital calls within N days.",
  input: z.object({
    investorId: zInvestorId.optional(),
    accountId: zAccountId.optional(),
    holdingId: zHoldingId.optional(),
    opportunityId: zOpportunityId.optional(),
    type: z.enum(["capital_call", "distribution", "subscription", "redemption", "fee", "equalization"]).optional(),
    status: z.enum(["scheduled", "due", "paid", "overdue", "settled"]).optional(),
    from: z.string().optional().describe("YYYY-MM-DD (inclusive)"),
    to: z.string().optional().describe("YYYY-MM-DD (inclusive)"),
    upcomingDays: z.number().int().optional().describe("Only capital calls due (or scheduled/overdue) within this many days"),
    limit: zLimit,
  }),
  handler: (ctx, i) => {
    const accountId = i.accountId ? assertAccountAccess(ctx, i.accountId).id : undefined;
    const base = i.upcomingDays !== undefined ? upcomingCalls(i.upcomingDays) : db().transactions;
    return filterByScope(ctx, base)
      .filter(
        (t) =>
          (!i.investorId || t.investorId === i.investorId) &&
          (!accountId || t.accountId === accountId) &&
          (!i.holdingId || t.holdingId === i.holdingId) &&
          (!i.opportunityId || t.opportunityId === i.opportunityId) &&
          (!i.type || t.type === i.type) &&
          (!i.status || t.status === i.status) &&
          (!i.from || t.date >= i.from) &&
          (!i.to || t.date <= i.to),
      )
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, i.limit ?? 300)
      .map((t) => ({ ...t, opportunity: opportunityName(t.opportunityId), investor: investorName(t.investorId) }));
  },
});

def({
  name: "list_subscriptions",
  title: "List subscriptions",
  category: "Subscriptions",
  effect: "read",
  description: "Subscriptions (orders into opportunities) with account, opportunity, share class, amount, status (draft, awaiting_signature, signed, submitted_to_gp, accepted, rejected, cancelled, expired), who prepared it and dates. Filter by investor, account, opportunity or status.",
  input: z.object({
    investorId: zInvestorId.optional(),
    accountId: zAccountId.optional(),
    opportunityId: zOpportunityId.optional(),
    status: z.enum(["draft", "awaiting_signature", "signed", "submitted_to_gp", "accepted", "rejected", "cancelled", "expired"]).optional(),
    limit: zLimit,
  }),
  handler: (ctx, i) => {
    const accountId = i.accountId ? assertAccountAccess(ctx, i.accountId).id : undefined;
    return filterByScope(ctx, db().subscriptions)
      .filter((x) => (!i.investorId || x.investorId === i.investorId) && (!accountId || x.accountId === accountId) && (!i.opportunityId || x.opportunityId === i.opportunityId) && (!i.status || x.status === i.status))
      .slice(0, i.limit ?? 300)
      .map(({ activity: _a, steps: _s, ...x }) => ({ ...x, opportunity: opportunityName(x.opportunityId), account: accountLabel(x.accountId), investor: investorName(x.investorId) }));
  },
});

// =====================================================================
// Documents (core reads)
// =====================================================================

def({
  name: "list_documents",
  title: "List documents",
  category: "Documents",
  effect: "read",
  description: "Documents: capital call and distribution notices, quarterly and annual reports, account statements, tax documents, KYC documents, subscription documents and data rooms. Investors see only their own (and published data rooms). Filter by investor, account, holding, opportunity, category or text.",
  input: z.object({
    investorId: zInvestorId.optional(),
    accountId: zAccountId.optional(),
    holdingId: zHoldingId.optional(),
    opportunityId: zOpportunityId.optional(),
    category: z.string().optional().describe("kyc, subscription, capital_call_notice, distribution_notice, quarterly_report, annual_report, account_statement, tax, data_room, side_letter, proposal, brief, other"),
    q: z.string().optional(),
    limit: zLimit,
  }),
  handler: (ctx, i) => {
    const s = db();
    const accountId = i.accountId ? assertAccountAccess(ctx, i.accountId).id : undefined;
    const q = i.q?.toLowerCase();
    return s.documents
      .filter((d) => canSeeDocument(ctx, d))
      .filter(
        (d) =>
          (!i.investorId || d.investorId === i.investorId || (d.accountId && s.accounts.find((a) => a.id === d.accountId)?.investorId === i.investorId)) &&
          (!accountId || d.accountId === accountId) &&
          (!i.holdingId || d.holdingId === i.holdingId) &&
          (!i.opportunityId || d.opportunityId === i.opportunityId) &&
          (!i.category || d.category === i.category) &&
          (!q || d.title.toLowerCase().includes(q)),
      )
      .sort((a, b) => (b.date ?? b.uploadedAt).localeCompare(a.date ?? a.uploadedAt))
      .slice(0, i.limit ?? 300)
      .map(docRow);
  },
});

def({
  name: "read_document",
  title: "Read document",
  category: "Documents",
  effect: "read",
  description: "The text of a document (PDF text layer or text file), its metadata and AI summary if any. Use it to explain notices, reports and statements. Long texts are truncated at maxChars.",
  input: z.object({ documentId: z.string().describe("Document id (doc_…)"), maxChars: z.number().int().min(500).max(60000).optional() }),
  handler: (ctx, i) => {
    const d = assertDocumentAccess(ctx, i.documentId);
    const f = db().files.find((x) => x.id === d.fileId);
    const text = f?.text ?? "";
    const max = i.maxChars ?? 20000;
    return { ...docRow(d), aiSummary: d.aiSummary, pages: f?.pages, text: text.length > max ? `${text.slice(0, max)}\n… (truncated)` : text, textSource: f?.textSource };
  },
});

def({
  name: "mark_document_read",
  title: "Mark document as read",
  category: "Documents",
  effect: "draft",
  audience: "user",
  description: "Record that the signed-in person opened a document (read receipts).",
  input: z.object({ documentId: z.string() }),
  handler: (ctx, i) => {
    const d = assertDocumentAccess(ctx, i.documentId);
    if (!d.readBy.includes(ctx.actor.id)) d.readBy.push(ctx.actor.id);
    return { ok: true };
  },
});

// =====================================================================
// Approvals, notifications, audit
// =====================================================================

def({
  name: "list_approvals",
  title: "List approvals / confirmations",
  category: "Approvals & audit",
  effect: "read",
  description:
    "Approval requests (maker-checker) and investor confirmations raised by agents, copilots, API clients and — where four-eyes is on — people. Advisors see all; investors see the confirmations waiting for them. Status pending, approved, rejected or failed.",
  input: z.object({ status: z.enum(["pending", "approved", "rejected", "failed"]).optional(), investorId: zInvestorId.optional(), limit: zLimit }),
  handler: (ctx, i) =>
    db()
      .approvals.filter((a) => approvalVisible(ctx.scope, a) && (!i.status || a.status === i.status) && (!i.investorId || a.investorId === i.investorId))
      .slice(-(i.limit ?? 200))
      .reverse(),
});

def({
  name: "decide_approval",
  title: "Approve / confirm or reject request",
  category: "Approvals & audit",
  effect: "commit",
  audience: "user",
  description: "Approve (executes the requested action) or reject an approval request. Investors confirm or decline the requests prepared for them. You cannot approve your own request.",
  input: z.object({ approvalId: z.string(), decision: z.enum(["approve", "reject"]), comment: z.string().optional() }),
  handler: (ctx, i) => decideApproval(ctx, i.approvalId, i.decision, i.comment),
});

def({
  name: "list_notifications",
  title: "List notifications",
  category: "Notifications",
  effect: "read",
  description: "Notifications for the caller's bell: advisors get the advisor team's notifications (submissions, approvals, messages, agent results); investors get their own (capital calls, documents, onboarding updates, confirmations, messages).",
  input: z.object({ unreadOnly: z.boolean().optional(), limit: zLimit }),
  handler: (ctx, i) => {
    const me = ctx.actor.type === "user" ? ctx.actor.id : (ctx.actor.onBehalfOf ?? "");
    const investorId = scopeInvestorId(ctx);
    return db()
      .notifications.filter((n) => (isAdmin(ctx) ? n.audience === "admin" : n.audience === "investor" && n.investorId === investorId) && (!i.unreadOnly || !n.readBy.includes(me)))
      .slice(-(i.limit ?? 200))
      .reverse()
      .map((n) => ({ ...n, read: n.readBy.includes(me) }));
  },
});

def({
  name: "mark_notifications",
  title: "Mark notifications read or unread",
  category: "Notifications",
  effect: "draft",
  audience: "user",
  description: "Mark the signed-in person's notifications as read or unread (all, or the given ids).",
  input: z.object({ ids: z.array(z.string()).optional(), read: z.boolean().default(true) }),
  handler: (ctx, i) => {
    const investorId = scopeInvestorId(ctx);
    let n = 0;
    for (const x of db().notifications) {
      if (isAdmin(ctx) ? x.audience !== "admin" : x.audience !== "investor" || x.investorId !== investorId) continue;
      if (i.ids && !i.ids.includes(x.id)) continue;
      const has = x.readBy.includes(ctx.actor.id);
      if (i.read && !has) {
        x.readBy.push(ctx.actor.id);
        n++;
      } else if (!i.read && has) {
        x.readBy = x.readBy.filter((u) => u !== ctx.actor.id);
        n++;
      }
    }
    return { updated: n };
  },
});

def({
  name: "get_activity_feed",
  title: "Investor activity feed",
  category: "Investors",
  effect: "read",
  description: "An investor's activity feed: what happened on their profile, accounts, subscriptions and documents, including what advisors did on their behalf.",
  input: z.object({ investorId: zInvestorId.optional(), limit: zLimit }),
  handler: (ctx, i) => {
    const inv = assertInvestorAccess(ctx, resolveInvestorId(ctx, i.investorId)!);
    return inv.activity.slice(-(i.limit ?? 50)).reverse();
  },
});

def({
  name: "get_audit_trail",
  title: "Audit log",
  category: "Approvals & audit",
  effect: "read",
  audience: "admin",
  description: "Who did what and when (people, AI agents, API clients, sign-ins), with approver, on-behalf-of investor and old/new values. Filter by investor, entity id, entity type, actor type, action prefix (e.g. onboarding., subscription.) or date range.",
  input: z.object({
    investorId: z.string().optional(),
    entityId: z.string().optional(),
    entity: z.string().optional(),
    actorType: z.enum(["user", "agent", "api", "system"]).optional(),
    action: z.string().optional(),
    onBehalfOnly: z.boolean().optional().describe("Only actions taken by advisors on behalf of an investor"),
    from: z.string().optional().describe("Earliest date, YYYY-MM-DD (inclusive)"),
    to: z.string().optional().describe("Latest date, YYYY-MM-DD (inclusive)"),
    limit: zLimit,
  }),
  handler: (_ctx, i) =>
    db()
      .audit.filter(
        (e) =>
          (!i.investorId || e.investorId === i.investorId) &&
          (!i.entityId || e.entityId === i.entityId) &&
          (!i.entity || e.entity === i.entity) &&
          (!i.actorType || e.actor.type === i.actorType) &&
          (!i.action || e.action.startsWith(i.action)) &&
          (!i.onBehalfOnly || Boolean(e.onBehalfOfInvestor)) &&
          (!i.from || e.at.slice(0, 10) >= i.from) &&
          (!i.to || e.at.slice(0, 10) <= i.to),
      )
      .slice(-(i.limit ?? 100))
      .reverse(),
});

def({
  name: "verify_audit_integrity",
  title: "Verify audit log integrity",
  category: "Approvals & audit",
  effect: "read",
  audience: "admin",
  description: "Check the SHA-256 hash chain over the audit log: reports any event that was changed, removed or re-ordered.",
  input: z.object({}),
  handler: () => verifyAudit(db().audit),
});

// =====================================================================
// Agents
// =====================================================================

def({
  name: "list_agents",
  title: "List AI agents",
  category: "Agents",
  effect: "read",
  audience: "admin",
  description: "The AI agents available in the portal, what they do, their trigger and starter tasks.",
  input: z.object({}),
  handler: () => db().agents.map((a) => ({ id: a.id, name: a.name, description: a.description, enabled: a.enabled, trigger: a.trigger, starterTasks: a.starterTasks })),
});

def({
  name: "start_agent_run",
  title: "Start agent run",
  category: "Agents",
  effect: "draft",
  audience: "admin",
  description: "Delegate a task to a specialist agent (see list_agents). Optionally link it to an investor. Returns a runId immediately; check with get_agent_run.",
  input: z.object({ agentId: z.string(), task: z.string(), investorId: z.string().optional() }),
  handler: async (ctx, { agentId, task, investorId }) => {
    requireAdmin(ctx);
    const { startAgentRun } = await import("../../runner");
    const agent = db().agents.find((a) => a.id === agentId);
    if (!agent) throw new PortalError(`No agent ${agentId}`);
    if (!agent.enabled) throw new PortalError(`Agent ${agent.name} is disabled`);
    if (investorId) assertInvestorAccess(ctx, investorId);
    const owner = ctx.actor.type === "user" ? ctx.actor.id : (ctx.actor.onBehalfOf ?? "system");
    const { run } = startAgentRun(agent, task, ctx.actor.type === "user" ? "user" : ctx.actor.type === "api" ? "api" : "agent", owner, undefined, { investorId });
    return { runId: run.id, status: run.status, url: `/admin/runs/${run.id}` };
  },
});

def({
  name: "get_agent_run",
  title: "Get agent run",
  category: "Agents",
  effect: "read",
  audience: "admin",
  description: "Status and result of an agent run.",
  input: z.object({ runId: z.string() }),
  handler: async (_ctx, { runId }) => {
    const { getRun } = await import("../../runner");
    const run = await getRun(runId);
    if (!run) throw new PortalError(`No run ${runId}`);
    return { runId: run.id, agent: run.agentName, status: run.status, steps: run.steps, result: run.result?.slice(0, 6000), error: run.error };
  },
});

// =====================================================================
// Impersonation audit (the cookie itself is set by /api/view-as)
// =====================================================================

def({
  name: "record_impersonation",
  title: "Record entering / leaving the investor portal",
  category: "Investors",
  effect: "draft",
  audience: "user",
  description: "Audit an advisor entering or leaving an investor's portal view (called by /api/view-as).",
  input: z.object({ investorId: z.string(), action: z.enum(["enter", "leave"]) }),
  handler: (ctx, i) => {
    requireAdmin(ctx);
    const inv = assertInvestorAccess(ctx, i.investorId);
    audit(ctx, i.action === "enter" ? "impersonation.enter" : "impersonation.leave", "investor", inv.id, inv.id, i.action === "enter" ? `Entered the investor portal as ${inv.name}` : `Left the investor portal of ${inv.name}`, undefined, { feed: false });
    return { ok: true, investor: inv.name, by: getUserRecord(ctx.actor.id)?.name ?? ctx.actor.id };
  },
});
