import "server-only";
import { z } from "zod";
import { startAutomation } from "../../automations";
import { triggerInboxTriage } from "../ai-triggers";
import { displayName, loadUsers } from "../../users";
import {
  assertAccountAccess,
  assertDocumentAccess,
  assertHoldingAccess,
  assertInvestorAccess,
  assertProposalAccess,
  assertRedemptionAccess,
  assertSubscriptionAccess,
  assertThreadAccess,
  canSeeDocument,
  filterByScope,
  isAdmin,
  resolveInvestorId,
  scopeInvestorId,
} from "../access";
import { diffFields } from "../audit";
import { accountLabel, audit, notifyAdmins, notifyInvestor, opportunityName, portfolioTotals, sendEmail, sendToInvestor, shareClassOf } from "../common";
import { renderPdf, type Block } from "../documents/pdf-render";
import { PDF, storeBytesSync } from "../documents/files";
import { db, newId, newToken, nowIso, settings } from "../db";
import {
  FX_AS_OF_LABEL,
  FX_TO_EUR,
  SUBSCRIPTION_STEPS,
  SUBSCRIPTION_STEP_LABELS,
  screeningProblems,
  signatureRef,
  sourceOfFundsLabel,
  toEur,
  type ProfessionalScreeningAnswers,
  type SubscriptionStepId,
} from "../investor-shared";
import { def, zAccountId, zHoldingId, zInvestorId, zLimit, zOpportunityId } from "../registry";
import type {
  Currency,
  GpExchange,
  Holding,
  InvestmentAccount,
  Investor,
  MessageThread,
  Opportunity,
  PortalDocument,
  Proposal,
  RedemptionRequest,
  Subscription,
  Transaction,
} from "../types";
import { PortalError, addDays, daysBetween, longDate, quarterEnd, round2, today, xirr, type Ctx } from "../util";

/**
 * AREA A — Investor portal tools: portfolio summary and cash flows, subscriptions (wizard per GP workflow, simulated
 * e-signature, submission to the GP via the GpExchange), redemptions (evergreen), documents (upload, unread state),
 * secure messages with advisors, proposals, profile, bank accounts and account access.
 *
 * Every handler scopes its data with the access.ts helpers: investors are pinned to themselves; advisors (admins) pass
 * investorId / accountId explicitly and act ON BEHALF of the investor (audited as such).
 * Also re-defines (supersets, backwards compatible) the core tools get_holding, list_documents, list_notifications and
 * mark_notifications so the investor portal works while an advisor is viewing it as an investor.
 */

// =====================================================================
// Helpers
// =====================================================================

const opp = (id: string): Opportunity => {
  const o = db().opportunities.find((x) => x.id === id || x.shortName.toLowerCase() === id.toLowerCase());
  if (!o) throw new PortalError(`Opportunity ${id} not found`);
  return o;
};

/** Usernames of the people who log in as this investor (profile login, linked members, users.json). */
export function investorUsernames(investorId: string): string[] {
  const inv = db().investors.find((i) => i.id === investorId);
  const set = new Set<string>();
  if (inv?.username) set.add(inv.username);
  for (const m of inv?.members ?? []) if (m.username) set.add(m.username);
  try {
    for (const u of loadUsers()) if (u.investorId === investorId) set.add(u.username);
  } catch {}
  return [...set];
}

const actorUsername = (ctx: Ctx) => (ctx.actor.type === "user" ? ctx.actor.id : (ctx.actor.onBehalfOf ?? ctx.actor.id));

/** Owner investor of a document (directly, or through its account / holding). */
function docOwner(d: PortalDocument): string | undefined {
  const s = db();
  return d.investorId ?? (d.accountId ? s.accounts.find((a) => a.id === d.accountId)?.investorId : undefined) ?? (d.holdingId ? s.holdings.find((h) => h.id === d.holdingId)?.investorId : undefined);
}

const readByInvestor = (d: PortalDocument, investorId: string | undefined) => {
  if (!investorId) return false;
  const users = investorUsernames(investorId);
  return d.readBy.some((u) => users.includes(u));
};

function docView(ctx: Ctx, d: PortalDocument) {
  const owner = docOwner(d);
  return {
    id: d.id,
    title: d.title,
    category: d.category,
    kycType: d.kycType,
    investorId: owner,
    accountId: d.accountId,
    account: d.accountId ? accountLabel(d.accountId) : undefined,
    holdingId: d.holdingId,
    opportunityId: d.opportunityId,
    opportunity: d.opportunityId ? opportunityName(d.opportunityId) : undefined,
    subscriptionId: d.subscriptionId,
    date: d.date,
    period: d.period,
    uploadedAt: d.uploadedAt,
    uploadedBy: d.uploadedBy,
    uploadedByName: d.uploadedBy === "system" || d.uploadedBy === "gp" ? (d.uploadedBy === "gp" ? "ROYC Fund Operations" : "Nordhavn") : displayName(d.uploadedBy),
    fileId: d.fileId,
    hasSummary: Boolean(d.aiSummary),
    aiSummary: d.aiSummary,
    expiresAt: d.expiresAt,
    visibleToInvestor: d.visibleToInvestor,
    /** Read by the investor (any of their logins). Advisors opening it do not mark it read for the investor. */
    read: readByInvestor(d, owner),
    readByMe: d.readBy.includes(actorUsername(ctx)),
  };
}

function quarterEndsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let q = quarterEnd(from);
  while (q <= to) {
    out.push(q);
    q = quarterEnd(addDays(q, 1));
  }
  if (out.at(-1) !== to) out.push(to);
  return out;
}

/** Value of a holding at a date: closed-end from its quarterly NAV history; evergreen from units held × NAV/unit. */
function holdingValueAt(h: Holding, o: Opportunity | undefined, date: string, txns: Transaction[]): number {
  if (date < h.inceptionDate) return 0;
  if (date >= h.valuationDate) return h.nav;
  if (o?.structure === "evergreen" && o.navHistory.length) {
    const navAt = (d: string) => [...o.navHistory].reverse().find((x) => x.date <= d) ?? o.navHistory[0];
    let units = 0;
    for (const t of txns) {
      if (t.date > date || !(t.status === "paid" || t.status === "settled")) continue;
      if (t.type === "subscription") units += t.amount / navAt(t.date).nav;
      if (t.type === "redemption") units -= t.amount / navAt(t.date).nav;
    }
    return round2(Math.max(0, units) * navAt(date).nav);
  }
  const pt = [...(h.navHistory ?? [])].reverse().find((x) => x.date <= date);
  return pt?.nav ?? 0;
}

function holdingSeries(h: Holding, dates: string[]) {
  const s = db();
  const o = s.opportunities.find((x) => x.id === h.opportunityId);
  const txns = s.transactions.filter((t) => t.holdingId === h.id).sort((a, b) => a.date.localeCompare(b.date));
  return dates.map((date) => {
    const paid = txns.filter((t) => t.date <= date && (t.status === "paid" || t.status === "settled"));
    return {
      date,
      value: holdingValueAt(h, o, date, txns),
      paidIn: round2(paid.filter((t) => t.type === "capital_call" || t.type === "subscription").reduce((a, t) => a + t.amount, 0)),
      distributed: round2(paid.filter((t) => t.type === "distribution" || t.type === "redemption").reduce((a, t) => a + t.amount, 0)),
    };
  });
}

const gain = (h: Pick<Holding, "nav" | "distributed" | "called">) => round2(h.nav + h.distributed - h.called);

function holdingCard(h: Holding) {
  const s = db();
  const o = s.opportunities.find((x) => x.id === h.opportunityId);
  const next = s.transactions
    .filter((t) => t.holdingId === h.id && t.type === "capital_call" && ["due", "scheduled", "overdue"].includes(t.status))
    .sort((a, b) => (a.dueDate ?? a.date).localeCompare(b.dueDate ?? b.date))[0];
  return {
    id: h.id,
    accountId: h.accountId,
    account: accountLabel(h.accountId),
    opportunityId: h.opportunityId,
    opportunity: o?.name ?? h.opportunityId,
    shortName: o?.shortName ?? h.opportunityId,
    manager: o?.manager,
    assetClass: o?.assetClass ?? "Other",
    structure: o?.structure ?? "closed_end",
    shareClass: shareClassOf(h.opportunityId, h.shareClassId)?.name,
    currency: h.currency,
    commitment: h.commitment,
    paidIn: h.called,
    unfunded: h.unfunded,
    distributed: h.distributed,
    nav: h.nav,
    units: h.units,
    navPerUnit: o?.structure === "evergreen" ? (o.navHistory.at(-1)?.nav ?? null) : null,
    gain: gain(h),
    metrics: h.metrics,
    inceptionDate: h.inceptionDate,
    valuationDate: h.valuationDate,
    status: h.status,
    nextCall: next ? { id: next.id, amount: next.amount, dueDate: next.dueDate ?? next.date, status: next.status } : null,
  };
}

function allocation<T>(items: T[], key: (x: T) => string, value: (x: T) => number) {
  const m = new Map<string, number>();
  for (const x of items) m.set(key(x), (m.get(key(x)) ?? 0) + value(x));
  const total = [...m.values()].reduce((a, b) => a + b, 0);
  return [...m.entries()].map(([label, v]) => ({ label, valueEur: round2(v), pct: total > 0 ? Math.round((v / total) * 10000) / 10000 : 0 })).sort((a, b) => b.valueEur - a.valueEur);
}

const signedFlow = (t: Transaction) => (t.type === "distribution" || t.type === "redemption" ? t.amount : -t.amount);

// ---------- subscriptions ----------

const subHref = (sub: Pick<Subscription, "id" | "opportunityId">) => `/opportunities/${sub.opportunityId}/invest?subscription=${sub.id}`;

/** Problems per wizard step (empty array = complete). */
function stepProblems(sub: Subscription, o: Opportunity, acc: InvestmentAccount): Record<SubscriptionStepId, string[]> {
  const st = sub.steps;
  const sc = o.shareClasses.find((c) => c.id === (st.investmentDetails?.shareClassId ?? sub.shareClassId));
  const amount = st.investmentDetails?.amount ?? sub.amount;
  const min = Math.max(o.minimumInvestment, sc?.min ?? 0);
  const p: Record<SubscriptionStepId, string[]> = {
    "professional-screening": [],
    "investment-details": [],
    "source-of-funds": [],
    "bank-account": [],
    "fund-documents": [],
    "subscription-summary": [],
    signature: [],
  };
  const royc = o.workflowKey === "royc";
  p["professional-screening"] = royc ? [] : screeningProblems(st.professionalScreening as ProfessionalScreeningAnswers | undefined, o.eligibility === "professional");
  if (!sc) p["investment-details"].push("Choose a share class");
  if (!(amount > 0)) p["investment-details"].push("Enter the amount you want to invest");
  else if (amount < min) p["investment-details"].push(`The minimum investment is ${sc?.currency ?? o.currency} ${min.toLocaleString("en-US")}`);
  if (!royc && amount > 0 && !Number.isInteger(amount)) p["investment-details"].push("Enter a whole amount");
  // Cross-step rule (isquared-aut): the "invests at least EUR 125,000" well-informed basis needs an amount to match.
  const screening = st.professionalScreening as ProfessionalScreeningAnswers | undefined;
  const ccy = sc?.currency ?? o.currency;
  if (!royc && screening?.wellInformed === "min-125k" && amount > 0 && amount * (FX_TO_EUR[ccy] ?? 1) < 125_000)
    p["investment-details"].push(`You confirmed in Professional screening that you invest at least EUR 125,000 (well-informed investor), but the amount is ${ccy} ${amount.toLocaleString("en-US")}. Raise the amount${ccy === "EUR" ? "" : " (≈ EUR 125,000 or more)"} or choose another well-informed basis.`);
  const sofProblems: string[] = [];
  if (!st.sourceOfFunds?.source) sofProblems.push("Choose the source of the funds");
  if (st.sourceOfFunds?.source === "other" && !st.sourceOfFunds?.description?.trim()) sofProblems.push("Describe the source of the funds");
  if (royc && st.sourceOfFunds?.source && (st.sourceOfFunds.description ?? "").trim().length < 10) sofProblems.push("Explain the source of funds in a sentence (at least 10 characters)");
  const bankProblems: string[] = [];
  const bank = acc.bankAccounts.find((b) => b.id === st.bankAccount?.bankAccountId);
  if (!bank) bankProblems.push(acc.bankAccounts.length ? "Choose the bank account the investment is paid from (and distributions are paid to)" : "Add a bank account under Settings → Bank accounts first");
  const docsMissing = o.documents.filter((d) => !(st.documentsAcknowledged ?? []).some((a) => a.documentId === d));
  if (royc) {
    p["investment-details"].push(...bankProblems, ...sofProblems);
  } else {
    p["source-of-funds"] = sofProblems;
    p["bank-account"] = bankProblems;
    if (docsMissing.length) p["fund-documents"].push(`Confirm you have read all fund documents (${docsMissing.length} not yet acknowledged)`);
  }
  const decl = st.declarations ?? {};
  if (royc && docsMissing.length) p["subscription-summary"].push("Confirm that you have read and understood all fund documentation");
  if (!decl.detailsConfirmed) p["subscription-summary"].push("Confirm that the details above are correct");
  if (!decl.riskWarningAccepted) p["subscription-summary"].push("Accept the risk warning");
  if (!sub.signedAt) p.signature.push("Not signed yet");
  return p;
}

function readyForSignature(sub: Subscription, o: Opportunity, acc: InvestmentAccount): string[] {
  const p = stepProblems(sub, o, acc);
  return SUBSCRIPTION_STEPS[o.workflowKey].filter((s) => s !== "signature").flatMap((s) => p[s].map((m) => `${SUBSCRIPTION_STEP_LABELS[s]}: ${m}`));
}

function subscriptionWarnings(sub: Subscription, o: Opportunity, acc: InvestmentAccount): string[] {
  const w: string[] = [];
  if (acc.status !== "approved") w.push(`The account ${acc.number} is not approved yet (${acc.status.replace(/_/g, " ")}). You can prepare the subscription now; it can be signed once the account setup is approved.`);
  if (o.status !== "open") w.push(`${o.name} is ${o.status === "upcoming" ? "not open for subscriptions yet" : "closed for new subscriptions"}.`);
  const prof = acc.kycSummary.professionalStatus;
  if (o.eligibility === "professional" && o.workflowKey === "royc" && (!prof || prof === "retail" || prof === "well_informed"))
    w.push("This fund is for professional investors only; the account's investor category may not qualify. The GP may reject the subscription.");
  if (sub.expiresAt && sub.expiresAt < addDays(today(), 7) && sub.expiresAt >= today()) w.push(`The subscription must be signed before ${longDate(sub.expiresAt)} (closing date).`);
  return w;
}

function subscriptionView(ctx: Ctx, sub: Subscription) {
  const s = db();
  const o = opp(sub.opportunityId);
  const acc = s.accounts.find((a) => a.id === sub.accountId)!;
  const sequence = SUBSCRIPTION_STEPS[o.workflowKey];
  const problems = stepProblems(sub, o, acc);
  const firstOpen = sequence.find((st) => problems[st].length > 0) ?? "signature";
  const current = sub.currentStep && sequence.includes(sub.currentStep as SubscriptionStepId) ? sub.currentStep : firstOpen;
  return {
    ...sub,
    activity: sub.activity.slice(-20).reverse(),
    createdByLabel: sub.createdBy.type === "user" ? `${sub.createdBy.name}${investorUsernames(sub.investorId).includes(sub.createdBy.id) ? "" : " (your advisor)"}` : sub.createdBy.name,
    preparedOnBehalf: !(sub.createdBy.type === "user" && investorUsernames(sub.investorId).includes(sub.createdBy.id)),
    opportunity: { id: o.id, name: o.name, shortName: o.shortName, manager: o.manager, assetClass: o.assetClass, structure: o.structure, currency: o.currency, minimumInvestment: o.minimumInvestment, status: o.status, workflowKey: o.workflowKey, eligibility: o.eligibility, riskLevel: o.riskLevel, closingDate: o.closingDate, shareClasses: o.shareClasses, liquidity: o.liquidity, fees: o.fees, dealingFrequency: o.dealingFrequency },
    account: { id: acc.id, number: acc.number, name: acc.name, accountType: acc.accountType, entityType: acc.entityType, status: acc.status, currency: acc.currency, workflowKey: acc.workflowKey, bankAccounts: acc.bankAccounts, holderNames: acc.kycSummary.holderNames, investorCategory: acc.kycSummary.investorCategory, professionalStatus: acc.kycSummary.professionalStatus, sourceOfWealth: acc.kycSummary.sourceOfWealth },
    fundDocuments: s.documents.filter((d) => o.documents.includes(d.id) && canSeeDocument(ctx, d)).map((d) => ({ id: d.id, title: d.title, fileId: d.fileId })),
    signedDocuments: s.documents.filter((d) => d.subscriptionId === sub.id && canSeeDocument(ctx, d)).map((d) => ({ id: d.id, title: d.title, fileId: d.fileId, category: d.category })),
    sequence: sequence.map((id) => ({ id, label: SUBSCRIPTION_STEP_LABELS[id], complete: problems[id].length === 0, problems: problems[id] })),
    currentStep: current,
    readyForSignature: readyForSignature(sub, o, acc).length === 0,
    missing: readyForSignature(sub, o, acc),
    warnings: subscriptionWarnings(sub, o, acc),
    canEdit: sub.status === "draft" || sub.status === "awaiting_signature",
    canSign: (sub.status === "draft" || sub.status === "awaiting_signature") && acc.status === "approved" && o.status === "open",
    gpExchange: s.gpExchanges.filter((g) => g.refId === sub.id).at(-1) ?? null,
  };
}

function createDraft(ctx: Ctx, acc: InvestmentAccount, o: Opportunity, i: { shareClassId?: string; amount?: number; proposalId?: string; note?: string }) {
  const s = db();
  if (acc.status === "rejected" || acc.status === "inactive") throw new PortalError(`The account ${acc.number} is ${acc.status} and cannot invest`);
  if (o.status !== "open") throw new PortalError(o.status === "upcoming" ? `${o.name} is not open for subscriptions yet` : `${o.name} is closed for new subscriptions`);
  const existing = s.subscriptions.find((x) => x.accountId === acc.id && x.opportunityId === o.id && (x.status === "draft" || x.status === "awaiting_signature"));
  if (existing) return { subscription: existing, existing: true };
  const sc = (i.shareClassId ? o.shareClasses.find((c) => c.id === i.shareClassId) : undefined) ?? o.shareClasses[0];
  if (i.shareClassId && sc.id !== i.shareClassId) throw new PortalError(`Share class ${i.shareClassId} not found`);
  const inv = s.investors.find((x) => x.id === acc.investorId)!;
  const bank = acc.bankAccounts.find((b) => b.primary) ?? acc.bankAccounts[0];
  const seq = SUBSCRIPTION_STEPS[o.workflowKey];
  const sub: Subscription = {
    id: newId("sub"),
    accountId: acc.id,
    investorId: acc.investorId,
    opportunityId: o.id,
    shareClassId: sc.id,
    amount: i.amount ?? 0,
    currency: sc.currency,
    status: "draft",
    steps: {
      investmentDetails: { amount: i.amount, shareClassId: sc.id, currency: sc.currency },
      bankAccount: bank ? { bankAccountId: bank.id, iban: bank.iban, bankName: bank.bankName, holder: bank.holder } : undefined,
      sourceOfFunds: { originCountry: inv.country },
      signatories: (acc.kycSummary.holderNames.length ? acc.kycSummary.holderNames : [inv.name]).slice(0, acc.accountType === "joint" ? 2 : 1).map((name, k) => ({ name, email: k === 0 ? inv.email : "", username: k === 0 ? inv.username : undefined })),
    },
    currentStep: seq[0],
    createdBy: ctx.actor,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    expiresAt: o.closingDate && o.closingDate > today() ? o.closingDate : addDays(today(), 60),
    proposalId: i.proposalId,
    activity: [],
  };
  const onBehalf = isAdmin(ctx);
  sub.activity.push({ id: newId("act"), at: sub.createdAt, actor: ctx.actor, kind: "subscription.create", text: `${onBehalf ? "Prepared" : "Started"} the subscription`, note: i.note, onBehalfOfInvestor: onBehalf ? acc.investorId : undefined });
  s.subscriptions.push(sub);
  audit(ctx, "subscription.create", "subscription", sub.id, acc.investorId, `${onBehalf ? "Prepared" : "Started"} a subscription to ${o.shortName} from ${acc.number}${i.amount ? ` (${sc.currency} ${i.amount.toLocaleString("en-US")})` : ""}`, undefined, { href: subHref(sub) });
  return { subscription: sub, existing: false };
}

async function signedAgreementPdf(sub: Subscription, o: Opportunity, acc: InvestmentAccount, inv: Investor, signer: string, by: string, ref: string) {
  const sc = o.shareClasses.find((c) => c.id === sub.shareClassId);
  const bank = acc.bankAccounts.find((b) => b.id === sub.steps.bankAccount?.bankAccountId);
  const screening = sub.steps.professionalScreening as ProfessionalScreeningAnswers | undefined;
  const blocks: Block[] = [
    { kind: "title", text: "Subscription agreement" },
    { kind: "text", text: `${o.name} — ${sc?.name ?? sub.shareClassId}`, bold: true },
    { kind: "text", text: `Distributed by Nordhavn Private Bank · Fund manager: ${o.manager}`, color: "muted" },
    { kind: "space" },
    {
      kind: "kv",
      rows: [
        ["Subscriber", acc.name],
        ["Investment account", acc.number],
        ["Investor", `${inv.name} (${inv.clientNumber})`],
        ["Subscription amount", `${sub.currency} ${sub.amount.toLocaleString("en-US", { minimumFractionDigits: 2 })}`],
        ["Share class", sc?.name ?? sub.shareClassId],
        ["Management fee", sc ? `${(sc.managementFee * 100).toFixed(2)}% p.a.` : "—"],
        ["Source of funds", `${sourceOfFundsLabel(sub.steps.sourceOfFunds?.source)}${sub.steps.sourceOfFunds?.description ? ` — ${sub.steps.sourceOfFunds.description}` : ""}`],
        ["Paying bank account", bank ? `${bank.bankName}, ${bank.iban} (${bank.holder})` : "—"],
        ...(screening?.jurisdiction ? ([["Professional screening", `${screening.jurisdiction.toUpperCase()} · ${screening.investorType ?? "—"} · well-informed: ${screening.wellInformed ?? "—"}`]] as [string, string][]) : []),
      ],
    },
    { kind: "space" },
    { kind: "text", text: "Declarations", bold: true },
    { kind: "text", text: "The subscriber confirms that it has received and read the fund documentation, understands the risks of investing in private markets (including illiquidity and the possible loss of the entire investment), that the information provided is correct and complete, and that the funds originate from the declared source." },
    { kind: "space" },
    { kind: "text", text: "Fund documents acknowledged", bold: true },
    ...((sub.steps.documentsAcknowledged ?? []).map((a) => ({ kind: "text" as const, text: `• ${db().documents.find((d) => d.id === a.documentId)?.title ?? a.documentId} — ${a.at.slice(0, 10)}`, size: 9 }))),
    { kind: "space" },
    { kind: "rule" },
    { kind: "text", text: "Electronic signature", bold: true },
    { kind: "kv", rows: [["Signed by", signer], ["Signed at", `${sub.signedAt?.slice(0, 16).replace("T", " ")} UTC`], ["Signature reference", ref], ...(by !== signer ? ([["Executed via", by]] as [string, string][]) : [])] },
    { kind: "text", text: "Simulated e-signature (proof of concept). No legally binding document.", color: "muted", size: 8 },
  ];
  const bytes = await renderPdf(blocks, { title: `Subscription agreement — ${o.shortName}`, author: "Nordhavn Private Bank" });
  return storeBytesSync({ id: newId("fil"), name: `Subscription agreement ${o.shortName} ${acc.number}.pdf`, mediaType: PDF, text: blocks.map((b) => ("text" in b ? b.text : "rows" in b ? b.rows.map((r) => r.join(": ")).join("\n") : "")).filter(Boolean).join("\n"), textSource: "pdf_text", uploadedAt: nowIso(), uploadedBy: "system", purpose: "subscription", bytes });
}

// ---------- proposals / threads ----------

const proposalView = (p: Proposal) => ({
  ...p,
  createdByName: p.createdBy.type === "agent" ? `${displayName(db().investors.find((i) => i.id === p.investorId)?.advisor)} (prepared with AI)` : p.createdBy.name,
  items: p.items.map((it) => {
    const o = db().opportunities.find((x) => x.id === it.opportunityId);
    return { ...it, opportunity: o?.name ?? it.opportunityId, shortName: o?.shortName, status: o?.status, structure: o?.structure, assetClass: o?.assetClass, riskLevel: o?.riskLevel };
  }),
});

const investorSideUnread = (t: MessageThread) => t.unreadBy.some((u) => u !== "advisors");

function threadRow(ctx: Ctx, t: MessageThread) {
  const visible = isAdmin(ctx) ? t.messages : t.messages.filter((m) => !m.draft);
  const last = [...visible].reverse().find((m) => !m.draft) ?? visible.at(-1);
  return {
    id: t.id,
    investorId: t.investorId,
    accountId: t.accountId,
    account: t.accountId ? accountLabel(t.accountId) : undefined,
    subject: t.subject,
    status: t.status,
    messageCount: visible.filter((m) => !m.draft).length,
    lastMessage: last ? { from: last.fromName ?? displayName(last.from), fromRole: last.fromRole, preview: last.body.replace(/\s+/g, " ").slice(0, 140), at: last.at } : null,
    updatedAt: t.updatedAt,
    unreadForInvestor: investorSideUnread(t),
    unreadForAdvisors: t.unreadBy.includes("advisors"),
    unread: isAdmin(ctx) ? t.unreadBy.includes("advisors") : investorSideUnread(t),
    advisor: t.assignedTo ? displayName(t.assignedTo) : undefined,
  };
}

// =====================================================================
// Portfolio
// =====================================================================

def({
  name: "get_portfolio_summary",
  title: "Portfolio summary",
  category: "Portfolio",
  effect: "read",
  description:
    "An investor's portfolio at a glance: totals per currency and ≈ EUR (NAV, commitment, paid-in, unfunded, distributions, gain), portfolio TVPI/DPI/IRR, allocation by asset class / fund / currency / account, quarterly value history, one card per holding (closed-end: commitment, paid-in, unfunded, NAV, gain; evergreen: invested, units, NAV/unit, NAV), subscriptions pending admission, upcoming capital calls and distributions in the last 12 months. Investors get their own; advisors pass investorId. Optional accountId narrows it to one investment account.",
  input: z.object({ investorId: zInvestorId.optional(), accountId: zAccountId.optional() }),
  handler: (ctx, i) => {
    const s = db();
    const acc = i.accountId ? assertAccountAccess(ctx, i.accountId) : undefined;
    const investorId = acc?.investorId ?? resolveInvestorId(ctx, i.investorId)!;
    const inv = assertInvestorAccess(ctx, investorId);
    const holdings = s.holdings.filter((h) => h.investorId === investorId && h.status === "active" && (!acc || h.accountId === acc.id));
    const cards = holdings.map(holdingCard);
    const eur = (k: "nav" | "commitment" | "called" | "distributed" | "unfunded") => round2(holdings.reduce((a, h) => a + toEur(h[k], h.currency), 0));
    const totalsEur = { nav: eur("nav"), commitment: eur("commitment"), paidIn: eur("called"), distributed: eur("distributed"), unfunded: eur("unfunded"), gain: 0 };
    totalsEur.gain = round2(totalsEur.nav + totalsEur.distributed - totalsEur.paidIn);
    const holdingIds = new Set(holdings.map((h) => h.id));
    const txns = s.transactions.filter((t) => holdingIds.has(t.holdingId));
    const flows = txns.filter((t) => t.status === "paid" || t.status === "settled").map((t) => ({ date: t.date, amount: toEur(signedFlow(t), t.currency) }));
    if (totalsEur.nav > 0) flows.push({ date: today(), amount: totalsEur.nav });
    const irr = xirr(flows);
    const start = holdings.reduce((m, h) => (h.inceptionDate < m ? h.inceptionDate : m), today());
    const from = start < addDays(today(), -365 * 5) ? addDays(today(), -365 * 5) : start;
    const dates = holdings.length ? quarterEndsBetween(from, today()) : [];
    const perHolding = holdings.map((h) => ({ h, series: holdingSeries(h, dates) }));
    const valueHistory = dates.map((date, k) => ({
      date,
      valueEur: round2(perHolding.reduce((a, x) => a + toEur(x.series[k].value, x.h.currency), 0)),
      paidInEur: round2(perHolding.reduce((a, x) => a + toEur(x.series[k].paidIn, x.h.currency), 0)),
      distributedEur: round2(perHolding.reduce((a, x) => a + toEur(x.series[k].distributed, x.h.currency), 0)),
    }));
    const yearAgo = addDays(today(), -365);
    const ytdStart = `${today().slice(0, 4)}-01-01`;
    const upcoming = txns
      .filter((t) => t.type === "capital_call" && ["due", "scheduled", "overdue"].includes(t.status))
      .sort((a, b) => (a.dueDate ?? a.date).localeCompare(b.dueDate ?? b.date))
      .map((t) => ({ id: t.id, holdingId: t.holdingId, opportunity: opportunityName(t.opportunityId), account: accountLabel(t.accountId), amount: t.amount, currency: t.currency, dueDate: t.dueDate ?? t.date, status: t.status, noticeDocId: t.noticeDocId, description: t.description }));
    const pending = s.subscriptions
      .filter((x) => x.investorId === investorId && (!acc || x.accountId === acc.id) && ["draft", "awaiting_signature", "signed", "submitted_to_gp"].includes(x.status))
      .map((x) => ({ id: x.id, opportunityId: x.opportunityId, opportunity: opportunityName(x.opportunityId), account: accountLabel(x.accountId), amount: x.amount, currency: x.currency, status: x.status, href: subHref(x), updatedAt: x.updatedAt ?? x.createdAt }));
    const multipleCurrencies = new Set(holdings.map((h) => h.currency)).size > 1 || holdings.some((h) => h.currency !== "EUR");
    return {
      investor: { id: inv.id, name: inv.name, advisor: displayName(inv.advisor), riskProfile: inv.riskProfile },
      account: acc ? { id: acc.id, number: acc.number, name: acc.name } : null,
      asOf: holdings.reduce((m, h) => (h.valuationDate > m ? h.valuationDate : m), ""),
      holdingsCount: holdings.length,
      totals: portfolioTotals(holdings),
      totalsEur,
      approximate: multipleCurrencies,
      fx: { base: "EUR", rates: FX_TO_EUR, note: FX_AS_OF_LABEL },
      performance: {
        tvpi: totalsEur.paidIn > 0 ? round2((totalsEur.nav + totalsEur.distributed) / totalsEur.paidIn) : null,
        dpi: totalsEur.paidIn > 0 ? round2(totalsEur.distributed / totalsEur.paidIn) : null,
        irr: irr === null ? null : Math.round(irr * 10000) / 10000,
        distributionsLast12mEur: round2(txns.filter((t) => (t.type === "distribution" || t.type === "redemption") && t.date >= yearAgo && (t.status === "paid" || t.status === "settled")).reduce((a, t) => a + toEur(t.amount, t.currency), 0)),
        distributionsYtdEur: round2(txns.filter((t) => (t.type === "distribution" || t.type === "redemption") && t.date >= ytdStart && (t.status === "paid" || t.status === "settled")).reduce((a, t) => a + toEur(t.amount, t.currency), 0)),
        callsPaidYtdEur: round2(txns.filter((t) => (t.type === "capital_call" || t.type === "subscription") && t.date >= ytdStart && (t.status === "paid" || t.status === "settled")).reduce((a, t) => a + toEur(t.amount, t.currency), 0)),
      },
      allocation: {
        byAssetClass: allocation(cards, (c) => c.assetClass, (c) => toEur(c.nav, c.currency)),
        byFund: allocation(cards, (c) => c.shortName, (c) => toEur(c.nav, c.currency)),
        byCurrency: allocation(cards, (c) => c.currency, (c) => toEur(c.nav, c.currency)),
        byAccount: allocation(cards, (c) => c.account, (c) => toEur(c.nav, c.currency)),
        byStructure: allocation(cards, (c) => (c.structure === "evergreen" ? "Evergreen / semi-liquid" : "Closed-end"), (c) => toEur(c.nav, c.currency)),
      },
      valueHistory,
      holdings: cards,
      pendingSubscriptions: pending,
      upcomingCalls: upcoming,
    };
  },
});

def({
  name: "get_cash_flows",
  title: "Cash flows",
  category: "Portfolio",
  effect: "read",
  description:
    "An investor's cash flows from their own point of view: paid in (capital calls, subscriptions, fees) and received (distributions, redemptions), past and upcoming, with a signed amount (negative = paid in), status and notice document. Returns rows, a summary per currency (paid in, received, net, upcoming), totals per year (≈ EUR) and counts for filters. Filter by account, holding, opportunity, type, status, direction or date range. Investors get their own; advisors pass investorId.",
  input: z.object({
    investorId: zInvestorId.optional(),
    accountId: zAccountId.optional(),
    holdingId: zHoldingId.optional(),
    opportunityId: zOpportunityId.optional(),
    type: z.enum(["capital_call", "distribution", "subscription", "redemption", "fee", "equalization"]).optional(),
    status: z.enum(["scheduled", "due", "paid", "overdue", "settled"]).optional(),
    direction: z.enum(["in", "out"]).optional().describe("in = paid in by the investor (calls, subscriptions, fees); out = received by the investor (distributions, redemptions)"),
    from: z.string().optional().describe("YYYY-MM-DD"),
    to: z.string().optional().describe("YYYY-MM-DD"),
    limit: zLimit,
  }),
  handler: (ctx, i) => {
    const s = db();
    const acc = i.accountId ? assertAccountAccess(ctx, i.accountId) : undefined;
    const h = i.holdingId ? assertHoldingAccess(ctx, i.holdingId) : undefined;
    const investorId = h?.investorId ?? acc?.investorId ?? resolveInvestorId(ctx, i.investorId)!;
    assertInvestorAccess(ctx, investorId);
    const base = s.transactions.filter((t) => t.investorId === investorId && (!acc || t.accountId === acc.id) && (!h || t.holdingId === h.id) && (!i.opportunityId || t.opportunityId === i.opportunityId));
    const dirOf = (t: Transaction) => (t.type === "distribution" || t.type === "redemption" ? "out" : "in");
    const rows = base
      .filter((t) => (!i.type || t.type === i.type) && (!i.status || t.status === i.status) && (!i.direction || dirOf(t) === i.direction) && (!i.from || t.date >= i.from) && (!i.to || t.date <= i.to))
      .sort((a, b) => (b.dueDate ?? b.date).localeCompare(a.dueDate ?? a.date));
    const byCcy = new Map<string, { currency: string; paidIn: number; received: number; net: number; upcoming: number; overdue: number }>();
    for (const t of rows) {
      const x = byCcy.get(t.currency) ?? { currency: t.currency, paidIn: 0, received: 0, net: 0, upcoming: 0, overdue: 0 };
      const settled = t.status === "paid" || t.status === "settled";
      if (settled && dirOf(t) === "in") x.paidIn += t.amount;
      if (settled && dirOf(t) === "out") x.received += t.amount;
      if (!settled && dirOf(t) === "in") x.upcoming += t.amount;
      if (t.status === "overdue") x.overdue += t.amount;
      x.net = x.received - x.paidIn;
      byCcy.set(t.currency, x);
    }
    const years = new Map<string, { year: string; paidInEur: number; receivedEur: number }>();
    for (const t of rows.filter((x) => x.status === "paid" || x.status === "settled")) {
      const y = t.date.slice(0, 4);
      const x = years.get(y) ?? { year: y, paidInEur: 0, receivedEur: 0 };
      if (dirOf(t) === "in") x.paidInEur += toEur(t.amount, t.currency);
      else x.receivedEur += toEur(t.amount, t.currency);
      years.set(y, x);
    }
    const count = <K extends string>(f: (t: Transaction) => K) => base.reduce<Record<string, number>>((m, t) => ((m[f(t)] = (m[f(t)] ?? 0) + 1), m), {});
    return {
      investorId,
      summary: [...byCcy.values()].map((x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, typeof v === "number" ? round2(v) : v]))),
      byYear: [...years.values()].sort((a, b) => a.year.localeCompare(b.year)).map((y) => ({ year: y.year, paidInEur: round2(y.paidInEur), receivedEur: round2(y.receivedEur), netEur: round2(y.receivedEur - y.paidInEur) })),
      counts: { type: count((t) => t.type), status: count((t) => t.status), opportunity: count((t) => t.opportunityId) },
      total: rows.length,
      rows: rows.slice(0, i.limit ?? 500).map((t) => ({
        id: t.id,
        holdingId: t.holdingId,
        accountId: t.accountId,
        account: accountLabel(t.accountId),
        opportunityId: t.opportunityId,
        opportunity: opportunityName(t.opportunityId),
        type: t.type,
        direction: dirOf(t),
        date: t.date,
        dueDate: t.dueDate,
        amount: t.amount,
        signedAmount: signedFlow(t),
        currency: t.currency as Currency,
        status: t.status,
        noticeDocId: t.noticeDocId,
        description: t.description,
        number: t.number,
      })),
    };
  },
});

// Core tool, enhanced: value history, opportunity facts, redemptions and the originating subscription.
def({
  name: "get_holding",
  title: "Get holding",
  category: "Portfolio",
  effect: "read",
  description:
    "One holding with its opportunity (structure, asset class, manager, liquidity, dealing and notice period for evergreen funds), account, metrics (TVPI, DPI, RVPI, IRR, total return), gain, quarterly value history, NAV history, full transaction history, related documents (notices, reports, statements) with read state, redemption requests and the subscription it came from.",
  input: z.object({ holdingId: zHoldingId }),
  handler: (ctx, i) => {
    const h = assertHoldingAccess(ctx, i.holdingId);
    const s = db();
    const o = s.opportunities.find((x) => x.id === h.opportunityId);
    const dates = quarterEndsBetween(h.inceptionDate, today());
    const sub = h.subscriptionId ? s.subscriptions.find((x) => x.id === h.subscriptionId) : undefined;
    return {
      ...h,
      gain: gain(h),
      card: holdingCard(h),
      opportunity: o
        ? { id: o.id, name: o.name, shortName: o.shortName, structure: o.structure, assetClass: o.assetClass, manager: o.manager, currency: o.currency, vintage: o.vintage, geography: o.geography, liquidity: o.liquidity, dealingFrequency: o.dealingFrequency, noticePeriodDays: o.noticePeriodDays, riskLevel: o.riskLevel, targetReturn: o.targetReturn, navHistory: o.structure === "evergreen" ? o.navHistory : undefined, tagline: o.tagline }
        : null,
      shareClass: shareClassOf(h.opportunityId, h.shareClassId) ?? null,
      account: accountLabel(h.accountId),
      valueHistory: holdingSeries(h, dates),
      transactions: s.transactions.filter((t) => t.holdingId === h.id).sort((a, b) => a.date.localeCompare(b.date)),
      documents: s.documents.filter((d) => d.holdingId === h.id && canSeeDocument(ctx, d)).sort((a, b) => (b.date ?? b.uploadedAt).localeCompare(a.date ?? a.uploadedAt)).map((d) => docView(ctx, d)),
      redemptions: s.redemptions.filter((r) => r.holdingId === h.id).sort((a, b) => b.requestedAt.localeCompare(a.requestedAt)).map(redemptionView),
      subscription: sub ? { id: sub.id, amount: sub.amount, currency: sub.currency, signedAt: sub.signedAt, submittedAt: sub.submittedAt, gpReference: sub.gpReference, documents: s.documents.filter((d) => d.subscriptionId === sub.id && canSeeDocument(ctx, d)).map((d) => ({ id: d.id, title: d.title, fileId: d.fileId })) } : null,
    };
  },
});

// =====================================================================
// Next actions (home page; also handy for the Investor Copilot)
// =====================================================================

def({
  name: "get_next_actions",
  title: "What needs my attention",
  category: "Investors",
  effect: "read",
  description:
    "The investor's to-do list, most urgent first: onboarding to complete or change requests to answer, capital calls due or overdue, subscriptions to sign or continue, proposals to review, confirmations waiting, unread advisor messages and documents, expiring KYC. Each item has a title, detail, link (investor portal path), due date and amount where relevant. Investors get their own; advisors pass investorId.",
  input: z.object({ investorId: zInvestorId.optional() }),
  handler: (ctx, i) => {
    const s = db();
    const investorId = resolveInvestorId(ctx, i.investorId)!;
    const inv = assertInvestorAccess(ctx, investorId);
    type Item = { kind: string; priority: number; title: string; detail: string; href: string; dueDate?: string; amount?: number; currency?: string; refId?: string };
    const items: Item[] = [];
    const t0 = today();
    for (const a of s.accounts.filter((x) => x.investorId === investorId)) {
      const total = a.onboarding.sequence.length || 1;
      const done = a.onboarding.completedStepIds.filter((x) => a.onboarding.sequence.includes(x)).length;
      const next = a.onboarding.sequence.find((x) => !a.onboarding.completedStepIds.includes(x)) ?? a.onboarding.sequence.at(-1) ?? "account-type";
      if (a.status === "changes_requested") {
        const open = a.onboarding.changeRequests.filter((c) => !c.resolvedAt);
        items.push({ kind: "onboarding_changes", priority: 1, title: `Changes requested for ${a.name} (${a.number})`, detail: open.map((c) => c.message).join(" · ").slice(0, 280) || "The reviewer asked for changes to your account setup.", href: `/accounts/${a.id}/onboarding/${(open[0]?.fields?.[0] ?? next).split(".")[0]}`, refId: a.id });
      } else if (a.status === "draft" || a.status === "onboarding") {
        items.push({ kind: "onboarding", priority: 3, title: `Complete your account setup for ${a.name}`, detail: `${Math.round((done / total) * 100)}% done — ${total - done} step${total - done === 1 ? "" : "s"} left${a.onboarding.prefill?.status === "ready" ? " · suggestions from your documents are ready" : ""}.`, href: `/accounts/${a.id}/onboarding/${next}`, refId: a.id });
      } else if (a.status === "submitted") {
        items.push({ kind: "onboarding_submitted", priority: 8, title: `${a.name} is being reviewed`, detail: `Submitted ${a.onboarding.submittedAt ? longDate(a.onboarding.submittedAt.slice(0, 10)) : ""} — nothing to do; we will notify you when it is approved.`, href: `/settings/accounts/${a.id}`, refId: a.id });
      }
      if (a.kycExpiresAt && a.status === "approved" && daysBetween(t0, a.kycExpiresAt) <= 60) {
        items.push({ kind: "kyc_expiring", priority: 4, title: `Identity documents for ${a.number} ${a.kycExpiresAt < t0 ? "have expired" : "expire soon"}`, detail: `Valid until ${longDate(a.kycExpiresAt)}. Upload a new document under Settings.`, href: `/settings/accounts/${a.id}?tab=documents`, dueDate: a.kycExpiresAt, refId: a.id });
      }
    }
    for (const t of s.transactions.filter((x) => x.investorId === investorId && x.type === "capital_call" && ["due", "overdue", "scheduled"].includes(x.status))) {
      const due = t.dueDate ?? t.date;
      const days = daysBetween(t0, due);
      if (days > 45) continue;
      items.push({
        kind: t.status === "overdue" ? "capital_call_overdue" : "capital_call",
        priority: t.status === "overdue" ? 0 : days <= 14 ? 2 : 5,
        title: `${t.status === "overdue" ? "Overdue" : "Capital call"}: ${opportunityName(t.opportunityId)}`,
        detail: `${t.currency} ${t.amount.toLocaleString("en-US")} ${t.status === "overdue" ? `was due ${longDate(due)}` : `due ${longDate(due)} (in ${days} day${days === 1 ? "" : "s"})`} · ${accountLabel(t.accountId)}`,
        href: `/portfolio/${t.holdingId}`,
        dueDate: due,
        amount: t.amount,
        currency: t.currency,
        refId: t.id,
      });
    }
    for (const x of s.subscriptions.filter((y) => y.investorId === investorId && (y.status === "awaiting_signature" || y.status === "draft"))) {
      const sign = x.status === "awaiting_signature";
      items.push({
        kind: sign ? "subscription_sign" : "subscription_draft",
        priority: sign ? 2 : 6,
        title: sign ? `Sign your subscription to ${opportunityName(x.opportunityId)}` : `Continue your subscription to ${opportunityName(x.opportunityId)}`,
        detail: `${x.currency} ${x.amount.toLocaleString("en-US")} from ${accountLabel(x.accountId)}${sign && !investorUsernames(investorId).includes(x.createdBy.id) ? ` · prepared by ${x.createdBy.name}` : ""}${x.expiresAt ? ` · before ${longDate(x.expiresAt)}` : ""}`,
        href: subHref(x),
        dueDate: x.expiresAt,
        amount: x.amount,
        currency: x.currency,
        refId: x.id,
      });
    }
    for (const p of s.proposals.filter((y) => y.investorId === investorId && (y.status === "sent" || y.status === "viewed"))) {
      items.push({ kind: "proposal", priority: 4, title: `Review the proposal “${p.title}”`, detail: `${p.items.length} investment${p.items.length === 1 ? "" : "s"} suggested by ${displayName(inv.advisor)}${p.status === "sent" ? " · new" : ""}`, href: `/opportunities?proposal=${p.id}`, refId: p.id });
    }
    const conf = s.approvals.filter((a) => a.status === "pending" && a.investorConfirmable && a.investorId === investorId);
    if (conf.length) items.push({ kind: "confirmations", priority: 2, title: `${conf.length} action${conf.length === 1 ? "" : "s"} waiting for your confirmation`, detail: conf.map((a) => a.title).join(" · ").slice(0, 200), href: "/confirmations" });
    for (const t of s.threads.filter((y) => y.investorId === investorId && investorSideUnread(y))) {
      const last = [...t.messages].reverse().find((m) => !m.draft);
      items.push({ kind: "message", priority: 5, title: `New message: ${t.subject}`, detail: last ? `${last.fromName ?? displayName(last.from)}: ${last.body.replace(/\s+/g, " ").slice(0, 120)}` : "", href: `/messages?thread=${t.id}`, refId: t.id });
    }
    const unreadDocs = s.documents.filter((d) => d.visibleToInvestor && d.category !== "data_room" && docOwner(d) === investorId && !readByInvestor(d, investorId));
    if (unreadDocs.length) items.push({ kind: "documents", priority: 7, title: `${unreadDocs.length} new document${unreadDocs.length === 1 ? "" : "s"}`, detail: unreadDocs.slice(0, 3).map((d) => d.title).join(" · "), href: "/documents?unread=1" });
    items.sort((a, b) => a.priority - b.priority || (a.dueDate ?? "9").localeCompare(b.dueDate ?? "9"));
    return {
      investorId,
      name: inv.name,
      firstName: inv.type === "person" ? inv.name.split(" ")[0] : inv.name,
      advisor: { username: inv.advisor, name: displayName(inv.advisor) },
      items,
      proposals: s.proposals.filter((y) => y.investorId === investorId && y.status !== "draft").sort((a, b) => (b.sentAt ?? b.createdAt).localeCompare(a.sentAt ?? a.createdAt)).map(proposalView),
    };
  },
});

// =====================================================================
// Subscriptions
// =====================================================================

def({
  name: "create_subscription_draft",
  title: "Start a subscription",
  category: "Subscriptions",
  effect: "draft",
  description:
    "Start a subscription (order) into an open opportunity from an investment account; returns the subscription with its wizard steps. If the account already has an unsigned subscription to the same opportunity, that one is returned (existing: true). Optional share class and amount (in the share class currency). Investors use their own accounts; advisors may prepare it on the investor's behalf (the investor then signs).",
  input: z.object({ accountId: zAccountId, opportunityId: zOpportunityId, shareClassId: z.string().optional(), amount: z.number().positive().optional(), proposalId: z.string().optional(), note: z.string().optional() }),
  handler: (ctx, i) => {
    const acc = assertAccountAccess(ctx, i.accountId);
    const o = opp(i.opportunityId);
    if (i.proposalId) assertProposalAccess(ctx, i.proposalId);
    const { subscription, existing } = createDraft(ctx, acc, o, i);
    return { ...subscriptionView(ctx, subscription), existing, href: subHref(subscription) };
  },
});

def({
  name: "get_subscription",
  title: "Get subscription",
  category: "Subscriptions",
  effect: "read",
  description:
    "One subscription with everything the wizard needs: the GP workflow's step sequence with completeness and problems per step, the opportunity (share classes, minimums), the account (bank accounts, investor category), fund documents to acknowledge, warnings (account not approved, eligibility, closing date), the signed agreement once signed and the GP exchange status.",
  input: z.object({ subscriptionId: z.string().describe("Subscription id (sub_…)") }),
  handler: (ctx, i) => subscriptionView(ctx, assertSubscriptionAccess(ctx, i.subscriptionId)),
});

const zSteps = z
  .object({
    investmentDetails: z.object({ amount: z.number().positive().optional(), shareClassId: z.string().optional() }).optional(),
    sourceOfFunds: z.object({ source: z.string().optional(), description: z.string().optional(), originCountry: z.string().optional() }).optional(),
    bankAccount: z.object({ bankAccountId: z.string() }).optional(),
    professionalScreening: z
      .object({
        jurisdiction: z.enum(["eea", "switzerland", "uk", "other"]).optional(),
        country: z.string().optional(),
        investorType: z.string().optional(),
        criteria: z.array(z.string()).optional(),
        income: z.number().optional(),
        wellInformed: z.string().optional(),
        acceptsLossOfProtections: z.boolean().optional(),
      })
      .optional(),
    acknowledgeDocumentIds: z.array(z.string()).optional().describe("Fund document ids (doc_…) the investor confirms having read; [\"all\"] acknowledges every fund document"),
    declarations: z.object({ detailsConfirmed: z.boolean().optional(), riskWarningAccepted: z.boolean().optional(), termsAccepted: z.boolean().optional() }).optional(),
    signatories: z.array(z.object({ name: z.string(), email: z.string() })).optional(),
  })
  .partial();

def({
  name: "update_subscription",
  title: "Update subscription (wizard step)",
  category: "Subscriptions",
  effect: "draft",
  description:
    "Save answers of an unsigned subscription's wizard steps: investment details (amount, share class), source of funds, paying bank account (id from the account's bank accounts), professional screening (isquared-aut), acknowledged fund documents, summary declarations and signatories. `currentStep` remembers where the wizard is. `submitForSignature: true` validates every step and moves it to awaiting_signature (advisors use this after preparing it so the investor can sign). Changing a subscription that awaits signature moves it back to draft.",
  input: z.object({ subscriptionId: z.string(), steps: zSteps.optional(), currentStep: z.string().optional(), submitForSignature: z.boolean().optional() }),
  handler: (ctx, i) => {
    const sub = assertSubscriptionAccess(ctx, i.subscriptionId);
    if (sub.status !== "draft" && sub.status !== "awaiting_signature") throw new PortalError(`The subscription is ${sub.status.replace(/_/g, " ")} and can no longer be changed`);
    const o = opp(sub.opportunityId);
    const acc = db().accounts.find((a) => a.id === sub.accountId)!;
    const st = i.steps ?? {};
    const before = JSON.stringify({ amount: sub.amount, shareClassId: sub.shareClassId, steps: sub.steps });
    if (st.investmentDetails) {
      const sc = st.investmentDetails.shareClassId ? o.shareClasses.find((c) => c.id === st.investmentDetails!.shareClassId) : o.shareClasses.find((c) => c.id === sub.shareClassId);
      if (!sc) throw new PortalError(`Share class ${st.investmentDetails.shareClassId} not found`);
      sub.shareClassId = sc.id;
      sub.currency = sc.currency;
      if (st.investmentDetails.amount !== undefined) sub.amount = round2(st.investmentDetails.amount);
      sub.steps.investmentDetails = { ...sub.steps.investmentDetails, amount: sub.amount || undefined, shareClassId: sc.id, currency: sc.currency };
    }
    if (st.sourceOfFunds) sub.steps.sourceOfFunds = { ...sub.steps.sourceOfFunds, ...st.sourceOfFunds };
    if (st.bankAccount) {
      const b = acc.bankAccounts.find((x) => x.id === st.bankAccount!.bankAccountId);
      if (!b) throw new PortalError(`Bank account ${st.bankAccount.bankAccountId} not found on ${acc.number}`);
      sub.steps.bankAccount = { bankAccountId: b.id, iban: b.iban, bankName: b.bankName, holder: b.holder };
    }
    if (st.professionalScreening) sub.steps.professionalScreening = { ...(sub.steps.professionalScreening ?? {}), ...st.professionalScreening };
    if (st.acknowledgeDocumentIds) {
      const ids = st.acknowledgeDocumentIds.includes("all") ? o.documents : st.acknowledgeDocumentIds;
      const unknown = ids.filter((d) => !o.documents.includes(d));
      if (unknown.length) throw new PortalError(`Not a fund document of ${o.shortName}: ${unknown.join(", ")}`);
      const acks = [...(sub.steps.documentsAcknowledged ?? [])];
      for (const d of ids) if (!acks.some((a) => a.documentId === d)) acks.push({ documentId: d, at: nowIso() });
      sub.steps.documentsAcknowledged = acks;
    }
    if (st.declarations) sub.steps.declarations = { ...(sub.steps.declarations ?? {}), ...Object.fromEntries(Object.entries(st.declarations).filter(([, v]) => v !== undefined)) } as Record<string, boolean>;
    if (st.signatories) sub.steps.signatories = st.signatories.map((x) => ({ ...x }));
    if (i.currentStep) sub.currentStep = i.currentStep;
    const changed = JSON.stringify({ amount: sub.amount, shareClassId: sub.shareClassId, steps: sub.steps }) !== before;
    if (changed) {
      sub.updatedAt = nowIso();
      if (sub.status === "awaiting_signature" && !i.submitForSignature && (st.investmentDetails || st.bankAccount || st.sourceOfFunds)) {
        sub.status = "draft";
        sub.activity.push({ id: newId("act"), at: nowIso(), actor: ctx.actor, kind: "subscription.reopen", text: "Changed the subscription — it needs to be confirmed again before signing", onBehalfOfInvestor: isAdmin(ctx) ? sub.investorId : undefined });
      }
    }
    if (i.submitForSignature) {
      const missing = readyForSignature(sub, o, acc);
      if (missing.length) throw new PortalError(`The subscription is not complete: ${missing.join("; ")}`);
      const wasAwaiting = sub.status === "awaiting_signature";
      sub.status = "awaiting_signature";
      sub.currentStep = "signature";
      sub.updatedAt = nowIso();
      if (!wasAwaiting) {
        sub.activity.push({ id: newId("act"), at: nowIso(), actor: ctx.actor, kind: "subscription.ready", text: "Confirmed the subscription summary — ready for signature", onBehalfOfInvestor: isAdmin(ctx) ? sub.investorId : undefined });
        audit(ctx, "subscription.ready", "subscription", sub.id, sub.investorId, `Subscription to ${o.shortName} (${sub.currency} ${sub.amount.toLocaleString("en-US")}) is ready for signature`, undefined, { href: subHref(sub) });
        if (isAdmin(ctx)) {
          sendToInvestor(ctx, sub.investorId, {
            subject: `Please sign your subscription to ${o.name}`,
            body: `Your advisor has prepared a subscription of ${sub.currency} ${sub.amount.toLocaleString("en-US")} to ${o.name} from ${acc.name} (${acc.number}). Please review and sign it in the Nordhavn Investor Portal.`,
            kind: "subscription_update",
            link: subHref(sub),
            refId: sub.id,
            notify: { type: "SUBSCRIPTION_UPDATE", title: `Subscription to ${o.shortName} is ready for your signature`, href: subHref(sub) },
          });
        }
      }
    } else if (changed) {
      audit(ctx, "subscription.update", "subscription", sub.id, sub.investorId, `Updated the subscription to ${o.shortName}`, undefined, { feed: false, href: subHref(sub) });
    }
    return subscriptionView(ctx, sub);
  },
});

/** The typed e-signature must be one of the subscription's signatories (case and spacing ignored); never overwritten by it. */
function matchSignatory(sub: Subscription, signatureName: string) {
  const s = db();
  const acc = s.accounts.find((a) => a.id === sub.accountId);
  const inv = s.investors.find((x) => x.id === sub.investorId);
  const sigList = sub.steps.signatories?.length ? sub.steps.signatories : [{ name: acc?.kycSummary.holderNames[0] ?? inv?.name ?? "", email: inv?.email ?? "" }];
  const norm = (x: string) => x.normalize("NFKC").toLowerCase().replace(/[.,]/g, " ").replace(/\s+/g, " ").trim();
  const signerIdx = sigList.findIndex((x) => x.name && norm(x.name) === norm(signatureName));
  if (signerIdx < 0) throw new PortalError(`The typed name “${signatureName}” does not match the signatory. Type the full name exactly as shown: ${sigList.map((x) => x.name).join(" or ")}.`);
  return { sigList, signerIdx };
}

def({
  name: "sign_subscription",
  title: "Sign subscription and submit to the GP",
  category: "Subscriptions",
  effect: "commit",
  description:
    "Sign a complete subscription with a (simulated) electronic signature and submit it to the GP: creates the signed subscription agreement PDF, a GP exchange entry (subscription), notifies the advisors and the investor, and triggers the subscription check. Requires an approved account and an open opportunity. `signatureName` is the signer's full name as typed; `acceptTerms` must be true. Investors sign their own; an advisor may sign on the investor's behalf (recorded as such). Agents and the Investor Copilot only prepare it — it becomes a confirmation card.",
  input: z.object({ subscriptionId: z.string(), signatureName: z.string().min(2).describe("Full name typed as the electronic signature"), acceptTerms: z.literal(true) }),
  describe: (i, ctx) => {
    const sub = assertSubscriptionAccess(ctx, i.subscriptionId);
    matchSignatory(sub, i.signatureName);
    const o = opp(sub.opportunityId);
    return { title: `Sign and submit the subscription to ${o.shortName}`, summary: `${sub.currency} ${sub.amount.toLocaleString("en-US")} into ${o.name} from ${accountLabel(sub.accountId)}, signed as “${i.signatureName}”. The signed agreement is sent to the GP.`, investorId: sub.investorId };
  },
  handler: async (ctx, i) => {
    const s = db();
    const sub = assertSubscriptionAccess(ctx, i.subscriptionId);
    if (sub.status !== "draft" && sub.status !== "awaiting_signature") throw new PortalError(`The subscription is already ${sub.status.replace(/_/g, " ")}`);
    const o = opp(sub.opportunityId);
    const acc = s.accounts.find((a) => a.id === sub.accountId)!;
    const inv = s.investors.find((x) => x.id === sub.investorId)!;
    if (acc.status !== "approved") throw new PortalError(`The account ${acc.number} must be approved before you can sign (it is ${acc.status.replace(/_/g, " ")})`);
    if (o.status !== "open") throw new PortalError(`${o.name} is not open for subscriptions`);
    const missing = readyForSignature(sub, o, acc);
    if (missing.length) throw new PortalError(`The subscription is not complete: ${missing.join("; ")}`);
    const { sigList, signerIdx } = matchSignatory(sub, i.signatureName);
    const at = nowIso();
    const by = ctx.actor.name + (isAdmin(ctx) ? " (advisor, on behalf of the investor)" : "");
    sub.signedAt = at;
    sub.signedBy = actorUsername(ctx);
    const ref = signatureRef(sub.id, at);
    const sigs = sigList.map((x) => ({ ...x }));
    sigs[signerIdx] = { ...sigs[signerIdx], signedAt: at, username: actorUsername(ctx) };
    sub.steps.signatories = sigs;
    const signedName = sigs[signerIdx].name;
    sub.status = "submitted_to_gp";
    sub.submittedAt = at;
    sub.currentStep = "signature";
    sub.updatedAt = at;
    sub.gpReference = `SUB-${o.shortName.split(" ")[0].toUpperCase()}-${String(Math.floor(1000 + Math.random() * 9000))}`;
    const auto = settings().gpSimulator.autoAcknowledge;
    sub.gpStatus = auto ? "acknowledged" : "sent";
    const file = await signedAgreementPdf(sub, o, acc, inv, signedName, by, ref);
    const doc: PortalDocument = {
      id: newId("doc"),
      title: `Subscription agreement — ${o.shortName} (${acc.number})`,
      category: "subscription",
      investorId: inv.id,
      accountId: acc.id,
      opportunityId: o.id,
      subscriptionId: sub.id,
      fileId: file.id,
      uploadedBy: "system",
      uploadedAt: at,
      date: at.slice(0, 10),
      readBy: [actorUsername(ctx)],
      visibleToInvestor: true,
    };
    s.documents.push(doc);
    const gpx: GpExchange = {
      id: newId("gpx"),
      kind: "subscription",
      refId: sub.id,
      investorId: inv.id,
      opportunityId: o.id,
      payloadSummary: `Subscription ${acc.number} → ${o.shortName}, ${sub.currency} ${sub.amount.toLocaleString("en-US")} (${shareClassOf(o.id, sub.shareClassId)?.name ?? sub.shareClassId}), signed ${at.slice(0, 10)}`,
      status: sub.gpStatus,
      sentAt: at,
      respondedAt: auto ? at : undefined,
      response: auto ? "Received — under review by Investor Services." : undefined,
      gpReference: sub.gpReference,
      direction: "outbound",
    };
    s.gpExchanges.push(gpx);
    const onBehalf = isAdmin(ctx) ? inv.id : undefined;
    sub.activity.push({ id: newId("act"), at, actor: ctx.actor, kind: "subscription.sign", text: `Signed electronically as “${signedName}” (${ref})`, onBehalfOfInvestor: onBehalf });
    sub.activity.push({ id: newId("act"), at, actor: ctx.actor, kind: "subscription.submit", text: `Submitted to the GP (${sub.gpReference})`, onBehalfOfInvestor: onBehalf });
    audit(ctx, "subscription.sign", "subscription", sub.id, inv.id, `Signed the subscription to ${o.shortName} (${sub.currency} ${sub.amount.toLocaleString("en-US")}) from ${acc.number}`, undefined, { href: subHref(sub) });
    audit(ctx, "subscription.submit", "subscription", sub.id, inv.id, `Submitted the subscription to ${o.shortName} to the GP (${sub.gpReference})`, undefined, { href: subHref(sub) });
    if (sub.proposalId) {
      const p = s.proposals.find((x) => x.id === sub.proposalId);
      if (p && p.status !== "accepted") {
        p.status = "accepted";
        p.decidedAt = at;
      }
    }
    notifyAdmins("SUBSCRIPTION_UPDATE", `${inv.name} signed the subscription to ${o.shortName} (${sub.currency} ${sub.amount.toLocaleString("en-US")})`, `/admin/subscriptions/${sub.id}`, { investorId: inv.id });
    sendToInvestor(ctx, inv.id, {
      subject: `Subscription to ${o.name} submitted`,
      body: `Thank you. Your subscription of ${sub.currency} ${sub.amount.toLocaleString("en-US")} to ${o.name} from ${acc.name} (${acc.number}) has been signed and submitted to the fund (reference ${sub.gpReference}). We will let you know when it has been accepted. The signed agreement is in your documents.`,
      kind: "subscription_update",
      link: subHref(sub),
      refId: sub.id,
      notify: { type: "SUBSCRIPTION_UPDATE", title: `Your subscription to ${o.shortName} was submitted to the GP`, href: subHref(sub) },
    });
    return { ...subscriptionView(ctx, sub), signatureReference: ref, documentId: doc.id };
  },
  after: (ctx, i) => {
    const sub = db().subscriptions.find((x) => x.id === i.subscriptionId);
    if (!sub) return;
    return startAutomation({
      setting: "precheckOnSubmit",
      agentId: "subscription-check",
      task: `A subscription was just signed and submitted to the GP: ${sub.id} (${opportunityName(sub.opportunityId)}, ${sub.currency} ${sub.amount.toLocaleString("en-US")}, account ${accountLabel(sub.accountId)}). Check it and write the subscription check note for the advisor.`,
      actor: ctx.actor,
      trigger: { kind: "subscription_submitted", refId: sub.id, label: opportunityName(sub.opportunityId) },
      runAs: "system",
      investorId: sub.investorId,
    });
  },
});

def({
  name: "cancel_subscription",
  title: "Cancel subscription",
  category: "Subscriptions",
  effect: "commit",
  description: "Cancel a subscription that has not been submitted to the GP yet (draft, awaiting signature or signed), with an optional reason. Investors cancel their own; advisors on the investor's behalf.",
  input: z.object({ subscriptionId: z.string(), reason: z.string().optional() }),
  describe: (i, ctx) => {
    const sub = assertSubscriptionAccess(ctx, i.subscriptionId);
    return { title: `Cancel the subscription to ${opportunityName(sub.opportunityId)}`, summary: `${sub.currency} ${sub.amount.toLocaleString("en-US")} from ${accountLabel(sub.accountId)} (${sub.status.replace(/_/g, " ")})${i.reason ? ` — ${i.reason}` : ""}`, investorId: sub.investorId };
  },
  handler: (ctx, i) => {
    const sub = assertSubscriptionAccess(ctx, i.subscriptionId);
    if (!["draft", "awaiting_signature", "signed"].includes(sub.status)) throw new PortalError(`A subscription that is ${sub.status.replace(/_/g, " ")} cannot be cancelled here — contact your advisor`);
    sub.status = "cancelled";
    sub.cancelledReason = i.reason;
    sub.updatedAt = nowIso();
    sub.activity.push({ id: newId("act"), at: nowIso(), actor: ctx.actor, kind: "subscription.cancel", text: "Cancelled the subscription", note: i.reason, onBehalfOfInvestor: isAdmin(ctx) ? sub.investorId : undefined });
    audit(ctx, "subscription.cancel", "subscription", sub.id, sub.investorId, `Cancelled the subscription to ${opportunityName(sub.opportunityId)}${i.reason ? `: ${i.reason}` : ""}`);
    if (!isAdmin(ctx)) notifyAdmins("SUBSCRIPTION_UPDATE", `${db().investors.find((x) => x.id === sub.investorId)?.name} cancelled the subscription to ${opportunityName(sub.opportunityId)}`, `/admin/subscriptions/${sub.id}`, { investorId: sub.investorId });
    else notifyInvestor(sub.investorId, "SUBSCRIPTION_UPDATE", `Your subscription to ${opportunityName(sub.opportunityId)} was cancelled by your advisor`, "/opportunities?tab=subscriptions", i.reason);
    return subscriptionView(ctx, sub);
  },
});

// =====================================================================
// Redemptions (evergreen)
// =====================================================================

function nextDealingDate(o: Opportunity): string {
  const earliest = addDays(today(), o.noticePeriodDays ?? 30);
  let q = quarterEnd(earliest);
  if (q < earliest) q = quarterEnd(addDays(q, 1));
  return q;
}

const redemptionView = (r: RedemptionRequest) => {
  const h = db().holdings.find((x) => x.id === r.holdingId);
  const o = db().opportunities.find((x) => x.id === r.opportunityId);
  const nav = o?.navHistory.at(-1)?.nav ?? null;
  return { ...r, opportunity: o?.name ?? r.opportunityId, account: accountLabel(r.accountId), navPerUnit: nav, estimatedValue: nav && r.units ? round2(r.units * nav) : (r.amount ?? null), holdingUnits: h?.units ?? null };
};

def({
  name: "create_redemption_draft",
  title: "Prepare a redemption request",
  category: "Portfolio",
  effect: "draft",
  description:
    "Prepare a redemption request (draft) for an evergreen / semi-liquid holding: give units, or an amount converted to units at the latest NAV per unit. The dealing date is the next quarter end after the fund's notice period. Returns the draft with an estimated value; submit it with submit_redemption.",
  input: z.object({ holdingId: zHoldingId, units: z.number().positive().optional(), amount: z.number().positive().optional(), reason: z.string().optional() }),
  handler: (ctx, i) => {
    const h = assertHoldingAccess(ctx, i.holdingId);
    const o = opp(h.opportunityId);
    if (o.structure !== "evergreen") throw new PortalError(`${o.name} is a closed-end fund — redemptions are not possible; capital is returned through distributions`);
    if (h.status !== "active") throw new PortalError("This holding is no longer active");
    const nav = o.navHistory.at(-1)?.nav;
    if (!nav) throw new PortalError("No NAV per unit available yet");
    if (!i.units && !i.amount) throw new PortalError("Give the number of units or an amount to redeem");
    const units = round2(i.units ?? (i.amount as number) / nav);
    const pendingUnits = db().redemptions.filter((r) => r.holdingId === h.id && (r.status === "draft" || r.status === "submitted" || r.status === "accepted")).reduce((a, r) => a + (r.units ?? 0), 0);
    if (units > round2(h.units - pendingUnits) + 0.001) throw new PortalError(`You can redeem at most ${round2(h.units - pendingUnits).toLocaleString("en-US")} units${pendingUnits ? ` (${round2(pendingUnits)} units are already in pending requests)` : ""}`);
    const r: RedemptionRequest = {
      id: newId("red"),
      holdingId: h.id,
      accountId: h.accountId,
      investorId: h.investorId,
      opportunityId: o.id,
      units,
      amount: i.amount ? round2(i.amount) : undefined,
      currency: h.currency,
      status: "draft",
      requestedAt: nowIso(),
      dealingDate: nextDealingDate(o),
      requestedBy: ctx.actor,
      reason: i.reason,
    };
    db().redemptions.push(r);
    audit(ctx, "redemption.create", "redemption", r.id, h.investorId, `Prepared a redemption of ${units.toLocaleString("en-US")} units of ${o.shortName}`, undefined, { feed: false, href: `/portfolio/${h.id}` });
    return redemptionView(r);
  },
});

def({
  name: "submit_redemption",
  title: "Submit redemption request",
  category: "Portfolio",
  effect: "commit",
  description: "Submit a drafted redemption request to the GP for the next dealing date (creates a GP exchange entry, notifies the advisors and the investor). Investors submit their own; advisors on the investor's behalf.",
  input: z.object({ redemptionId: z.string().describe("Redemption request id (red_…)") }),
  describe: (i, ctx) => {
    const r = assertRedemptionAccess(ctx, i.redemptionId);
    const v = redemptionView(r);
    return { title: `Submit redemption from ${v.opportunity}`, summary: `${r.units?.toLocaleString("en-US")} units (≈ ${r.currency} ${(v.estimatedValue ?? 0).toLocaleString("en-US")}) from ${v.account} for dealing date ${r.dealingDate}`, investorId: r.investorId };
  },
  handler: (ctx, i) => {
    const r = assertRedemptionAccess(ctx, i.redemptionId);
    if (r.status !== "draft") throw new PortalError(`The redemption request is already ${r.status}`);
    const o = opp(r.opportunityId);
    r.status = "submitted";
    r.requestedAt = nowIso();
    r.gpReference = `RED-${String(Math.floor(1000 + Math.random() * 9000))}`;
    const auto = settings().gpSimulator.autoAcknowledge;
    db().gpExchanges.push({ id: newId("gpx"), kind: "redemption", refId: r.id, investorId: r.investorId, opportunityId: r.opportunityId, payloadSummary: `Redemption of ${r.units} units of ${o.shortName} from ${accountLabel(r.accountId)} for dealing date ${r.dealingDate}`, status: auto ? "acknowledged" : "sent", sentAt: r.requestedAt, respondedAt: auto ? r.requestedAt : undefined, response: auto ? `Received for dealing date ${r.dealingDate}.` : undefined, gpReference: r.gpReference, direction: "outbound" });
    audit(ctx, "redemption.submit", "redemption", r.id, r.investorId, `Requested redemption of ${r.units?.toLocaleString("en-US")} units of ${o.shortName} for dealing date ${r.dealingDate}`, undefined, { href: `/portfolio/${r.holdingId}` });
    const name = db().investors.find((x) => x.id === r.investorId)?.name;
    notifyAdmins("REDEMPTION_UPDATE", `${name} requested a redemption from ${o.shortName} (${r.units} units)`, `/admin/investors/${r.investorId}`, { investorId: r.investorId });
    sendToInvestor(ctx, r.investorId, {
      subject: `Redemption request received — ${o.name}`,
      body: `Your request to redeem ${r.units?.toLocaleString("en-US")} units of ${o.name} has been sent to the fund for the dealing date ${longDate(r.dealingDate)} (reference ${r.gpReference}). The final amount is based on the NAV per unit at the dealing date.`,
      kind: "notification",
      link: `/portfolio/${r.holdingId}`,
      refId: r.id,
      notify: { type: "REDEMPTION_UPDATE", title: `Redemption request for ${o.shortName} submitted`, href: `/portfolio/${r.holdingId}` },
    });
    return redemptionView(r);
  },
});

def({
  name: "cancel_redemption",
  title: "Cancel redemption request",
  category: "Portfolio",
  effect: "draft",
  description: "Cancel a redemption request that is still a draft or submitted (not yet accepted by the GP).",
  input: z.object({ redemptionId: z.string(), reason: z.string().optional() }),
  handler: (ctx, i) => {
    const r = assertRedemptionAccess(ctx, i.redemptionId);
    if (r.status !== "draft" && r.status !== "submitted") throw new PortalError(`A redemption that is ${r.status} cannot be cancelled`);
    const wasSubmitted = r.status === "submitted";
    r.status = "cancelled";
    audit(ctx, "redemption.cancel", "redemption", r.id, r.investorId, `Cancelled the redemption request from ${opportunityName(r.opportunityId)}${i.reason ? `: ${i.reason}` : ""}`, undefined, { feed: wasSubmitted });
    if (wasSubmitted) {
      const g = db().gpExchanges.filter((x) => x.refId === r.id).at(-1);
      if (g) g.response = `${g.response ? `${g.response} ` : ""}Cancelled by the investor.`;
      notifyAdmins("REDEMPTION_UPDATE", `Redemption request from ${opportunityName(r.opportunityId)} was cancelled`, `/admin/investors/${r.investorId}`, { investorId: r.investorId });
    }
    return redemptionView(r);
  },
});

def({
  name: "list_redemptions",
  title: "List redemption requests",
  category: "Portfolio",
  effect: "read",
  description: "Redemption requests of evergreen holdings (draft, submitted, accepted, paid, cancelled) with units, estimated value at the latest NAV, dealing date and GP reference. Investors see their own; advisors may filter by investor.",
  input: z.object({ investorId: zInvestorId.optional(), holdingId: zHoldingId.optional(), status: z.enum(["draft", "submitted", "accepted", "paid", "cancelled"]).optional(), limit: zLimit }),
  handler: (ctx, i) =>
    filterByScope(ctx, db().redemptions)
      .filter((r) => (!i.investorId || r.investorId === i.investorId) && (!i.holdingId || r.holdingId === i.holdingId) && (!i.status || r.status === i.status))
      .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt))
      .slice(0, i.limit ?? 200)
      .map(redemptionView),
});

// =====================================================================
// Documents
// =====================================================================

// Core tool, enhanced: investor read state, unread filter, AI summary and account label.
def({
  name: "list_documents",
  title: "List documents",
  category: "Documents",
  effect: "read",
  description:
    "Documents: capital call and distribution notices, quarterly and annual reports, account statements, tax documents, KYC documents, subscription documents and data rooms, with read state (read by the investor) and AI summary. Investors see only their own (and published data rooms). Filter by investor, account, holding, opportunity, category, text or unreadOnly.",
  input: z.object({
    investorId: zInvestorId.optional(),
    accountId: zAccountId.optional(),
    holdingId: zHoldingId.optional(),
    opportunityId: zOpportunityId.optional(),
    category: z.string().optional().describe("kyc, subscription, capital_call_notice, distribution_notice, quarterly_report, annual_report, account_statement, tax, data_room, side_letter, proposal, brief, other"),
    q: z.string().optional(),
    unreadOnly: z.boolean().optional(),
    excludeDataRoom: z.boolean().optional().describe("Leave out opportunity data-room documents"),
    limit: zLimit,
  }),
  handler: (ctx, i) => {
    const s = db();
    if (i.investorId) assertInvestorAccess(ctx, i.investorId);
    const accountId = i.accountId ? assertAccountAccess(ctx, i.accountId).id : undefined;
    const q = i.q?.toLowerCase();
    return s.documents
      .filter((d) => canSeeDocument(ctx, d))
      .filter((d) => {
        const owner = docOwner(d);
        return (
          (!i.investorId || owner === i.investorId) &&
          (!accountId || d.accountId === accountId) &&
          (!i.holdingId || d.holdingId === i.holdingId) &&
          (!i.opportunityId || d.opportunityId === i.opportunityId) &&
          (!i.category || d.category === i.category) &&
          (!i.excludeDataRoom || d.category !== "data_room") &&
          (!q || d.title.toLowerCase().includes(q) || (d.opportunityId ? opportunityName(d.opportunityId).toLowerCase().includes(q) : false)) &&
          (!i.unreadOnly || (owner ? !readByInvestor(d, owner) : false))
        );
      })
      .sort((a, b) => (b.date ?? b.uploadedAt).localeCompare(a.date ?? a.uploadedAt))
      .slice(0, i.limit ?? 300)
      .map((d) => docView(ctx, d));
  },
});

def({
  name: "mark_documents_read",
  title: "Mark documents as read",
  category: "Documents",
  effect: "draft",
  audience: "user",
  description: "Mark several documents (or all of the investor's unread documents) as read by the signed-in person.",
  input: z.object({ documentIds: z.array(z.string()).optional(), all: z.boolean().optional(), investorId: zInvestorId.optional() }),
  handler: (ctx, i) => {
    const me = ctx.actor.id;
    let docs: PortalDocument[];
    if (i.all) {
      const investorId = resolveInvestorId(ctx, i.investorId)!;
      assertInvestorAccess(ctx, investorId);
      docs = db().documents.filter((d) => canSeeDocument(ctx, d) && d.category !== "data_room" && docOwner(d) === investorId);
    } else docs = (i.documentIds ?? []).map((id) => assertDocumentAccess(ctx, id));
    let n = 0;
    for (const d of docs) {
      if (!d.readBy.includes(me)) {
        d.readBy.push(me);
        n++;
      }
    }
    return { updated: n };
  },
});

def({
  name: "upload_document",
  title: "Upload document",
  category: "Documents",
  effect: "draft",
  description:
    "Create documents from uploaded files (POST /api/files first → file ids): e.g. a new passport or proof of address for an account, a signed form, or an attachment for a message. Set category (default other; kyc when kycType is given), title and the account or investor it belongs to. The advisors are notified. Investors upload to their own profile/accounts; advisors on the investor's behalf.",
  input: z.object({
    fileIds: z.array(z.string()).min(1).describe("File ids from POST /api/files"),
    title: z.string().optional().describe("Title (defaults to the file name; with several files the file name is used for each)"),
    category: z.enum(["kyc", "subscription", "tax", "side_letter", "other"]).optional(),
    kycType: z.string().optional().describe("passport, national_id, proof_of_address, bank_statement, source_of_wealth_evidence, w8ben, …"),
    accountId: zAccountId.optional(),
    investorId: zInvestorId.optional(),
    expiresAt: z.string().optional().describe("YYYY-MM-DD (identity documents)"),
    purpose: z.enum(["document", "message"]).optional().describe("message: an attachment for a secure message (no advisor notification)"),
  }),
  handler: (ctx, i) => {
    const s = db();
    const acc = i.accountId ? assertAccountAccess(ctx, i.accountId) : undefined;
    const investorId = acc?.investorId ?? resolveInvestorId(ctx, i.investorId)!;
    const inv = assertInvestorAccess(ctx, investorId);
    const me = actorUsername(ctx);
    const out: PortalDocument[] = [];
    for (const fid of i.fileIds) {
      const f = s.files.find((x) => x.id === fid);
      if (!f || (!isAdmin(ctx) && f.uploadedBy !== me && f.uploadedBy !== ctx.actor.id)) throw new PortalError(`File ${fid} not found`);
      const category = i.category ?? (i.kycType ? "kyc" : "other");
      const d: PortalDocument = {
        id: newId("doc"),
        title: (i.fileIds.length === 1 && i.title) || f.name.replace(/\.[a-z0-9]+$/i, ""),
        category,
        kycType: i.kycType as PortalDocument["kycType"],
        investorId,
        accountId: acc?.id,
        fileId: f.id,
        uploadedBy: me,
        uploadedAt: nowIso(),
        date: today(),
        readBy: [me],
        visibleToInvestor: true,
        expiresAt: i.expiresAt,
      };
      s.documents.push(d);
      if (acc && category === "kyc" && !acc.documents.includes(d.id)) acc.documents.push(d.id);
      out.push(d);
    }
    if (i.purpose !== "message") {
      audit(ctx, "document.upload", "document", out[0].id, investorId, `Uploaded ${out.length === 1 ? `“${out[0].title}”` : `${out.length} documents`}${acc ? ` to ${acc.number}` : ""}`, undefined, { href: "/documents" });
      if (!isAdmin(ctx)) notifyAdmins("DOCUMENT_PUBLISHED", `${inv.name} uploaded ${out.length === 1 ? `“${out[0].title}”` : `${out.length} documents`}${acc ? ` (${acc.number})` : ""}`, acc ? `/admin/accounts/${acc.id}` : `/admin/investors/${investorId}`, { investorId });
      else notifyInvestor(investorId, "DOCUMENT_PUBLISHED", `${ctx.actor.name} added ${out.length === 1 ? `“${out[0].title}”` : `${out.length} documents`} to your documents`, "/documents");
    }
    return out.map((d) => docView(ctx, d));
  },
});

// =====================================================================
// Messages
// =====================================================================

def({
  name: "list_message_threads",
  title: "List message threads",
  category: "Messages",
  effect: "read",
  description: "Secure message threads between an investor and the advisors: subject, status (open, waiting_on_investor, waiting_on_advisor, closed), last message, unread flags for each side. Investors see their own (never advisor drafts); advisors pass investorId or see all.",
  input: z.object({ investorId: zInvestorId.optional(), status: z.enum(["open", "waiting_on_investor", "waiting_on_advisor", "closed"]).optional(), limit: zLimit }),
  handler: (ctx, i) => {
    if (i.investorId) assertInvestorAccess(ctx, i.investorId);
    return filterByScope(ctx, db().threads)
      .filter((t) => (!i.investorId || t.investorId === i.investorId) && (!i.status || t.status === i.status))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, i.limit ?? 200)
      .map((t) => threadRow(ctx, t));
  },
});

def({
  name: "get_message_thread",
  title: "Get message thread",
  category: "Messages",
  effect: "read",
  description: "One message thread with all its messages (sender, role, time, attachments). Investors never see advisor drafts or the triage classification.",
  input: z.object({ threadId: z.string().describe("Thread id (thr_…)") }),
  handler: (ctx, i) => {
    const t = assertThreadAccess(ctx, i.threadId);
    const admin = isAdmin(ctx);
    return {
      ...threadRow(ctx, t),
      triage: admin ? t.triage : undefined,
      messages: (admin ? t.messages : t.messages.filter((m) => !m.draft)).map((m) => ({
        ...m,
        fromName: m.fromName ?? displayName(m.from),
        attachments: (m.attachments ?? []).map((a) => {
          const d = a.documentId ? db().documents.find((x) => x.id === a.documentId) : undefined;
          return { ...a, fileId: a.fileId ?? d?.fileId };
        }),
      })),
    };
  },
});

def({
  name: "send_message",
  title: "Send secure message",
  category: "Messages",
  effect: "commit",
  description:
    "Send a secure message. Investors write to their advisors: reply in a thread (threadId) or start a new one (subject); the advisors are notified and the message is triaged by AI. Advisors reply to an investor (threadId, or investorId + subject for a new thread); the investor is notified (bell + email). Optional attachments: document ids (upload_document with purpose message first).",
  input: z.object({
    threadId: z.string().optional(),
    investorId: zInvestorId.optional(),
    accountId: zAccountId.optional(),
    subject: z.string().optional().describe("Required for a new thread"),
    body: z.string().min(1),
    documentIds: z.array(z.string()).optional(),
  }),
  describe: (i, ctx) => {
    const t = i.threadId ? assertThreadAccess(ctx, i.threadId) : undefined;
    const investorId = t?.investorId ?? resolveInvestorId(ctx, i.investorId)!;
    assertInvestorAccess(ctx, investorId);
    return { title: `Send message: ${t?.subject ?? i.subject ?? "(no subject)"}`, summary: i.body.slice(0, 400), investorId };
  },
  handler: (ctx, i) => {
    const s = db();
    const admin = isAdmin(ctx);
    let t = i.threadId ? assertThreadAccess(ctx, i.threadId) : undefined;
    const investorId = t?.investorId ?? resolveInvestorId(ctx, i.investorId)!;
    const inv = assertInvestorAccess(ctx, investorId);
    const acc = i.accountId ? assertAccountAccess(ctx, i.accountId) : undefined;
    if (acc && acc.investorId !== investorId) throw new PortalError(`Account ${i.accountId} not found`);
    const attachments = (i.documentIds ?? []).map((id) => {
      const d = assertDocumentAccess(ctx, id);
      return { documentId: d.id, fileId: d.fileId, name: d.title };
    });
    const now = nowIso();
    const from = actorUsername(ctx);
    const msg = { id: newId("msg"), from: ctx.actor.type === "user" ? ctx.actor.id : from, fromName: ctx.actor.type === "user" ? ctx.actor.name : displayName(from), fromRole: (admin ? "admin" : "investor") as "admin" | "investor", body: i.body.trim(), at: now, attachments: attachments.length ? attachments : undefined };
    if (!t) {
      if (!i.subject?.trim()) throw new PortalError("A subject is required for a new conversation");
      t = { id: newId("thr"), investorId, accountId: acc?.id, subject: i.subject.trim(), messages: [], status: "open", unreadBy: [], createdAt: now, updatedAt: now, assignedTo: inv.advisor };
      s.threads.push(t);
    }
    if (t.status === "closed" && !admin) t.status = "open";
    t.messages.push(msg);
    t.updatedAt = now;
    if (admin) {
      t.status = "waiting_on_investor";
      t.unreadBy = [...new Set([...t.unreadBy.filter((u) => u !== "advisors"), ...(investorUsernames(investorId).length ? investorUsernames(investorId) : ["investor"])])];
      t.assignedTo ??= from;
      audit(ctx, "message.reply", "thread", t.id, investorId, `Sent a message: ${t.subject}`, undefined, { feed: false, href: `/messages?thread=${t.id}` });
      sendToInvestor(ctx, investorId, {
        subject: `New secure message from ${msg.fromName}: ${t.subject}`,
        body: `You have a new secure message from ${msg.fromName} at Nordhavn Private Bank. For your security, please read it in the Nordhavn Investor Portal.`,
        kind: "message_notification",
        link: `/messages?thread=${t.id}`,
        refId: t.id,
        notify: { type: "MESSAGE_RECEIVED", title: `New message from ${msg.fromName}: ${t.subject}`, href: `/messages?thread=${t.id}` },
      });
    } else {
      t.status = "waiting_on_advisor";
      t.unreadBy = [...new Set([...t.unreadBy.filter((u) => u === "advisors"), "advisors"])];
      audit(ctx, "message.send", "thread", t.id, investorId, `Message to your advisor: ${t.subject}`, undefined, { href: `/messages?thread=${t.id}` });
      notifyAdmins("MESSAGE_RECEIVED", `New message from ${inv.name}: ${t.subject}`, `/admin/messages?thread=${t.id}`, { investorId, body: msg.body.slice(0, 140) });
    }
    return { thread: threadRow(ctx, t), messageId: msg.id };
  },
  after: (ctx, i, result) => {
    if (isAdmin(ctx)) return;
    const r = result as { thread?: { id: string; subject: string; investorId: string } };
    if (!r?.thread) return;
    return triggerInboxTriage(ctx, r.thread.id);
  },
});

def({
  name: "mark_thread_read",
  title: "Mark thread as read",
  category: "Messages",
  effect: "draft",
  description: "Mark a message thread as read for the caller's side (the investor, or the advisor team).",
  input: z.object({ threadId: z.string() }),
  handler: (ctx, i) => {
    const t = assertThreadAccess(ctx, i.threadId);
    const before = t.unreadBy.length;
    t.unreadBy = isAdmin(ctx) ? t.unreadBy.filter((u) => u !== "advisors") : t.unreadBy.filter((u) => u === "advisors");
    return { updated: before !== t.unreadBy.length };
  },
});

// =====================================================================
// Proposals (investor side)
// =====================================================================

def({
  name: "respond_to_proposal",
  title: "Respond to a proposal",
  category: "Proposals",
  effect: "draft",
  description:
    "The investor's response to an advisor's investment proposal: viewed (marks it seen), accept (creates subscription drafts for every item whose fund is open, from accountId or the proposal's account), decline (with an optional comment) or comment (a question back to the advisor). The advisors are notified.",
  input: z.object({ proposalId: z.string(), decision: z.enum(["viewed", "accept", "decline", "comment"]), comment: z.string().optional(), accountId: zAccountId.optional() }),
  handler: (ctx, i) => {
    const s = db();
    const p = assertProposalAccess(ctx, i.proposalId);
    const inv = s.investors.find((x) => x.id === p.investorId)!;
    const now = nowIso();
    if (i.decision === "viewed") {
      if (p.status === "sent" && !isAdmin(ctx)) {
        p.status = "viewed";
        p.viewedAt = now;
        notifyAdmins("PROPOSAL_DECIDED", `${inv.name} viewed the proposal “${p.title}”`, `/admin/proposals/${p.id}`, { investorId: p.investorId });
      }
      return { proposal: proposalView(p) };
    }
    if (i.decision === "comment") {
      if (!i.comment?.trim()) throw new PortalError("Write a comment");
      p.investorComment = i.comment.trim();
      audit(ctx, "proposal.comment", "proposal", p.id, p.investorId, `Commented on the proposal “${p.title}”`, undefined, { href: `/opportunities?proposal=${p.id}` });
      notifyAdmins("PROPOSAL_DECIDED", `${inv.name} commented on the proposal “${p.title}”`, `/admin/proposals/${p.id}`, { investorId: p.investorId, body: p.investorComment.slice(0, 140) });
      return { proposal: proposalView(p) };
    }
    if (p.status === "accepted" || p.status === "declined") throw new PortalError(`The proposal was already ${p.status}`);
    if (i.decision === "decline") {
      p.status = "declined";
      p.decidedAt = now;
      if (i.comment) p.investorComment = i.comment;
      audit(ctx, "proposal.decline", "proposal", p.id, p.investorId, `Declined the proposal “${p.title}”${i.comment ? `: ${i.comment}` : ""}`, undefined, { href: `/opportunities?proposal=${p.id}` });
      notifyAdmins("PROPOSAL_DECIDED", `${inv.name} declined the proposal “${p.title}”`, `/admin/proposals/${p.id}`, { investorId: p.investorId, body: i.comment });
      return { proposal: proposalView(p) };
    }
    // accept → subscription drafts
    const accId = i.accountId ?? p.accountId ?? s.accounts.find((a) => a.investorId === p.investorId && a.status === "approved")?.id;
    if (!accId) throw new PortalError("Choose the investment account to invest from");
    const acc = assertAccountAccess(ctx, accId);
    if (acc.investorId !== p.investorId) throw new PortalError(`Account ${accId} not found`);
    const created: { subscriptionId: string; opportunityId: string; href: string; existing: boolean }[] = [];
    const skipped: { opportunityId: string; opportunity: string; reason: string }[] = [];
    for (const it of p.items) {
      const o = s.opportunities.find((x) => x.id === it.opportunityId);
      if (!o) continue;
      if (o.status !== "open") {
        skipped.push({ opportunityId: o.id, opportunity: o.name, reason: o.status === "upcoming" ? "Not open yet — your advisor will come back to you when it opens" : "Closed for new subscriptions" });
        continue;
      }
      const { subscription, existing } = createDraft(ctx, acc, o, { shareClassId: it.shareClassId && o.shareClasses.some((c) => c.id === it.shareClassId) ? it.shareClassId : undefined, amount: it.amount, proposalId: p.id, note: `From the proposal “${p.title}”` });
      created.push({ subscriptionId: subscription.id, opportunityId: o.id, href: subHref(subscription), existing });
    }
    p.status = "accepted";
    p.decidedAt = now;
    if (i.comment) p.investorComment = i.comment;
    audit(ctx, "proposal.accept", "proposal", p.id, p.investorId, `Accepted the proposal “${p.title}” — ${created.length} subscription draft${created.length === 1 ? "" : "s"} started`, undefined, { href: `/opportunities?proposal=${p.id}` });
    notifyAdmins("PROPOSAL_DECIDED", `${inv.name} accepted the proposal “${p.title}”`, `/admin/proposals/${p.id}`, { investorId: p.investorId, body: skipped.length ? `Not yet open: ${skipped.map((x) => x.opportunity).join(", ")}` : undefined });
    return { proposal: proposalView(p), created, skipped };
  },
});

// =====================================================================
// Profile, bank accounts, access & sharing
// =====================================================================

def({
  name: "update_investor_profile",
  title: "Update my profile",
  category: "Investors",
  effect: "draft",
  description:
    "Update an investor's contact details and preferences: email, phone, language, investment objectives and liquidity needs. Changes to KYC data (name, address, tax residency) go through the account's change request instead. The advisor is notified. Investors update their own; advisors on the investor's behalf.",
  input: z.object({
    investorId: zInvestorId.optional(),
    email: z.email().optional(),
    phone: z.string().optional(),
    language: z.enum(["en", "da", "sv", "no", "de"]).optional(),
    investmentObjectives: z.string().optional(),
    liquidityNeeds: z.enum(["low", "medium", "high"]).optional(),
  }),
  handler: (ctx, i) => {
    const inv = assertInvestorAccess(ctx, resolveInvestorId(ctx, i.investorId)!);
    const { investorId: _x, ...changes } = i;
    const diff = diffFields(inv as unknown as Record<string, unknown>, changes);
    if (!diff.length) return { investor: { id: inv.id, email: inv.email, phone: inv.phone, language: inv.language, investmentObjectives: inv.investmentObjectives, liquidityNeeds: inv.liquidityNeeds }, changed: 0 };
    Object.assign(inv, Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)));
    audit(ctx, "investor.profile", "investor", inv.id, inv.id, `Updated profile: ${diff.map((d) => d.field).join(", ")}`, diff, { href: "/settings" });
    if (!isAdmin(ctx)) notifyAdmins("GENERAL", `${inv.name} updated their profile (${diff.map((d) => d.field).join(", ")})`, `/admin/investors/${inv.id}`, { investorId: inv.id });
    return { investor: { id: inv.id, email: inv.email, phone: inv.phone, language: inv.language, investmentObjectives: inv.investmentObjectives, liquidityNeeds: inv.liquidityNeeds }, changed: diff.length };
  },
});

const normIban = (s: string) => s.replace(/\s+/g, "").toUpperCase();

def({
  name: "update_bank_account",
  title: "Add or change a bank account",
  category: "Accounts & onboarding",
  effect: "draft",
  description:
    "Add, edit, make primary or remove a bank account of an investment account (used for capital calls and to receive distributions). New or changed bank accounts are unverified until Nordhavn verifies them; the advisors are notified. Omit bankAccountId to add one; pass remove: true to delete one (not the last one of an approved account).",
  input: z.object({
    accountId: zAccountId,
    bankAccountId: z.string().optional(),
    bankName: z.string().optional(),
    iban: z.string().optional(),
    bic: z.string().optional(),
    holder: z.string().optional(),
    currency: z.enum(["EUR", "USD", "GBP", "CHF", "SEK", "DKK", "NOK"]).optional(),
    primary: z.boolean().optional(),
    remove: z.boolean().optional(),
  }),
  handler: (ctx, i) => {
    const acc = assertAccountAccess(ctx, i.accountId);
    const s = db();
    let b = i.bankAccountId ? acc.bankAccounts.find((x) => x.id === i.bankAccountId) : undefined;
    if (i.bankAccountId && !b) throw new PortalError(`Bank account ${i.bankAccountId} not found`);
    if (i.remove) {
      if (!b) throw new PortalError("bankAccountId is required to remove a bank account");
      if (acc.status === "approved" && acc.bankAccounts.length <= 1) throw new PortalError("An approved account needs at least one bank account — add the new one first");
      if (s.subscriptions.some((x) => x.accountId === acc.id && ["draft", "awaiting_signature"].includes(x.status) && x.steps.bankAccount?.bankAccountId === b!.id)) throw new PortalError("This bank account is used by an open subscription");
      acc.bankAccounts = acc.bankAccounts.filter((x) => x.id !== b!.id);
      if (b.primary && acc.bankAccounts[0]) acc.bankAccounts[0].primary = true;
      audit(ctx, "account.bank_remove", "account", acc.id, acc.investorId, `Removed bank account ${b.bankName} ${b.iban.slice(-4)} from ${acc.number}`, undefined, { href: `/settings/accounts/${acc.id}` });
    } else {
      const iban = i.iban !== undefined ? normIban(i.iban) : b?.iban;
      if (!iban || !/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) throw new PortalError("Enter a valid IBAN (country code, check digits and account number)");
      if (!b && (!i.bankName?.trim() || !i.holder?.trim())) throw new PortalError("Bank name and account holder are required");
      if (acc.bankAccounts.some((x) => x.iban === iban && x.id !== b?.id)) throw new PortalError("This IBAN is already on the account");
      const isNew = !b;
      if (!b) {
        b = { id: newId("bnk"), bankName: i.bankName!.trim(), iban, bic: i.bic?.trim() || undefined, holder: i.holder!.trim(), currency: (i.currency ?? acc.currency) as Currency, primary: acc.bankAccounts.length === 0 || Boolean(i.primary), verified: false };
        acc.bankAccounts.push(b);
      } else {
        const changedDetails = (i.iban && iban !== b.iban) || (i.holder && i.holder !== b.holder);
        Object.assign(b, { bankName: i.bankName?.trim() || b.bankName, iban, bic: i.bic !== undefined ? i.bic.trim() || undefined : b.bic, holder: i.holder?.trim() || b.holder, currency: i.currency ?? b.currency });
        if (changedDetails) b.verified = false;
      }
      if (i.primary) for (const x of acc.bankAccounts) x.primary = x.id === b.id;
      const primary = acc.bankAccounts.find((x) => x.primary);
      if (primary) acc.kycSummary.bankAccount = { bankName: primary.bankName, iban: primary.iban, bic: primary.bic, holder: primary.holder, currency: primary.currency };
      audit(ctx, isNew ? "account.bank_add" : "account.bank_update", "account", acc.id, acc.investorId, `${isNew ? "Added" : "Updated"} bank account ${b.bankName} ··${b.iban.slice(-4)} on ${acc.number}`, undefined, { href: `/settings/accounts/${acc.id}` });
      if (!isAdmin(ctx)) notifyAdmins("GENERAL", `${s.investors.find((x) => x.id === acc.investorId)?.name} ${isNew ? "added" : "changed"} a bank account on ${acc.number} — please verify`, `/admin/accounts/${acc.id}`, { investorId: acc.investorId });
    }
    return { accountId: acc.id, bankAccounts: acc.bankAccounts };
  },
});

/**
 * A real portal invitation (token + /invite link, valid 30 days) for a person an account is shared with. Accepting it
 * creates their login on the investor profile and activates their pending account access (api/invite/[token]).
 */
function sendAccessInvite(ctx: Ctx, acc: InvestmentAccount, entry: { email?: string; name?: string; role: "owner" | "viewer" | "signatory" }) {
  const s = db();
  const inv = s.investors.find((x) => x.id === acc.investorId)!;
  const email = (entry.email ?? "").toLowerCase();
  if (!email) throw new PortalError("This access entry has no email address");
  const name = entry.name?.trim() || email;
  if (!inv.members.some((m) => m.email.toLowerCase() === email) && inv.email.toLowerCase() !== email) inv.members.push({ id: newId("mbr"), name, email, role: entry.role, status: "pending" });
  const advisor = ctx.actor.type === "user" && isAdmin(ctx) ? ctx.actor.id : inv.advisor;
  let iv = s.invites.find((x) => x.email.toLowerCase() === email && x.investorId === inv.id && (x.status === "draft" || x.status === "sent"));
  const now = nowIso();
  if (!iv) {
    iv = {
      id: newId("ivt"),
      email,
      name,
      investorId: inv.id,
      token: newToken(),
      status: "draft",
      subject: `${inv.name} shared an investment account with you`,
      message: `Dear ${name.split(" ")[0]},\n\n${inv.name} has given you ${entry.role} access to the investment account ${acc.name} (${acc.number}) at Nordhavn Private Bank. Create your login for the Nordhavn Investor Portal with the personal link below.\n\nKind regards,\n${displayName(advisor)}`,
      expiresAt: addDays(today(), 30),
      invitedBy: advisor,
      createdAt: now,
      remindersSent: 0,
    };
    s.invites.push(iv);
  } else if (iv.expiresAt < today()) {
    iv.token = newToken();
    iv.expiresAt = addDays(today(), 30);
  }
  iv.status = "sent";
  iv.sentAt = now;
  sendEmail(ctx, { to: email, toName: name, investorId: inv.id, subject: iv.subject ?? "Your invitation to the Nordhavn Investor Portal", body: `${iv.message}\n\nAccept your invitation: /invite/${iv.token}\n(valid until ${iv.expiresAt})`, kind: "invite", link: `/invite/${iv.token}`, refId: iv.id });
  audit(ctx, "invite.send", "invite", iv.id, inv.id, `Sent ${name} an invitation for ${entry.role} access to ${acc.number}`, undefined, { feed: false, href: "/admin/invites" });
  return iv;
}

def({
  name: "share_account_access",
  title: "Share account access",
  category: "Accounts & onboarding",
  effect: "commit",
  description:
    "Give another person access to an investment account (viewer: read-only, signatory: may sign subscriptions, owner: full access) by email, change their role, revoke it, or (advisors) send_invite: (re)send the personal invitation link for a pending entry. When an advisor invites, the person gets a portal invitation (/invite link) at once; when an investor invites, the request goes to their advisor, who verifies the person and sends the invitation. Accepting the invitation creates their login on the investor profile and activates the access. The account must keep at least one owner.",
  input: z.object({ accountId: zAccountId, action: z.enum(["invite", "change_role", "revoke", "send_invite"]), email: z.email(), name: z.string().optional(), role: z.enum(["owner", "viewer", "signatory"]).optional() }),
  describe: (i, ctx) => {
    const acc = assertAccountAccess(ctx, i.accountId);
    const verb = i.action === "invite" ? `Give ${i.role ?? "viewer"} access to ${i.name ?? i.email}` : i.action === "revoke" ? `Revoke access of ${i.email}` : i.action === "send_invite" ? `Send the access invitation to ${i.email}` : `Change ${i.email} to ${i.role}`;
    return { title: `${verb} on ${acc.number}`, summary: `${verb} on ${acc.name} (${acc.number}).`, investorId: acc.investorId };
  },
  handler: (ctx, i) => {
    const acc = assertAccountAccess(ctx, i.accountId);
    const email = i.email.toLowerCase();
    const existing = acc.access.find((a) => a.email?.toLowerCase() === email);
    const owners = () => acc.access.filter((a) => a.role === "owner" && a.status === "active");
    const inv = db().investors.find((x) => x.id === acc.investorId)!;
    let inviteId: string | undefined;
    let message: string;
    if (i.action === "invite") {
      if (existing) throw new PortalError(`${i.email} already has ${existing.role} access`);
      const role = i.role ?? "viewer";
      const entry = { email, name: i.name?.trim() || undefined, role, status: "pending" as const, invitedAt: nowIso() };
      acc.access.push(entry);
      audit(ctx, "account.access_invite", "account", acc.id, acc.investorId, `Shared ${role} access to ${acc.number} with ${i.name ?? email}`, undefined, { href: `/settings/accounts/${acc.id}?tab=access` });
      if (isAdmin(ctx)) {
        inviteId = sendAccessInvite(ctx, acc, entry).id;
        message = `${i.name ?? email} has been sent a personal invitation link. The access becomes active when they accept it.`;
      } else {
        notifyAdmins("GENERAL", `${inv.name} wants to share ${role} access to ${acc.number} with ${i.name ?? email} — verify the person and send the invitation`, `/admin/accounts/${acc.id}?tab=access`, { investorId: acc.investorId });
        message = `Your advisor will verify ${i.name ?? email} and send them a personal invitation link. The access becomes active when they accept it.`;
      }
      sendToInvestor(ctx, acc.investorId, { subject: `Access to ${acc.name} shared with ${i.name ?? i.email}`, body: `${i.name ?? i.email} was given ${role} access to ${acc.name} (${acc.number}). ${message}`, kind: "notification", link: `/settings/accounts/${acc.id}?tab=access` });
    } else if (i.action === "send_invite") {
      if (!isAdmin(ctx)) throw new PortalError("Your advisor sends the invitation after verifying the person");
      if (!existing) throw new PortalError(`${i.email} has no access to ${acc.number}`);
      if (existing.status !== "pending") throw new PortalError(`${i.email} already has active access`);
      inviteId = sendAccessInvite(ctx, acc, existing).id;
      message = `Invitation sent to ${existing.name ?? email}.`;
    } else {
      if (!existing) throw new PortalError(`${i.email} has no access to ${acc.number}`);
      if (i.action === "revoke") {
        if (existing.role === "owner" && existing.status === "active" && owners().length <= 1) throw new PortalError("The account must keep at least one owner");
        acc.access = acc.access.filter((a) => a !== existing);
        // An unanswered invitation for this person on this profile is withdrawn with the access.
        if (existing.status === "pending") for (const iv of db().invites) if (iv.investorId === acc.investorId && iv.email.toLowerCase() === email && (iv.status === "draft" || iv.status === "sent")) iv.status = "revoked";
        audit(ctx, "account.access_revoke", "account", acc.id, acc.investorId, `Revoked access of ${existing.name ?? email} to ${acc.number}`, undefined, { href: `/settings/accounts/${acc.id}?tab=access` });
        message = `Access of ${existing.name ?? email} revoked.`;
      } else {
        if (!i.role) throw new PortalError("role is required");
        if (existing.role === "owner" && i.role !== "owner" && owners().length <= 1) throw new PortalError("The account must keep at least one owner");
        const from = existing.role;
        existing.role = i.role;
        audit(ctx, "account.access_role", "account", acc.id, acc.investorId, `Changed ${existing.name ?? email} from ${from} to ${i.role} on ${acc.number}`, [{ field: "role", from, to: i.role }], { href: `/settings/accounts/${acc.id}?tab=access` });
        message = `${existing.name ?? email} is now ${i.role}.`;
      }
      if (!isAdmin(ctx)) notifyAdmins("GENERAL", `${inv.name} changed access to ${acc.number} (${i.action.replace("_", " ")} ${email})`, `/admin/accounts/${acc.id}?tab=access`, { investorId: acc.investorId });
    }
    return { accountId: acc.id, access: acc.access, inviteId, message };
  },
});

// =====================================================================
// Notifications (core tools, enhanced for an advisor viewing the portal as an investor)
// =====================================================================

def({
  name: "list_notifications",
  title: "List notifications",
  category: "Notifications",
  effect: "read",
  description:
    "Notifications for the caller's bell: advisors get the advisor team's notifications (submissions, approvals, messages, agent results); investors get their own (capital calls, documents, onboarding updates, confirmations, messages). An advisor viewing the investor portal passes investorId to get that investor's bell.",
  input: z.object({ unreadOnly: z.boolean().optional(), limit: zLimit, investorId: zInvestorId.optional() }),
  handler: (ctx, i) => {
    const me = actorUsername(ctx);
    const asInvestor = isAdmin(ctx) ? i.investorId : resolveInvestorId(ctx, i.investorId);
    if (asInvestor) assertInvestorAccess(ctx, asInvestor);
    const readers = asInvestor && isAdmin(ctx) ? [...investorUsernames(asInvestor), me] : [me];
    return db()
      .notifications.filter((n) => (asInvestor ? n.audience === "investor" && n.investorId === asInvestor : n.audience === "admin"))
      .map((n) => ({ ...n, read: n.readBy.some((u) => readers.includes(u)) }))
      .filter((n) => !i.unreadOnly || !n.read)
      .slice(-(i.limit ?? 200))
      .reverse();
  },
});

def({
  name: "mark_notifications",
  title: "Mark notifications read or unread",
  category: "Notifications",
  effect: "draft",
  audience: "user",
  description: "Mark the signed-in person's notifications as read or unread (all, or the given ids). An advisor viewing the investor portal passes investorId (marks them read for the advisor only).",
  input: z.object({ ids: z.array(z.string()).optional(), read: z.boolean().default(true), investorId: zInvestorId.optional() }),
  handler: (ctx, i) => {
    const asInvestor = isAdmin(ctx) ? i.investorId : resolveInvestorId(ctx, i.investorId);
    if (asInvestor) assertInvestorAccess(ctx, asInvestor);
    let n = 0;
    for (const x of db().notifications) {
      if (asInvestor ? x.audience !== "investor" || x.investorId !== asInvestor : x.audience !== "admin") continue;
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
