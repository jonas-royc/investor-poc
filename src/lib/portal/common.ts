import "server-only";
import { displayName } from "../users";
import { audit } from "./audit";
import { db, newId, nowIso } from "./db";
import type {
  ActivityEntry,
  Actor,
  Holding,
  HoldingMetrics,
  InvestmentAccount,
  Investor,
  NotificationType,
  Opportunity,
  OutboxKind,
  OutboxMessage,
  PortalNotification,
  ShareClass,
  Transaction,
} from "./types";
import { PortalError, fmtMoney, round2, today, xirr, type Ctx } from "./util";

/**
 * Shared domain helpers used by every area. Getters here do NOT check access — tool handlers must call the
 * assert*Access helpers in access.ts first (or use them instead of these getters).
 */

export function getInvestor(investorId: string): Investor {
  const i = db().investors.find((x) => x.id === investorId);
  if (!i) throw new PortalError(`Unknown investor ${investorId}`);
  return i;
}

export function getAccount(accountId: string): InvestmentAccount {
  const a = db().accounts.find((x) => x.id === accountId || x.number.toLowerCase() === accountId.toLowerCase());
  if (!a) throw new PortalError(`Unknown account ${accountId}`);
  return a;
}

export function getOpportunity(opportunityId: string): Opportunity {
  const o = db().opportunities.find((x) => x.id === opportunityId);
  if (!o) throw new PortalError(`Unknown opportunity ${opportunityId}`);
  return o;
}

export function getHolding(holdingId: string): Holding {
  const h = db().holdings.find((x) => x.id === holdingId);
  if (!h) throw new PortalError(`Unknown holding ${holdingId}`);
  return h;
}

export function shareClassOf(opportunityId: string, shareClassId?: string): ShareClass | undefined {
  const o = db().opportunities.find((x) => x.id === opportunityId);
  return o?.shareClasses.find((c) => c.id === shareClassId) ?? o?.shareClasses[0];
}

export const investorName = (id?: string) => db().investors.find((i) => i.id === id)?.name ?? id ?? "—";
export const opportunityName = (id?: string) => db().opportunities.find((o) => o.id === id)?.name ?? id ?? "—";
export const opportunityShortName = (id?: string) => db().opportunities.find((o) => o.id === id)?.shortName ?? id ?? "—";
export const accountLabel = (id?: string) => {
  const a = db().accounts.find((x) => x.id === id);
  return a ? `${a.name} (${a.number})` : (id ?? "—");
};
export { displayName };

export function activity(actor: Actor, kind: string, text: string, note?: string, onBehalfOfInvestor?: string): ActivityEntry {
  return { id: newId("act"), at: nowIso(), actor, kind, text, note: note || undefined, onBehalfOfInvestor };
}

/** Notify the advisor team (admin bell). */
export function notifyAdmins(type: NotificationType, title: string, href: string, extra: { body?: string; investorId?: string } = {}): PortalNotification {
  const n: PortalNotification = { id: newId("ntf"), audience: "admin", type, title, href, createdAt: nowIso(), readBy: [], ...extra };
  db().notifications.push(n);
  return n;
}

/** Notify an investor (their bell in the investor portal). `href` is an investor-portal path (/portfolio/…). */
export function notifyInvestor(investorId: string, type: NotificationType, title: string, href: string, body?: string): PortalNotification {
  const n: PortalNotification = { id: newId("ntf"), audience: "investor", investorId, type, title, body, href, createdAt: nowIso(), readBy: [] };
  db().notifications.push(n);
  return n;
}

/** Record a simulated email in the outbox (admin "Outbox" page). Returns the message. */
export function sendEmail(ctx: Pick<Ctx, "actor">, msg: { to: string; toName?: string; investorId?: string; subject: string; body: string; kind: OutboxKind; link?: string; refId?: string }): OutboxMessage {
  const m: OutboxMessage = { id: newId("out"), at: nowIso(), sentBy: ctx.actor, ...msg };
  db().outbox.push(m);
  return m;
}

/** Email an investor at their profile address (simulated) and optionally ring their bell. */
export function sendToInvestor(
  ctx: Pick<Ctx, "actor">,
  investorId: string,
  msg: { subject: string; body: string; kind: OutboxKind; link?: string; refId?: string; notify?: { type: NotificationType; title?: string; href: string } },
): OutboxMessage {
  const inv = getInvestor(investorId);
  const m = sendEmail(ctx, { to: inv.email, toName: inv.name, investorId, subject: msg.subject, body: msg.body, kind: msg.kind, link: msg.link, refId: msg.refId });
  if (msg.notify) notifyInvestor(investorId, msg.notify.type, msg.notify.title ?? msg.subject, msg.notify.href);
  return m;
}

export { audit };

// ---------- Holdings: metrics recomputed from transactions ----------

/** Signed cash flows of a holding for XIRR: negative = paid in, positive = received; the NAV as a final inflow. */
export function holdingCashFlows(h: Holding, txns: Transaction[] = db().transactions.filter((t) => t.holdingId === h.id)) {
  const flows = txns
    .filter((t) => t.status === "paid" || t.status === "settled")
    .map((t) => ({ date: t.date, amount: t.type === "distribution" || t.type === "redemption" ? t.amount : -t.amount }));
  if (h.nav > 0) flows.push({ date: h.valuationDate, amount: h.nav });
  return flows;
}

export function computeHoldingMetrics(h: Holding, opp?: Opportunity): HoldingMetrics {
  const paidIn = h.called;
  const tvpi = paidIn > 0 ? round2((h.nav + h.distributed) / paidIn) : null;
  const dpi = paidIn > 0 ? round2(h.distributed / paidIn) : null;
  const rvpi = paidIn > 0 ? round2(h.nav / paidIn) : null;
  const irrRaw = xirr(holdingCashFlows(h));
  const evergreen = (opp ?? db().opportunities.find((o) => o.id === h.opportunityId))?.structure === "evergreen";
  return {
    tvpi,
    dpi,
    rvpi,
    irr: irrRaw === null ? null : Math.round(irrRaw * 10000) / 10000,
    totalReturn: evergreen && paidIn > 0 ? Math.round(((h.nav + h.distributed - paidIn) / paidIn) * 10000) / 10000 : null,
    calledPct: !evergreen && h.commitment > 0 ? Math.round((h.called / h.commitment) * 10000) / 10000 : null,
  };
}

/** Recompute called / distributed / unfunded / metrics of a holding from its paid transactions (keeps nav and units). */
export function recomputeHolding(h: Holding) {
  const txns = db().transactions.filter((t) => t.holdingId === h.id && (t.status === "paid" || t.status === "settled"));
  const opp = db().opportunities.find((o) => o.id === h.opportunityId);
  h.called = round2(txns.filter((t) => t.type === "capital_call" || t.type === "subscription").reduce((a, t) => a + t.amount, 0));
  h.distributed = round2(txns.filter((t) => t.type === "distribution" || t.type === "redemption").reduce((a, t) => a + t.amount, 0));
  h.unfunded = opp?.structure === "evergreen" ? 0 : Math.max(0, round2(h.commitment - h.called));
  h.metrics = computeHoldingMetrics(h, opp);
}

/** Portfolio totals for an investor (or a set of holdings), per currency. */
export function portfolioTotals(holdings: Holding[]) {
  const byCcy = new Map<string, { commitment: number; called: number; distributed: number; nav: number; unfunded: number }>();
  for (const h of holdings) {
    const t = byCcy.get(h.currency) ?? { commitment: 0, called: 0, distributed: 0, nav: 0, unfunded: 0 };
    t.commitment += h.commitment;
    t.called += h.called;
    t.distributed += h.distributed;
    t.nav += h.nav;
    t.unfunded += h.unfunded;
    byCcy.set(h.currency, t);
  }
  return [...byCcy.entries()].map(([currency, t]) => ({ currency, ...Object.fromEntries(Object.entries(t).map(([k, v]) => [k, round2(v)])) })) as {
    currency: string;
    commitment: number;
    called: number;
    distributed: number;
    nav: number;
    unfunded: number;
  }[];
}

/** Capital calls due in the next `days` days (status due/scheduled), optionally for one investor. */
export function upcomingCalls(days = 30, investorId?: string) {
  const t = today();
  const until = new Date(Date.parse(`${t}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  return db().transactions.filter(
    (x) => x.type === "capital_call" && (x.status === "due" || x.status === "scheduled" || x.status === "overdue") && (x.dueDate ?? x.date) <= until && (!investorId || x.investorId === investorId),
  );
}

export const describeAmount = (n: number, ccy: string) => fmtMoney(n, ccy);

/** Next free account number for an investor: NH-1042-03. */
export function nextAccountNumber(investor: Investor): string {
  const used = db().accounts.filter((a) => a.investorId === investor.id).map((a) => Number(a.number.split("-").pop()) || 0);
  const n = (used.length ? Math.max(...used) : 0) + 1;
  return `${investor.clientNumber}-${String(n).padStart(2, "0")}`;
}

/**
 * Close queued (pending) send_investor_reminder approvals for an investor that are no longer needed — a reminder of
 * the same kind was sent, or what it chases was resolved (onboarding submitted). They become "rejected" with a reason.
 */
export function supersedeReminderApprovals(
  ctx: Pick<Ctx, "actor" | "scope">,
  investorId: string,
  match: (input: { kind?: string; accountId?: string; transactionId?: string; subject?: string }) => boolean,
  reason: string,
) {
  const at = nowIso();
  for (const a of db().approvals) {
    if (a.status !== "pending" || a.toolName !== "send_investor_reminder") continue;
    const input = a.input as { investorId?: string; kind?: string; accountId?: string; transactionId?: string; subject?: string };
    if (input.investorId !== investorId || !match(input)) continue;
    a.status = "rejected";
    a.decidedAt = at;
    a.decidedBy = { type: "system", id: "system", name: "Nordhavn portal" };
    a.comment = `Withdrawn automatically: ${reason}.`;
    audit(ctx, "approval.withdraw", "approval", a.id, investorId, `Withdrew the queued reminder "${input.subject ?? a.title}" — ${reason}`, undefined, { feed: false });
  }
}

/**
 * Where an investor should continue: an open change request → the first step it names; a missing step → that step;
 * submitted / approved → the account page (nothing to fill in).
 */
export function continueLinkFor(a: InvestmentAccount): string {
  const crStep = a.onboarding.changeRequests
    .filter((c) => !c.resolvedAt)
    .flatMap((c) => c.fields ?? [])
    .map((f) => f.split(".")[0])
    .find((st) => a.onboarding.sequence.includes(st));
  if (crStep) return `/accounts/${a.id}/onboarding/${crStep}`;
  if (["submitted", "approved", "rejected", "inactive"].includes(a.status)) return `/settings/accounts/${a.id}`;
  const next = a.onboarding.sequence.find((x) => !a.onboarding.completedStepIds.includes(x));
  return `/accounts/${a.id}/onboarding/${next ?? a.onboarding.sequence.at(-1) ?? "account-type"}`;
}
