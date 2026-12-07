import "server-only";
import { z } from "zod";
import { displayName } from "../../users";
import {
  assertDocumentAccess,
  assertInvestorAccess,
  assertThreadAccess,
  canSeeDocument,
  filterByScope,
  isAdmin,
  resolveInvestorId,
  scopeInvestorId,
} from "../access";
import { audit } from "../audit";
import { accountLabel, continueLinkFor, investorName, opportunityName, portfolioTotals, upcomingCalls } from "../common";
import { db, newId, nowIso, settings } from "../db";
import { PDF, storeBytesSync } from "../documents/files";
import { renderPdf, type Block } from "../documents/pdf-render";
import { def, zAccountId, zInvestorId, zLimit, zOpportunityId } from "../registry";
import type { Holding, InvestmentAccount, Investor, InvestorNote, Opportunity, PortalDocument, RiskProfile } from "../types";
import { PortalError, addDays, daysBetween, fmtMoney, round2, today, type Ctx } from "../util";

/**
 * AREA D — AI tools: the tools the agents, copilots and inline AI widgets need that other areas don't provide.
 *
 * - Notes, reviews and AI summaries (save_investor_note, list_investor_notes, save_investor_review,
 *   save_investor_ai_summary, save_document_summary, get_ai_summary)
 * - Analysis helpers that give an agent "everything in one call" (get_investor_360, find_stalled_onboardings,
 *   get_liquidity_overview, match_opportunities, explain_suitability)
 * - Screening (screen_names: simulated sanctions / PEP list)
 * - Inbox (save_thread_triage, draft_message_reply)
 * - External MCP for investors, modelled on vault-repo royc-mcp (search_investment_accounts, list_investments,
 *   list_investment_documents, get_document_link)
 *
 * Every handler goes through the access helpers: investors (and investor-scoped agent runs, the Investor Copilot, an
 * investor's API key) only ever see their own records.
 */

// =====================================================================
// Helpers
// =====================================================================

/** Indicative FX to EUR for allocation percentages only (never for reporting amounts). */
const FX_EUR: Record<string, number> = { EUR: 1, USD: 0.92, GBP: 1.17, CHF: 1.05, SEK: 0.087, DKK: 0.134, NOK: 0.085 };
const toEur = (n: number, ccy: string) => round2(n * (FX_EUR[ccy] ?? 1));
const pct = (x: number) => Math.round(x * 1000) / 10;

const runIdOf = (ctx: Ctx) => ctx.actor.runId;
const actsFor = (ctx: Ctx) => (ctx.actor.type === "user" ? ctx.actor.id : (ctx.actor.onBehalfOf ?? ctx.actor.id));

const OPEN_ACCOUNT_STATUSES = ["draft", "onboarding", "changes_requested"];

/** Missing steps of an onboarding: sequence minus completed (in order). */
function missingSteps(a: InvestmentAccount) {
  return a.onboarding.sequence.filter((s) => !a.onboarding.completedStepIds.includes(s));
}

function onboardingGap(a: InvestmentAccount) {
  const missing = missingSteps(a);
  const openCrs = a.onboarding.changeRequests.filter((c) => !c.resolvedAt);
  const lastUpdate = a.onboarding.updatedAt ?? a.onboarding.startedAt ?? a.createdAt;
  return {
    accountId: a.id,
    number: a.number,
    name: a.name,
    accountType: a.accountType,
    workflowKey: a.workflowKey,
    status: a.status,
    progress: a.onboarding.sequence.length ? Math.round((a.onboarding.completedStepIds.length / a.onboarding.sequence.length) * 100) : 0,
    missingSteps: missing,
    nextStep: missing[0],
    continueLink: continueLinkFor(a),
    daysSinceUpdate: lastUpdate ? daysBetween(lastUpdate.slice(0, 10), today()) : null,
    openChangeRequests: openCrs.map((c) => ({ at: c.at, by: c.by, message: c.message, fields: c.fields, daysOpen: daysBetween(c.at.slice(0, 10), today()) })),
    prefillStatus: a.onboarding.prefill?.status,
    kycExpiresAt: a.kycExpiresAt,
  };
}

const RISK_MAX_SRI: Record<RiskProfile, number> = { conservative: 3, balanced: 4, growth: 5, aggressive: 7 };

function professionalStatusOf(investorId: string): { status?: string; category?: string } {
  const accs = db().accounts.filter((a) => a.investorId === investorId);
  const best = accs.find((a) => a.status === "approved" && a.kycSummary.professionalStatus) ?? accs.find((a) => a.kycSummary.professionalStatus);
  return { status: best?.kycSummary.professionalStatus, category: best?.kycSummary.investorCategory };
}

const isProfessional = (s?: string) => s === "per_se_professional" || s === "elective_professional";
const isSemiOrBetter = (s?: string) => isProfessional(s) || s === "semi_professional" || s === "well_informed";

function navByAssetClass(holdings: Holding[]) {
  const s = db();
  const out = new Map<string, number>();
  for (const h of holdings) {
    const o = s.opportunities.find((x) => x.id === h.opportunityId);
    const k = o?.assetClass ?? "Other";
    out.set(k, (out.get(k) ?? 0) + toEur(h.nav + h.unfunded, h.currency));
  }
  return out;
}

/** Last outbox reminder sent to an investor (onboarding / capital call / generic). */
function lastReminder(investorId: string) {
  const r = db()
    .outbox.filter((m) => m.investorId === investorId && /reminder/.test(m.kind))
    .sort((a, b) => b.at.localeCompare(a.at))[0];
  return r ? { at: r.at, kind: r.kind, subject: r.subject, daysAgo: daysBetween(r.at.slice(0, 10), today()) } : null;
}

/** Reminders to an investor already queued for approval (not sent yet): agents must not queue another one. */
function pendingReminders(investorId: string) {
  return db()
    .approvals.filter((a) => a.status === "pending" && a.toolName === "send_investor_reminder" && (a.input as { investorId?: string }).investorId === investorId)
    .map((a) => {
      const inp = a.input as { kind?: string; subject?: string; accountId?: string; transactionId?: string };
      return { approvalId: a.id, kind: inp.kind, subject: inp.subject, accountId: inp.accountId, transactionId: inp.transactionId, requestedAt: a.requestedAt, requestedBy: a.requestedBy.name };
    });
}

/** Simple Markdown → PDF blocks (headings, bullets, tables, paragraphs) for briefs saved as documents. */
function markdownBlocks(md: string): Block[] {
  const blocks: Block[] = [];
  const lines = md.replace(/\r/g, "").split("\n");
  const W = 483;
  const strip = (s: string) => s.replace(/\*\*|__|`/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*\|/.test(line)) {
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        const cells = lines[i].trim().replace(/^\||\|$/g, "").split("|").map((c) => strip(c.trim()));
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
        i++;
      }
      i--;
      if (rows.length) {
        const n = Math.max(...rows.map((r) => r.length));
        const width = Math.floor(W / n);
        const maxChars = Math.max(6, Math.floor(width / 4.6));
        const cut = (s: string) => (s.length > maxChars ? `${s.slice(0, maxChars - 1)}…` : s);
        blocks.push({ kind: "table", columns: rows[0].map((h) => ({ header: cut(h), width })), rows: rows.slice(1).map((r) => Array.from({ length: n }, (_, k) => cut(r[k] ?? ""))), size: 8.5 });
        blocks.push({ kind: "space", h: 6 });
      }
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      blocks.push({ kind: "space", h: 4 });
      blocks.push(h[1].length <= 1 ? { kind: "title", text: strip(h[2]), size: 16 } : { kind: "text", text: strip(h[2]), bold: true, size: h[1].length === 2 ? 12 : 10.5 });
      continue;
    }
    const b = /^\s*(?:[-*]|\d+\.)\s+(.*)$/.exec(line);
    if (b) {
      blocks.push({ kind: "text", text: `•  ${strip(b[1])}` });
      continue;
    }
    if (!line.trim()) {
      blocks.push({ kind: "space", h: 4 });
      continue;
    }
    blocks.push({ kind: "text", text: strip(line) });
  }
  return blocks;
}

async function saveBriefPdf(ctx: Ctx, inv: Investor, title: string, content: string): Promise<PortalDocument> {
  const blocks: Block[] = [
    { kind: "title", text: title },
    { kind: "text", text: `${inv.name} (${inv.clientNumber}) · prepared ${today()} by ${ctx.actor.name}${ctx.actor.type === "agent" ? " (AI) for " + displayName(ctx.actor.onBehalfOf) : ""} · internal — not for distribution`, color: "muted" },
    { kind: "rule" },
    ...markdownBlocks(content),
  ];
  const bytes = await renderPdf(blocks, { title, author: "Nordhavn Private Bank", footer: "Nordhavn Private Bank · Internal advisor brief · Not investment advice" });
  const by = actsFor(ctx);
  const file = storeBytesSync({ id: newId("fil"), name: `${title.replace(/[\\/:*?"<>|]/g, "-")}.pdf`, mediaType: PDF, text: content, textSource: "pdf_text", uploadedAt: nowIso(), uploadedBy: by, purpose: "brief", bytes });
  const doc: PortalDocument = {
    id: newId("doc"),
    title,
    category: "brief",
    investorId: inv.id,
    fileId: file.id,
    uploadedBy: by,
    uploadedAt: nowIso(),
    date: today(),
    readBy: [],
    visibleToInvestor: false,
  };
  db().documents.push(doc);
  return doc;
}

// =====================================================================
// Notes, reviews, summaries
// =====================================================================

const zNoteKind = z.enum(["note", "review", "meeting_prep", "ai_summary", "call_log", "other"]);

def({
  name: "save_investor_note",
  title: "Save a note on an investor",
  category: "AI",
  effect: "draft",
  audience: "admin",
  description:
    "Save an internal advisor note on an investor profile (Markdown): call logs, analysis results, liquidity flags, follow-ups. Advisor-only — investors never see notes unless sharedWithInvestor is set. Returns the note with its id and a link.",
  input: z.object({
    investorId: zInvestorId,
    title: z.string().min(2).max(160),
    content: z.string().min(1).describe("Markdown"),
    kind: zNoteKind.optional().describe("Default note"),
    accountId: zAccountId.optional(),
    pinned: z.boolean().optional(),
  }),
  handler: (ctx, i) => {
    const inv = assertInvestorAccess(ctx, i.investorId);
    const accountId = i.accountId ? db().accounts.find((a) => (a.id === i.accountId || a.number === i.accountId) && a.investorId === inv.id)?.id : undefined;
    const note: InvestorNote = { id: newId("note"), investorId: inv.id, accountId, kind: i.kind ?? "note", title: i.title, content: i.content, createdBy: ctx.actor, createdAt: nowIso(), runId: runIdOf(ctx), pinned: i.pinned || undefined };
    db().notes.push(note);
    audit(ctx, "note.create", "note", note.id, inv.id, `Saved note "${note.title}" on ${inv.name}`, undefined, { feed: false, href: `/admin/investors/${inv.id}?tab=notes` });
    return { ...note, link: `/admin/investors/${inv.id}?tab=notes` };
  },
});

def({
  name: "list_investor_notes",
  title: "List investor notes",
  category: "AI",
  effect: "read",
  audience: "admin",
  description: "Advisor notes, client reviews, meeting prep briefs and AI notes saved on an investor (newest first). Use it to see what was discussed or reviewed before.",
  input: z.object({ investorId: zInvestorId, kind: zNoteKind.optional(), limit: zLimit }),
  handler: (ctx, i) => {
    const inv = assertInvestorAccess(ctx, i.investorId);
    return db()
      .notes.filter((n) => n.investorId === inv.id && (!i.kind || n.kind === i.kind))
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.createdAt.localeCompare(a.createdAt))
      .slice(0, i.limit ?? 30);
  },
});

def({
  name: "save_investor_review",
  title: "Save a client review brief",
  category: "AI",
  effect: "draft",
  audience: "admin",
  description:
    "Save a client review / meeting prep brief (Markdown) on an investor: stored as a pinned review note AND as an internal PDF document (category brief, never visible to the investor). Use after you have gathered the facts with get_investor_360. Returns note id, document id and links.",
  input: z.object({
    investorId: zInvestorId,
    title: z.string().max(160).optional().describe("Default: 'Client review — <name> — <date>'"),
    content: z.string().min(50).describe("The full brief in Markdown"),
    kind: z.enum(["review", "meeting_prep"]).optional(),
  }),
  handler: async (ctx, i) => {
    const inv = assertInvestorAccess(ctx, i.investorId);
    const title = i.title ?? `Client review — ${inv.name} — ${today()}`;
    // Only the newest review is pinned.
    for (const n of db().notes) if (n.investorId === inv.id && n.kind === (i.kind ?? "review") && n.pinned) n.pinned = false;
    const doc = await saveBriefPdf(ctx, inv, title, i.content);
    const note: InvestorNote = { id: newId("note"), investorId: inv.id, kind: i.kind ?? "review", title, content: i.content, createdBy: ctx.actor, createdAt: nowIso(), runId: runIdOf(ctx), pinned: true };
    db().notes.push(note);
    audit(ctx, "review.create", "note", note.id, inv.id, `Saved ${note.kind === "meeting_prep" ? "meeting prep brief" : "client review"} "${title}"`, undefined, { feed: false, href: `/admin/investors/${inv.id}?tab=notes` });
    return { noteId: note.id, documentId: doc.id, title, link: `/admin/investors/${inv.id}?tab=notes`, documentLink: `/open/${doc.id}` };
  },
});

def({
  name: "save_investor_ai_summary",
  title: "Save the AI summary card of an investor",
  category: "AI",
  effect: "draft",
  audience: "admin",
  description:
    "Set the AI summary card on the admin investor page (\"what changed, what needs attention\"): 3–6 short Markdown bullets, newest facts first, each actionable item with its link. Replaces the previous summary.",
  input: z.object({ investorId: zInvestorId, text: z.string().min(10).max(4000) }),
  handler: (ctx, i) => {
    const inv = assertInvestorAccess(ctx, i.investorId);
    inv.aiSummary = { at: nowIso(), text: i.text, runId: runIdOf(ctx) };
    audit(ctx, "investor.ai_summary", "investor", inv.id, inv.id, `Updated the AI summary of ${inv.name}`, undefined, { feed: false });
    return inv.aiSummary;
  },
});

def({
  name: "save_document_summary",
  title: "Save a plain-language document summary",
  category: "AI",
  effect: "draft",
  description:
    "Save the plain-language AI summary shown on a document (capital call / distribution notice, report, statement, tax document): 3–6 short sentences or bullets with the key amounts, dates and what the investor needs to do. Visible to everyone who can see the document. Replaces the previous summary.",
  input: z.object({ documentId: z.string().describe("Document id (doc_…)"), summary: z.string().min(10).max(3000) }),
  handler: (ctx, i) => {
    const d = assertDocumentAccess(ctx, i.documentId);
    const owner = d.investorId ?? db().accounts.find((a) => a.id === d.accountId)?.investorId ?? db().holdings.find((h) => h.id === d.holdingId)?.investorId;
    // Shared documents (data room, fund documents without an owner) are seen by every investor: only advisors and
    // system automations may write their summary. An investor may only summarise their own documents.
    if (!isAdmin(ctx) && (!owner || owner !== scopeInvestorId(ctx)))
      throw new PortalError("Only your advisor can write the summary of a shared fund document. Ask in the chat instead — your answer is not saved on the document.");
    const by = ctx.actor.type === "user" ? ctx.actor.id : (ctx.actor.onBehalfOf ?? "system");
    d.aiSummary = { at: nowIso(), text: i.summary, runId: runIdOf(ctx), by, byName: by === "system" ? undefined : displayName(by) };
    audit(ctx, "document.ai_summary", "document", d.id, owner, `AI summary written for "${d.title}"`, undefined, { feed: false });
    return { documentId: d.id, title: d.title, aiSummary: d.aiSummary };
  },
});

// =====================================================================
// AI summary cache (read by the AiSummaryCard widget)
// =====================================================================

def({
  name: "get_ai_summary",
  title: "Get a cached AI summary",
  category: "AI",
  effect: "read",
  description:
    "The cached AI summary for an AI summary card: kind investor (advisor card on the investor page), document (plain-language summary), dashboard (advisor daily briefing) or portfolio (the investor's home insight). Returns null when none has been written yet.",
  input: z.object({ kind: z.enum(["investor", "document", "dashboard", "portfolio"]), id: z.string().optional().describe("investorId or documentId (not needed for dashboard; investors may omit it for portfolio)") }),
  handler: async (ctx, i) => {
    if (i.kind === "document") {
      if (!i.id) throw new PortalError("id (documentId) is required");
      const d = assertDocumentAccess(ctx, i.id);
      return d.aiSummary ? { ...d.aiSummary, by: undefined, title: d.title, runId: isAdmin(ctx) ? d.aiSummary.runId : undefined } : null;
    }
    if (i.kind === "investor") {
      if (!isAdmin(ctx)) throw new PortalError("This summary is only available to advisors");
      const inv = assertInvestorAccess(ctx, i.id ?? "");
      return inv.aiSummary ?? null;
    }
    const { listRuns, getRun } = await import("../../runner");
    if (i.kind === "dashboard") {
      if (!isAdmin(ctx)) throw new PortalError("This summary is only available to advisors");
      const last = (await listRuns({ agentId: "advisor-briefing", status: "completed", limit: 1 }))[0];
      return last?.result ? { at: last.finishedAt ?? last.startedAt, text: last.result, runId: last.id } : null;
    }
    // portfolio: the latest Portfolio Insight run for this investor that ran in the investor's own scope.
    const investorId = resolveInvestorId(ctx, i.id)!;
    assertInvestorAccess(ctx, investorId);
    const runs = await listRuns({ agentId: "portfolio-insight", status: "completed", investorId, limit: 5 });
    for (const r of runs) {
      const full = await getRun(r.id);
      if (full?.result) return { at: full.finishedAt ?? full.startedAt, text: full.result, runId: isAdmin(ctx) ? full.id : undefined };
    }
    return null;
  },
});

// =====================================================================
// Investor 360
// =====================================================================

def({
  name: "get_investor_360",
  title: "Investor 360 (everything in one call)",
  category: "AI",
  effect: "read",
  description:
    "Everything about one investor in one call, for reviews, briefings and copilot answers: profile (risk profile, objectives, liquidity needs, investable assets), accounts with onboarding gaps and open change requests, holdings with metrics, allocation by asset class / structure / currency (indicative EUR %), portfolio totals per currency, cash flows of the last 12 months and capital calls due in the next 90 days, open subscriptions, proposals, message threads waiting, pending confirmations and recent activity. Advisors also get notes, AI summary, risk ratings and pre-check status. Investors get their own data only.",
  input: z.object({ investorId: zInvestorId.optional() }),
  handler: (ctx, i) => {
    const id = resolveInvestorId(ctx, i.investorId)!;
    const inv = assertInvestorAccess(ctx, id);
    const s = db();
    const admin = isAdmin(ctx);
    const accounts = s.accounts.filter((a) => a.investorId === id);
    const holdings = s.holdings.filter((h) => h.investorId === id && h.status === "active");
    const t = today();
    const yearAgo = addDays(t, -365);
    const in90 = addDays(t, 90);
    const txns = s.transactions.filter((x) => x.investorId === id);
    const flows12m = txns.filter((x) => x.date >= yearAgo && x.date <= t && (x.status === "paid" || x.status === "settled"));
    const sumBy = (type: string[], ccy: string) => round2(flows12m.filter((x) => type.includes(x.type) && x.currency === ccy).reduce((a, x) => a + x.amount, 0));
    const ccys = [...new Set(flows12m.map((x) => x.currency))];
    const totalEur = holdings.reduce((a, h) => a + toEur(h.nav, h.currency), 0) || 1;
    const alloc = (key: (h: Holding, o?: Opportunity) => string) => {
      const m = new Map<string, number>();
      for (const h of holdings) {
        const o = s.opportunities.find((x) => x.id === h.opportunityId);
        m.set(key(h, o), (m.get(key(h, o)) ?? 0) + toEur(h.nav, h.currency));
      }
      return [...m.entries()].map(([k, v]) => ({ bucket: k, navEurApprox: round2(v), pct: pct(v / totalEur) })).sort((a, b) => b.navEurApprox - a.navEurApprox);
    };
    const threads = s.threads.filter((x) => x.investorId === id);
    const { activity, aiSummary, notes, ...profile } = inv;
    return {
      profile: { ...profile, advisorName: displayName(inv.advisor), members: inv.members.map((m) => ({ name: m.name, role: m.role, status: m.status })) },
      accounts: accounts.map((a) => ({
        ...onboardingGap(a),
        currency: a.currency,
        investorCategory: a.kycSummary.investorCategory,
        professionalStatus: a.kycSummary.professionalStatus,
        bankAccounts: a.bankAccounts.length,
        ...(admin ? { riskRating: a.riskRating, precheck: a.onboarding.precheck ? { at: a.onboarding.precheck.at, summary: a.onboarding.precheck.summary, attention: a.onboarding.precheck.findings.filter((f) => f.level === "attention").length } : undefined } : {}),
      })),
      portfolioTotals: portfolioTotals(holdings),
      holdings: holdings.map((h) => {
        const o = s.opportunities.find((x) => x.id === h.opportunityId);
        return {
          id: h.id,
          opportunityId: h.opportunityId,
          fund: o?.name ?? h.opportunityId,
          assetClass: o?.assetClass,
          structure: o?.structure,
          account: accountLabel(h.accountId),
          currency: h.currency,
          commitment: h.commitment,
          called: h.called,
          distributed: h.distributed,
          nav: h.nav,
          unfunded: h.unfunded,
          valuationDate: h.valuationDate,
          inceptionDate: h.inceptionDate,
          metrics: h.metrics,
          link: admin ? `/admin/holdings?holding=${h.id}` : `/portfolio/${h.id}`,
        };
      }),
      allocation: {
        note: "Percentages use indicative FX to EUR (USD 0.92, GBP 1.17, CHF 1.05, SEK 0.087, DKK 0.134, NOK 0.085) — for weights only; report amounts in their own currency.",
        byAssetClass: alloc((_h, o) => o?.assetClass ?? "Other"),
        byStructure: alloc((_h, o) => (o?.structure === "evergreen" ? "Evergreen" : "Closed-end")),
        byCurrency: alloc((h) => h.currency),
      },
      cashFlowsLast12Months: ccys.map((c) => ({ currency: c, paidIn: sumBy(["capital_call", "subscription", "fee", "equalization"], c), distributed: sumBy(["distribution", "redemption"], c) })),
      upcomingCapitalCalls90Days: txns
        .filter((x) => x.type === "capital_call" && ["due", "scheduled", "overdue"].includes(x.status) && (x.dueDate ?? x.date) <= in90)
        .sort((a, b) => (a.dueDate ?? a.date).localeCompare(b.dueDate ?? b.date))
        .map((x) => ({ id: x.id, fund: opportunityName(x.opportunityId), amount: x.amount, currency: x.currency, dueDate: x.dueDate ?? x.date, status: x.status, noticeDocId: x.noticeDocId, daysUntilDue: daysBetween(t, x.dueDate ?? x.date) })),
      subscriptions: s.subscriptions
        .filter((x) => x.investorId === id && !["cancelled", "expired", "rejected"].includes(x.status))
        .map((x) => ({ id: x.id, fund: opportunityName(x.opportunityId), account: accountLabel(x.accountId), amount: x.amount, currency: x.currency, status: x.status, createdBy: x.createdBy.name, updatedAt: x.updatedAt ?? x.createdAt })),
      proposals: s.proposals
        .filter((p) => p.investorId === id && (admin || p.status !== "draft"))
        .map((p) => ({ id: p.id, title: p.title, status: p.status, items: p.items.map((x) => ({ fund: opportunityName(x.opportunityId), amount: x.amount, currency: x.currency })), createdAt: p.createdAt, aiGenerated: p.aiGenerated })),
      messageThreads: threads.map((x) => {
        const visible = x.messages.filter((m) => admin || !m.draft);
        const last = visible.at(-1);
        return { id: x.id, subject: x.subject, status: x.status, updatedAt: x.updatedAt, lastMessage: last ? { from: last.fromName ?? last.from, at: last.at, preview: last.body.slice(0, 200) } : null, ...(admin ? { triage: x.triage, hasDraftReply: x.messages.some((m) => m.draft) } : {}) };
      }),
      pendingConfirmations: s.approvals.filter((a) => a.status === "pending" && a.investorId === id && (admin || a.investorConfirmable)).map((a) => ({ id: a.id, title: a.title, toolName: a.toolName, requestedBy: a.requestedBy.name, requestedAt: a.requestedAt })),
      recentDocuments: s.documents
        .filter((d) => (d.investorId === id || accounts.some((a) => a.id === d.accountId) || holdings.some((h) => h.id === d.holdingId)) && canSeeDocument(ctx, d) && d.category !== "data_room")
        .sort((a, b) => (b.date ?? b.uploadedAt).localeCompare(a.date ?? a.uploadedAt))
        .slice(0, 10)
        .map((d) => ({ id: d.id, title: d.title, category: d.category, date: d.date ?? d.uploadedAt.slice(0, 10), hasSummary: Boolean(d.aiSummary) })),
      recentActivity: activity.slice(-12).reverse().map((e) => ({ at: e.at, by: e.actor.name, text: e.text, onBehalf: Boolean(e.onBehalfOfInvestor) })),
      ...(admin
        ? {
            advisorOnly: {
              internalNotes: notes,
              aiSummary,
              notes: s.notes
                .filter((n) => n.investorId === id)
                .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
                .slice(0, 5)
                .map((n) => ({ id: n.id, kind: n.kind, title: n.title, createdAt: n.createdAt, pinned: n.pinned, preview: n.content.slice(0, 400) })),
              lastReminder: lastReminder(id),
              pendingReminders: pendingReminders(id),
            },
          }
        : {}),
    };
  },
});

// =====================================================================
// Onboarding chaser helper
// =====================================================================

def({
  name: "find_stalled_onboardings",
  title: "Find stalled onboardings",
  category: "AI",
  effect: "read",
  audience: "admin",
  description:
    "The onboarding chase list, grouped per investor: accounts in draft/onboarding not updated for at least stalledDays (default 14), unanswered change requests (any age), and KYC documents or account KYC expiring within expiringDays (default 60) or already expired. For each account: missing steps, the next step and the link to continue, days stalled, open change request messages; per investor the contact details, language, advisor and the last reminder sent (skip investors reminded in the last 7 days).",
  input: z.object({
    stalledDays: z.number().int().min(1).max(365).optional(),
    expiringDays: z.number().int().min(1).max(365).optional(),
    investorId: z.string().optional().describe("Only this investor"),
  }),
  handler: (ctx, i) => {
    const s = db();
    const stalledDays = i.stalledDays ?? 14;
    const until = addDays(today(), i.expiringDays ?? 60);
    const groups = new Map<string, { investor: Investor; items: Record<string, unknown>[] }>();
    const add = (inv: Investor, item: Record<string, unknown>) => {
      const g = groups.get(inv.id) ?? { investor: inv, items: [] };
      g.items.push(item);
      groups.set(inv.id, g);
    };
    for (const a of filterByScope(ctx, s.accounts)) {
      if (i.investorId && a.investorId !== i.investorId) continue;
      const inv = s.investors.find((x) => x.id === a.investorId);
      if (!inv) continue;
      const gap = onboardingGap(a);
      const reasons: string[] = [];
      if (a.status === "changes_requested" && gap.openChangeRequests.length) reasons.push("change_request_unanswered");
      if (["draft", "onboarding"].includes(a.status) && (gap.daysSinceUpdate ?? 0) >= stalledDays) reasons.push("stalled");
      const expiringDocs = s.documents
        .filter((d) => d.category === "kyc" && (d.accountId === a.id || a.documents.includes(d.id)) && d.expiresAt && d.expiresAt <= until)
        .map((d) => ({ documentId: d.id, title: d.title, kycType: d.kycType, expiresAt: d.expiresAt, expired: (d.expiresAt ?? "") < today() }));
      if (expiringDocs.length) reasons.push(expiringDocs.some((d) => d.expired) ? "kyc_document_expired" : "kyc_document_expiring");
      if (a.kycExpiresAt && a.kycExpiresAt <= until && a.status === "approved") reasons.push(a.kycExpiresAt < today() ? "kyc_review_overdue" : "kyc_review_due");
      if (!reasons.length) continue;
      add(inv, { ...gap, reasons, expiringDocuments: expiringDocs.length ? expiringDocs : undefined, subscriptionsWaiting: s.subscriptions.filter((x) => x.accountId === a.id && ["draft", "awaiting_signature"].includes(x.status)).map((x) => `${opportunityName(x.opportunityId)} ${fmtMoney(x.amount, x.currency)} (${x.status})`) });
    }
    const investors = [...groups.values()]
      .map(({ investor, items }) => ({
        investorId: investor.id,
        name: investor.name,
        email: investor.email,
        language: investor.language,
        country: investor.country,
        advisor: investor.advisor,
        advisorName: displayName(investor.advisor),
        lastReminder: lastReminder(investor.id),
        pendingReminders: pendingReminders(investor.id),
        accounts: items,
        maxDaysStalled: Math.max(0, ...items.filter((x) => OPEN_ACCOUNT_STATUSES.includes(String(x.status))).map((x) => Number(x.daysSinceUpdate ?? 0))),
      }))
      .sort((a, b) => b.maxDaysStalled - a.maxDaysStalled);
    return { asOf: today(), criteria: { stalledDays, expiringUntil: until }, investors: investors.length, accounts: investors.reduce((n, x) => n + x.accounts.length, 0), items: investors };
  },
});

// =====================================================================
// Liquidity
// =====================================================================

def({
  name: "get_liquidity_overview",
  title: "Capital call liquidity overview",
  category: "AI",
  effect: "read",
  description:
    "Capital calls due in the next N days (default 30) — or between explicit `from`/`to` dates (use these for 'next week', 'in January' …) — per investor, with overdue calls (included unless `from` is given), distributions received in the last 90 days, unfunded commitments, stated liquidity needs and investable assets, plus risk flags: overdue, large_call (calls ≥ 5% of investable assets), clustered (2+ calls within 7 days), high_liquidity_needs, onboarding_issue (account not approved). `totals` gives the exact number and sum of calls per currency (quote these; never add amounts up yourself) and `investorsAtRisk`. Investors only see themselves.",
  input: z.object({
    days: z.number().int().min(1).max(365).optional().describe("Window from today (default 30). Ignored when `to` is given."),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Only calls due on or after this date (YYYY-MM-DD); overdue calls are then left out"),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Only calls due on or before this date (YYYY-MM-DD)"),
    investorId: zInvestorId.optional(),
  }),
  handler: (ctx, i) => {
    const s = db();
    const t = today();
    const days = i.to ? Math.max(0, daysBetween(t, i.to)) : (i.days ?? 30);
    const since = addDays(t, -90);
    const calls = filterByScope(ctx, upcomingCalls(days))
      .filter((x) => !i.investorId || x.investorId === i.investorId)
      .filter((x) => !i.from || (x.dueDate ?? x.date) >= i.from);
    const byInv = new Map<string, typeof calls>();
    for (const c of calls) byInv.set(c.investorId, [...(byInv.get(c.investorId) ?? []), c]);
    const rows = [...byInv.entries()].map(([investorId, cs]) => {
      const inv = s.investors.find((x) => x.id === investorId)!;
      const dists = s.transactions.filter((x) => x.investorId === investorId && x.type === "distribution" && x.date >= since && x.date <= t && (x.status === "paid" || x.status === "settled"));
      const callsEur = cs.reduce((a, c) => a + toEur(c.amount, c.currency), 0);
      const distEur = dists.reduce((a, d) => a + toEur(d.amount, d.currency), 0);
      const dates = cs.map((c) => c.dueDate ?? c.date).sort();
      const clustered = dates.some((d, k) => k > 0 && daysBetween(dates[k - 1], d) <= 7);
      const flags: string[] = [];
      if (cs.some((c) => c.status === "overdue" || (c.dueDate ?? c.date) < t)) flags.push("overdue");
      if (inv.investableAssets > 0 && callsEur / inv.investableAssets >= 0.05) flags.push("large_call");
      if (clustered) flags.push("clustered");
      if (inv.liquidityNeeds === "high") flags.push("high_liquidity_needs");
      if (cs.some((c) => s.accounts.find((a) => a.id === c.accountId)?.status !== "approved")) flags.push("onboarding_issue");
      return {
        investorId,
        investor: inv.name,
        advisor: inv.advisor,
        liquidityNeeds: inv.liquidityNeeds,
        investableAssetsEur: inv.investableAssets,
        calls: cs
          .sort((a, b) => (a.dueDate ?? a.date).localeCompare(b.dueDate ?? b.date))
          .map((c) => ({ transactionId: c.id, holdingId: c.holdingId, fund: opportunityName(c.opportunityId), account: accountLabel(c.accountId), amount: c.amount, currency: c.currency, dueDate: c.dueDate ?? c.date, status: c.status, daysUntilDue: daysBetween(t, c.dueDate ?? c.date), noticeDocId: c.noticeDocId })),
        callsTotalEurApprox: round2(callsEur),
        callsPctOfInvestableAssets: inv.investableAssets ? pct(callsEur / inv.investableAssets) : null,
        distributionsLast90DaysEurApprox: round2(distEur),
        unfunded: portfolioTotals(s.holdings.filter((h) => h.investorId === investorId && h.status === "active")).map((x) => ({ currency: x.currency, unfunded: x.unfunded })),
        lastReminder: isAdmin(ctx) ? lastReminder(investorId) : undefined,
        pendingReminders: isAdmin(ctx) ? pendingReminders(investorId) : undefined,
        flags,
        risk: (flags.includes("overdue") || (flags.includes("large_call") && flags.includes("high_liquidity_needs")) ? "high" : flags.length ? "medium" : "low") as "high" | "medium" | "low",
      };
    });
    const order = { high: 0, medium: 1, low: 2 } as const;
    rows.sort((a, b) => order[a.risk] - order[b.risk] || b.callsTotalEurApprox - a.callsTotalEurApprox);
    const totals = new Map<string, { currency: string; calls: number; amount: number; overdueCalls: number; overdueAmount: number }>();
    for (const c of calls) {
      const x = totals.get(c.currency) ?? { currency: c.currency, calls: 0, amount: 0, overdueCalls: 0, overdueAmount: 0 };
      x.calls++;
      x.amount = round2(x.amount + c.amount);
      if (c.status === "overdue" || (c.dueDate ?? c.date) < t) {
        x.overdueCalls++;
        x.overdueAmount = round2(x.overdueAmount + c.amount);
      }
      totals.set(c.currency, x);
    }
    return {
      asOf: t,
      window: { from: i.from ?? t, to: addDays(t, days), days: i.from ? Math.max(0, daysBetween(i.from, addDays(t, days))) + 1 : days, overdueIncluded: !i.from },
      note: "EUR figures use indicative FX for comparison only. Quote `totals` for sums per currency.",
      investors: rows.length,
      totalCalls: calls.length,
      totals: [...totals.values()].sort((a, b) => b.amount - a.amount),
      investorsAtRisk: { high: rows.filter((r) => r.risk === "high").length, medium: rows.filter((r) => r.risk === "medium").length },
      rows,
    };
  },
});

// =====================================================================
// Suitability & matching
// =====================================================================

interface SuitabilityCheck {
  check: string;
  status: "ok" | "caution" | "not_met";
  detail: string;
}

function suitabilityChecks(inv: Investor, o: Opportunity): { checks: SuitabilityCheck[]; prof: ReturnType<typeof professionalStatusOf> } {
  const s = db();
  const prof = professionalStatusOf(inv.id);
  const checks: SuitabilityCheck[] = [];
  // Eligibility
  if (o.eligibility === "professional") checks.push(isProfessional(prof.status) ? { check: "Eligibility", status: "ok", detail: `Professional investors only — investor category: ${prof.category ?? prof.status}.` } : { check: "Eligibility", status: "not_met", detail: `Open to professional investors only; the investor's category is ${prof.category ?? prof.status ?? "not yet established (no approved account)"}.` });
  else if (o.eligibility === "semi_professional") checks.push(isSemiOrBetter(prof.status) ? { check: "Eligibility", status: "ok", detail: `Semi-professional or professional investors — investor category: ${prof.category ?? prof.status}.` } : { check: "Eligibility", status: "not_met", detail: `Requires at least semi-professional / well-informed status; current: ${prof.category ?? prof.status ?? "not established"}.` });
  else checks.push({ check: "Eligibility", status: "ok", detail: "Open to all eligible investors." });
  // Risk
  const max = RISK_MAX_SRI[inv.riskProfile];
  checks.push(o.riskLevel <= max ? { check: "Risk level", status: "ok", detail: `SRI ${o.riskLevel}/7 is within a ${inv.riskProfile} risk profile (up to SRI ${max}).` } : { check: "Risk level", status: o.riskLevel - max >= 2 ? "not_met" : "caution", detail: `SRI ${o.riskLevel}/7 is above what a ${inv.riskProfile} risk profile usually holds (up to SRI ${max}).` });
  // Minimum vs investable assets
  const minEur = toEur(o.minimumInvestment, o.currency);
  const share = inv.investableAssets ? minEur / inv.investableAssets : 1;
  checks.push(share <= 0.05 ? { check: "Minimum investment", status: "ok", detail: `Minimum ${fmtMoney(o.minimumInvestment, o.currency)} is ${pct(share)}% of stated investable assets (EUR ${inv.investableAssets.toLocaleString("en-US")}).` } : share <= 0.1 ? { check: "Minimum investment", status: "caution", detail: `Minimum ${fmtMoney(o.minimumInvestment, o.currency)} is ${pct(share)}% of stated investable assets — a meaningful position.` } : { check: "Minimum investment", status: "not_met", detail: `Minimum ${fmtMoney(o.minimumInvestment, o.currency)} is ${pct(share)}% of stated investable assets (over 10%).` });
  // Liquidity
  if (o.structure === "closed_end") checks.push(inv.liquidityNeeds === "high" ? { check: "Liquidity", status: "not_met", detail: `Closed-end fund: capital is locked up for many years (${o.liquidity}). The investor states high liquidity needs.` } : inv.liquidityNeeds === "medium" ? { check: "Liquidity", status: "caution", detail: `Closed-end fund with long lock-up (${o.liquidity}); capital calls over several years. Liquidity needs: medium.` } : { check: "Liquidity", status: "ok", detail: `Closed-end fund with long lock-up (${o.liquidity}); fits low liquidity needs.` });
  else checks.push(inv.liquidityNeeds === "high" ? { check: "Liquidity", status: "caution", detail: `Evergreen fund — ${o.liquidity ?? `redemptions ${o.dealingFrequency ?? "periodic"}${o.noticePeriodDays ? `, ${o.noticePeriodDays} days notice` : ""}`}${o.dealingFrequency ? ` (subscriptions ${o.dealingFrequency.toLowerCase()})` : ""}; redemptions can be gated. Liquidity needs: high.` } : { check: "Liquidity", status: "ok", detail: `Evergreen fund — ${o.liquidity ?? `redemptions ${o.dealingFrequency ?? "periodic"}${o.noticePeriodDays ? `, ${o.noticePeriodDays} days notice` : ""}`}${o.dealingFrequency ? ` (subscriptions ${o.dealingFrequency.toLowerCase()})` : ""}.` });
  // Concentration / existing exposure
  const holdings = s.holdings.filter((h) => h.investorId === inv.id && h.status === "active");
  const byClass = navByAssetClass(holdings);
  const total = [...byClass.values()].reduce((a, b) => a + b, 0);
  const classShare = total ? (byClass.get(o.assetClass) ?? 0) / total : 0;
  const already = holdings.filter((h) => h.opportunityId === o.id);
  if (already.length) checks.push({ check: "Existing exposure", status: "caution", detail: `Already invested in ${o.shortName} (${already.map((h) => fmtMoney(h.commitment, h.currency)).join(", ")} committed).` });
  if (classShare >= 0.4) checks.push({ check: "Concentration", status: "caution", detail: `${o.assetClass} is already ${pct(classShare)}% of the private markets portfolio (NAV + unfunded).` });
  else if (!already.length) checks.push({ check: "Diversification", status: "ok", detail: classShare === 0 ? `No current ${o.assetClass} exposure — adds a new asset class.` : `${o.assetClass} is ${pct(classShare)}% of the private markets portfolio.` });
  // Approved account
  const approved = s.accounts.filter((a) => a.investorId === inv.id && a.status === "approved");
  checks.push(approved.length ? { check: "Account", status: "ok", detail: `Approved account(s) to invest from: ${approved.map((a) => `${a.number} (${a.name})`).join(", ")}.` } : { check: "Account", status: "caution", detail: "No approved investment account yet — onboarding must be completed before subscribing." });
  if (o.status !== "open") checks.push({ check: "Availability", status: o.status === "upcoming" ? "caution" : "not_met", detail: o.status === "upcoming" ? "Not open for subscriptions yet (upcoming)." : "Closed for subscriptions." });
  return { checks, prof };
}

const DISCLAIMER = "This is factual information to support a conversation with your advisor, not investment advice or a personal recommendation. Private markets investments are illiquid and you may lose capital.";

def({
  name: "explain_suitability",
  title: "Explain suitability of an opportunity",
  category: "AI",
  effect: "read",
  description:
    "Facts to answer \"is this fund suitable for me / for this client?\": checks the opportunity against the investor's eligibility (professional status), risk profile vs the fund's risk level (SRI), minimum vs investable assets, liquidity needs vs lock-up, concentration and existing exposure, and whether an approved account exists. Each check is ok / caution / not_met with a plain-language detail. Includes a non-advice disclaimer that MUST be passed on. Investors only for themselves.",
  input: z.object({ opportunityId: zOpportunityId, investorId: zInvestorId.optional() }),
  handler: (ctx, i) => {
    const inv = assertInvestorAccess(ctx, resolveInvestorId(ctx, i.investorId)!);
    const o = db().opportunities.find((x) => x.id === i.opportunityId || x.shortName.toLowerCase() === i.opportunityId.toLowerCase());
    if (!o) throw new PortalError(`Opportunity ${i.opportunityId} not found`);
    const { checks, prof } = suitabilityChecks(inv, o);
    const notMet = checks.filter((c) => c.status === "not_met").length;
    const caution = checks.filter((c) => c.status === "caution").length;
    return {
      investor: { id: inv.id, name: inv.name, riskProfile: inv.riskProfile, liquidityNeeds: inv.liquidityNeeds, objectives: inv.investmentObjectives, investorCategory: prof.category ?? prof.status ?? null },
      opportunity: { id: o.id, name: o.name, assetClass: o.assetClass, structure: o.structure, riskLevel: o.riskLevel, minimumInvestment: o.minimumInvestment, currency: o.currency, eligibility: o.eligibility, liquidity: o.liquidity, suitabilityNotes: o.suitability, status: o.status },
      checks,
      overall: notMet ? "not_suitable_on_facts" : caution ? "points_to_discuss" : "consistent_with_profile",
      summary: notMet ? `${notMet} check(s) not met and ${caution} to discuss.` : caution ? `${caution} point(s) to discuss with the advisor.` : "Consistent with the stated profile on every check.",
      disclaimer: DISCLAIMER,
      nextStep: isAdmin(ctx) ? `Discuss with the client; a proposal can be drafted with create_proposal.` : `Talk to your advisor ${displayName(inv.advisor)} via /messages before investing.`,
    };
  },
});

def({
  name: "match_opportunities",
  title: "Match opportunities to an investor",
  category: "AI",
  effect: "read",
  audience: "admin",
  description:
    "Scored candidate list of open (and optionally upcoming) opportunities for one investor (Opportunity Matcher): fit score 0–100, suitability checks, exclusions with reasons, existing exposure, a suggested amount (≈3–5% of investable assets, at least the minimum, rounded) and the approved account to invest from. A ranking aid for the advisor, not a recommendation to the client.",
  input: z.object({ investorId: zInvestorId, includeUpcoming: z.boolean().optional(), opportunityIds: z.array(z.string()).optional() }),
  handler: (ctx, i) => {
    const inv = assertInvestorAccess(ctx, i.investorId);
    const s = db();
    const opps = s.opportunities.filter((o) => (i.opportunityIds?.length ? i.opportunityIds.includes(o.id) : o.status === "open" || (i.includeUpcoming && o.status === "upcoming")));
    const approved = s.accounts.filter((a) => a.investorId === inv.id && a.status === "approved");
    const holdings = s.holdings.filter((h) => h.investorId === inv.id && h.status === "active");
    const candidates = opps.map((o) => {
      const { checks } = suitabilityChecks(inv, o);
      const notMet = checks.filter((c) => c.status === "not_met");
      const caution = checks.filter((c) => c.status === "caution");
      let score = 100 - caution.length * 12 - notMet.length * 35;
      if (checks.some((c) => c.check === "Diversification" && c.detail.startsWith("No current"))) score += 8;
      if (/income|yield|distribution/i.test(inv.investmentObjectives) && /Credit|Infrastructure/.test(o.assetClass)) score += 6;
      if (/growth|capital appreciation|long-term/i.test(inv.investmentObjectives) && /Equity|Growth|Venture|Secondaries/.test(o.assetClass)) score += 6;
      score = Math.max(0, Math.min(100, score));
      const raw = inv.investableAssets * (inv.riskProfile === "aggressive" || inv.riskProfile === "growth" ? 0.05 : 0.03) / (FX_EUR[o.currency] ?? 1);
      const step = raw >= 500_000 ? 50_000 : 25_000;
      const suggested = Math.max(o.minimumInvestment, Math.round(raw / step) * step);
      const account = approved.find((a) => a.currency === o.currency) ?? approved[0];
      return {
        opportunityId: o.id,
        name: o.name,
        assetClass: o.assetClass,
        structure: o.structure,
        currency: o.currency,
        riskLevel: o.riskLevel,
        minimumInvestment: o.minimumInvestment,
        status: o.status,
        score,
        verdict: notMet.length ? "exclude" : score >= 75 ? "strong_fit" : "possible_fit",
        exclusions: notMet.map((c) => `${c.check}: ${c.detail}`),
        cautions: caution.map((c) => `${c.check}: ${c.detail}`),
        positives: checks.filter((c) => c.status === "ok").map((c) => `${c.check}: ${c.detail}`),
        existingCommitment: holdings.filter((h) => h.opportunityId === o.id).map((h) => fmtMoney(h.commitment, h.currency)),
        suggestedAmount: notMet.length ? null : suggested,
        suggestedAccountId: account?.id,
        suggestedAccount: account ? `${account.number} (${account.name})` : null,
        shareClassId: o.shareClasses.find((c) => c.currency === o.currency)?.id ?? o.shareClasses[0]?.id,
      };
    });
    candidates.sort((a, b) => b.score - a.score);
    const byClass = navByAssetClass(holdings);
    const total = [...byClass.values()].reduce((a, b) => a + b, 0) || 1;
    return {
      investor: { id: inv.id, name: inv.name, riskProfile: inv.riskProfile, objectives: inv.investmentObjectives, liquidityNeeds: inv.liquidityNeeds, investableAssetsEur: inv.investableAssets, professional: professionalStatusOf(inv.id) },
      currentExposure: [...byClass.entries()].map(([k, v]) => ({ assetClass: k, pct: pct(v / total) })).sort((a, b) => b.pct - a.pct),
      openProposals: s.proposals.filter((p) => p.investorId === inv.id && ["draft", "sent", "viewed"].includes(p.status)).map((p) => ({ id: p.id, title: p.title, status: p.status, funds: p.items.map((x) => opportunityName(x.opportunityId)) })),
      candidates,
      note: "Ranking aid for the advisor. Suggested amounts are a starting point (≈3–5% of investable assets, at least the minimum).",
    };
  },
});

// =====================================================================
// Screening (simulated sanctions / PEP list)
// =====================================================================

interface WatchEntry {
  name: string;
  list: string;
  kind: "sanctions" | "pep";
  country?: string;
  born?: string;
  note: string;
}

/** A small, fictional watch list. Names that resemble seeded clients make the demo interesting (one true PEP hit, one false positive). */
const WATCH_LIST: WatchEntry[] = [
  { name: "Matthias Kruger", list: "EU Consolidated Financial Sanctions List (simulated)", kind: "sanctions", country: "RU", born: "1961-03-14", note: "Listed 2022, board member of a sanctioned shipping company." },
  { name: "Viktor Hedlund", list: "Nordic PEP register (simulated)", kind: "pep", country: "SE", note: "Domestic PEP: member of a regional council 2019–2023." },
  { name: "Aleksandr Volkov", list: "OFAC SDN List (simulated)", kind: "sanctions", country: "RU", born: "1970-07-02", note: "SDN — energy sector." },
  { name: "Omar Haddad", list: "UN Security Council Consolidated List (simulated)", kind: "sanctions", country: "SY", born: "1966-11-20", note: "Listed under resolution 2254 (simulated)." },
  { name: "Ingrid Solberg", list: "Nordic PEP register (simulated)", kind: "pep", country: "NO", note: "Former deputy minister (2015–2019)." },
  { name: "Henrik Dahlgaard", list: "Nordic PEP register (simulated)", kind: "pep", country: "DK", note: "Mayor of a Danish municipality since 2021." },
  { name: "Lukas Brenner", list: "PEP database (simulated)", kind: "pep", country: "DE", note: "State parliament member (Landtag), since 2018." },
  { name: "Petro Kovalenko", list: "UK HMT Sanctions List (simulated)", kind: "sanctions", country: "UA", born: "1975-01-09", note: "Asset freeze." },
  { name: "Nordstar Maritime Ltd", list: "EU Consolidated Financial Sanctions List (simulated)", kind: "sanctions", country: "CY", note: "Entity — sanctioned shipping company." },
  { name: "Golden Crescent Holdings", list: "OFAC SDN List (simulated)", kind: "sanctions", country: "AE", note: "Entity — front company (simulated)." },
];

const normName = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ø/gi, "o")
    .replace(/æ/gi, "ae")
    .replace(/å/gi, "a")
    .replace(/ß/g, "ss")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\b(ab|as|aps|gmbh|ag|ltd|limited|k s|a s|sa|bv|plc)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

function lev(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}

const similarity = (a: string, b: string) => {
  const x = normName(a);
  const y = normName(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const tokensA = x.split(" ").sort().join(" ");
  const tokensB = y.split(" ").sort().join(" ");
  const sim = 1 - lev(tokensA, tokensB) / Math.max(tokensA.length, tokensB.length);
  return Math.max(sim, 1 - lev(x, y) / Math.max(x.length, y.length));
};

def({
  name: "screen_names",
  title: "Screen names (sanctions / PEP)",
  category: "AI",
  effect: "read",
  audience: "admin",
  description:
    "Simulated sanctions and PEP name screening (fictional EU, UN, OFAC, UK HMT and PEP lists). Pass every holder, UBO, director, controlling person and signatory, with date of birth and country where known — they are used to rule out false positives. Returns per name: clear / possible_match / match, the list, the listed name, similarity, and a note on what differs (e.g. different date of birth or country → likely false positive). This is a demo screening, not a real one.",
  input: z.object({
    names: z
      .array(z.object({ name: z.string().min(2), dateOfBirth: z.string().optional().describe("YYYY-MM-DD"), country: z.string().optional().describe("ISO country code"), role: z.string().optional().describe("holder, UBO, director …") }))
      .min(1)
      .max(50),
  }),
  handler: (_ctx, i) => {
    const results = i.names.map((n) => {
      const hits = WATCH_LIST.map((w) => ({ w, sim: similarity(n.name, w.name) })).filter((x) => x.sim >= 0.82).sort((a, b) => b.sim - a.sim);
      if (!hits.length) return { name: n.name, role: n.role, result: "clear" as const, note: "No match on the screened lists." };
      const { w, sim } = hits[0];
      const differs: string[] = [];
      if (n.dateOfBirth && w.born && n.dateOfBirth !== w.born) differs.push(`date of birth differs (${n.dateOfBirth} vs listed ${w.born})`);
      if (n.country && w.country && n.country.toUpperCase() !== w.country) differs.push(`country differs (${n.country.toUpperCase()} vs listed ${w.country})`);
      const exact = sim >= 0.97;
      const result: "match" | "possible_match" = exact && !differs.length ? "match" : "possible_match";
      return {
        name: n.name,
        role: n.role,
        result,
        list: w.list,
        listType: w.kind,
        listedName: w.name,
        listedCountry: w.country,
        listedDateOfBirth: w.born,
        similarity: Math.round(sim * 100) / 100,
        note: `${w.note}${differs.length ? ` Identifiers differ: ${differs.join("; ")} — likely a false positive; confirm and document.` : result === "match" ? " Name and identifiers consistent — escalate to compliance." : " Partial name match — verify identifiers."}`,
      };
    });
    return { screenedAt: nowIso(), provider: "Simulated screening (demo lists)", results, summary: { screened: results.length, matches: results.filter((r) => r.result === "match").length, possibleMatches: results.filter((r) => r.result === "possible_match").length } };
  },
});

// =====================================================================
// Inbox: triage + draft replies
// =====================================================================

def({
  name: "save_thread_triage",
  title: "Save inbox triage for a thread",
  category: "AI",
  effect: "draft",
  audience: "admin",
  description: "Record the triage of an investor message thread (Inbox Triage): intent, priority (low / normal / high), a one-line summary and suggested actions for the advisor. Shown on the admin Messages inbox; never visible to the investor.",
  input: z.object({
    threadId: z.string().describe("Thread id (thr_…)"),
    intent: z.string().min(2).max(80).describe("e.g. capital_call_question, distribution_question, report_question, onboarding_help, subscription_request, redemption_request, document_request, complaint, other"),
    priority: z.enum(["low", "normal", "high"]),
    summary: z.string().min(5).max(400),
    suggestedActions: z.array(z.string().max(300)).max(6).optional(),
  }),
  handler: (ctx, i) => {
    const t = assertThreadAccess(ctx, i.threadId);
    t.triage = { at: nowIso(), intent: i.intent, priority: i.priority, summary: i.summary, suggestedActions: i.suggestedActions, runId: runIdOf(ctx) };
    audit(ctx, "thread.triage", "thread", t.id, t.investorId, `Triaged "${t.subject}" as ${i.intent} (${i.priority})`, undefined, { feed: false });
    return { threadId: t.id, subject: t.subject, triage: t.triage, link: `/admin/messages?thread=${t.id}` };
  },
});

def({
  name: "draft_message_reply",
  title: "Draft a reply in a message thread",
  category: "AI",
  effect: "draft",
  audience: "admin",
  description:
    "Put a draft reply into an investor message thread for an advisor to review, edit and send (Message.draft = true). Drafts are never visible to the investor and never sent automatically; a new draft replaces the previous one in that thread. Write it as the advisor (first person, signed with the advisor's first name), specific and factual.",
  input: z.object({ threadId: z.string().describe("Thread id (thr_…)"), body: z.string().min(10).max(6000) }),
  handler: (ctx, i) => {
    const t = assertThreadAccess(ctx, i.threadId);
    t.messages = t.messages.filter((m) => !m.draft);
    const inv = db().investors.find((x) => x.id === t.investorId);
    const advisor = ctx.actor.type === "user" ? ctx.actor.id : (ctx.actor.onBehalfOf && ctx.actor.onBehalfOf !== "system" ? ctx.actor.onBehalfOf : (inv?.advisor ?? "advisor"));
    const msg = { id: newId("msg"), from: advisor, fromName: `${displayName(advisor)} (draft by ${ctx.actor.type === "agent" ? ctx.actor.name : "AI"})`, fromRole: "agent" as const, body: i.body, at: nowIso(), draft: true };
    t.messages.push(msg);
    audit(ctx, "thread.draft_reply", "thread", t.id, t.investorId, `Drafted a reply to "${t.subject}" for review`, undefined, { feed: false });
    return { threadId: t.id, messageId: msg.id, draft: true, link: `/admin/messages?thread=${t.id}` };
  },
});

// =====================================================================
// External MCP for investors (modelled on vault-repo royc-mcp)
// =====================================================================

def({
  name: "search_investment_accounts",
  title: "Search investment accounts",
  category: "AI",
  effect: "read",
  description:
    "Search the investment accounts the caller can see (an investor: only their own) by holder name, account number or status. Returns account id, number, holder, type, currency, status and onboarding progress. Like royc-mcp search_investment_accounts.",
  input: z.object({ query: z.string().optional().describe("Holder name or account number (NH-1001-01)"), status: z.string().optional(), limit: zLimit }),
  handler: (ctx, i) => {
    const q = i.query?.toLowerCase();
    return filterByScope(ctx, db().accounts)
      .filter((a) => (!q || a.name.toLowerCase().includes(q) || a.number.toLowerCase().includes(q) || investorName(a.investorId).toLowerCase().includes(q)) && (!i.status || a.status === i.status))
      .slice(0, i.limit ?? 50)
      .map((a) => ({ accountId: a.id, number: a.number, holder: a.name, investorId: a.investorId, investor: investorName(a.investorId), accountType: a.accountType, entityType: a.entityType, currency: a.currency, status: a.status, onboardingProgress: a.onboarding.sequence.length ? Math.round((a.onboarding.completedStepIds.length / a.onboarding.sequence.length) * 100) : 0 }));
  },
});

def({
  name: "list_investments",
  title: "List investments",
  category: "AI",
  effect: "read",
  description:
    "The caller's investments (holdings) per account with fund, commitment, called, distributed, NAV, unfunded, currency, valuation date and metrics (TVPI, DPI, IRR, total return). Optionally for one account. Like royc-mcp list_investments.",
  input: z.object({ accountId: zAccountId.optional() }),
  handler: (ctx, i) => {
    const s = db();
    const acc = i.accountId ? filterByScope(ctx, s.accounts).find((a) => a.id === i.accountId || a.number.toLowerCase() === i.accountId!.toLowerCase()) : undefined;
    if (i.accountId && !acc) throw new PortalError(`Account ${i.accountId} not found`);
    return filterByScope(ctx, s.holdings)
      .filter((h) => !acc || h.accountId === acc.id)
      .map((h) => ({ holdingId: h.id, account: accountLabel(h.accountId), accountId: h.accountId, fund: opportunityName(h.opportunityId), opportunityId: h.opportunityId, currency: h.currency, commitment: h.commitment, called: h.called, distributed: h.distributed, nav: h.nav, unfunded: h.unfunded, valuationDate: h.valuationDate, status: h.status, metrics: h.metrics }));
  },
});

def({
  name: "list_investment_documents",
  title: "List investment documents",
  category: "AI",
  effect: "read",
  description: "Documents of the caller's investments and accounts (notices, reports, statements, tax documents, KYC), newest first; filter by account, holding or category. Use get_document_link to download one. Like royc-mcp list_investment_documents.",
  input: z.object({ accountId: zAccountId.optional(), holdingId: z.string().optional(), category: z.string().optional(), limit: zLimit }),
  handler: (ctx, i) => {
    const s = db();
    const acc = i.accountId ? filterByScope(ctx, s.accounts).find((a) => a.id === i.accountId || a.number.toLowerCase() === i.accountId!.toLowerCase()) : undefined;
    if (i.accountId && !acc) throw new PortalError(`Account ${i.accountId} not found`);
    const holdingIds = acc ? new Set(s.holdings.filter((h) => h.accountId === acc.id).map((h) => h.id)) : null;
    return s.documents
      .filter((d) => d.category !== "data_room" && d.category !== "brief" && canSeeDocument(ctx, d))
      .filter((d) => (!acc || d.accountId === acc.id || (d.holdingId && holdingIds?.has(d.holdingId))) && (!i.holdingId || d.holdingId === i.holdingId) && (!i.category || d.category === i.category))
      .sort((a, b) => (b.date ?? b.uploadedAt).localeCompare(a.date ?? a.uploadedAt))
      .slice(0, i.limit ?? 50)
      .map((d) => ({ documentId: d.id, title: d.title, category: d.category, date: d.date ?? d.uploadedAt.slice(0, 10), period: d.period, fund: d.opportunityId ? opportunityName(d.opportunityId) : undefined, accountId: d.accountId, holdingId: d.holdingId, summary: d.aiSummary?.text }));
  },
});

def({
  name: "get_document_link",
  title: "Get a download link for a document",
  category: "AI",
  effect: "read",
  description: "A short-lived (15 minutes) download link for a document the caller can see. The link works without signing in, so only share it with the person it is for. Like royc-mcp get_document_link.",
  input: z.object({ documentId: z.string().describe("Document id (doc_…)") }),
  handler: async (ctx, i) => {
    const d = assertDocumentAccess(ctx, i.documentId);
    const { mintDownloadToken } = await import("../../ai-links");
    const { appOrigin } = await import("../../origin");
    const { BASE } = await import("../../base");
    const token = mintDownloadToken(d.fileId, actsFor(ctx));
    const origin = (settings().appUrl ?? process.env.INVESTOR_PORTAL_URL ?? appOrigin()).replace(/\/$/, "");
    const base = settings().appUrl ? "" : BASE;
    return { documentId: d.id, title: d.title, url: `${origin}${base}/api/ai/dl/${token}`, expiresInMinutes: 15 };
  },
});

