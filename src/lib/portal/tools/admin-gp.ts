import "server-only";
import { z } from "zod";
import { startAutomation } from "../../automations";
import { displayName } from "../../users";
import { assertAccountAccess, assertRedemptionAccess, assertSubscriptionAccess } from "../access";
import { audit } from "../audit";
import { accountLabel, activity, getOpportunity, investorName, notifyAdmins, opportunityShortName, recomputeHolding, sendToInvestor } from "../common";
import { db, newId, nowIso, settings } from "../db";
import { def, getTool, zLimit, zOpportunityId } from "../registry";
import type { Actor, GpExchange, Holding, InvestmentAccount, Opportunity, PortalDocument, Transaction } from "../types";
import { quarterOf } from "../types";
import { GP_ACTOR, PortalError, addDays, longDate, quarterEnd, round2, today, type Ctx } from "../util";
import { amt, generateDocument, slug } from "./admin-docs";

/**
 * AREA C — GP simulator (SPEC §7 GpExchange). The demo plays the GP (ROYC fund operations): KYC decisions, accepting
 * subscriptions (→ holding + initial capital call), redemptions, payments, and fund-level events — capital calls,
 * distributions and quarterly reports for every Nordhavn holder of a fund (transactions, generated notice PDFs,
 * notifications and emails). KYC change requests delegate to Area B's request_kyc_changes when it exists.
 * Actions are recorded as the GP ("ROYC Fund Operations (GP)") with the advisor who pressed the button in the text.
 */

const FUND_BANK: Record<string, string> = {
  opp_helix8: "DE44 5001 0517 5407 3249 31 (Helix VIII Access SCSp)",
  opp_meridian: "LU28 0019 4006 4475 0000 (Meridian Secondaries Access SCSp)",
  opp_northwind2: "LU12 0010 0012 3456 7891 (Northwind II Access SCSp)",
  opp_copper3: "LU89 0141 1234 5678 9000 USD (Copperline III Access SCSp)",
  opp_aurora: "LU55 0019 2955 7392 2000 (Aurora Private Credit SICAV)",
  opp_fjordline: "LU41 0030 0002 9988 1100 (Fjordline Income SICAV)",
  opp_boreal: "LU77 0024 1100 4400 2200 (Boreal Infrastructure SICAV)",
  opp_kestrel5: "LU63 0141 7777 2026 0005 USD (Kestrel Venture V Access SCSp)",
};

const gpCtx = (ctx: Ctx): Ctx => ({ actor: GP_ACTOR, scope: { kind: "admin" }, approvedBy: ctx.actor.type === "user" ? ctx.actor : undefined });
const by = (ctx: Ctx) => ` (simulated by ${ctx.actor.name})`;
const gpDocActor = "gp";

function latestExchange(kind: GpExchange["kind"], refId: string): GpExchange | undefined {
  return [...db().gpExchanges].reverse().find((g) => g.kind === kind && g.refId === refId);
}

function respond(kind: GpExchange["kind"], refId: string, status: GpExchange["status"], response: string, extra: Partial<GpExchange> = {}) {
  let g = latestExchange(kind, refId);
  if (!g) {
    g = { id: newId("gpx"), kind, refId, payloadSummary: `${kind.replace(/_/g, " ")} ${refId}`, status: "sent", sentAt: nowIso(), direction: "outbound", ...extra };
    db().gpExchanges.push(g);
  }
  g.status = status;
  g.respondedAt = nowIso();
  g.response = response;
  return g;
}

const firstOpenStep = (a: InvestmentAccount) => a.onboarding.sequence.find((x) => !a.onboarding.completedStepIds.includes(x)) ?? a.onboarding.sequence[0] ?? "";

// ---------- notices ----------

async function capitalCallNotice(o: Opportunity, h: Holding, txn: Transaction, purpose: string): Promise<PortalDocument> {
  const s = db();
  const acc = s.accounts.find((a) => a.id === h.accountId)!;
  const priorTotal = round2(s.transactions.filter((t) => t.holdingId === h.id && (t.type === "capital_call" || t.type === "subscription") && t.id !== txn.id && (t.status === "paid" || t.status === "settled")).reduce((a, t) => a + t.amount, 0));
  const pending = round2(s.transactions.filter((t) => t.holdingId === h.id && t.type === "capital_call" && t.id !== txn.id && (t.status === "due" || t.status === "overdue" || t.status === "scheduled")).reduce((a, t) => a + t.amount, 0));
  const calledAfter = round2(priorTotal + pending + txn.amount);
  // One payment reference, printed in the header and in the payment instructions.
  const ref = `${o.shortName.split(" ")[0].toUpperCase()}-${txn.number ? `CC${txn.number}` : "INIT"}-${acc.number}`;
  return generateDocument(
    { title: `${o.shortName} — ${txn.number ? `Capital call notice ${txn.number}` : "Initial capital call notice"}`, category: "capital_call_notice", investorId: h.investorId, accountId: acc.id, holdingId: h.id, opportunityId: o.id, uploadedBy: gpDocActor, date: txn.date },
    [
      { kind: "title", text: txn.number ? `Capital Call Notice No. ${txn.number}` : "Initial Capital Call Notice" },
      { kind: "text", text: `${o.name} — ${o.manager}`, color: "muted" },
      { kind: "space" },
      { kind: "columns", left: [acc.name, `Account ${acc.number}`, "c/o Nordhavn Private Bank"], right: [`Notice date: ${longDate(txn.date)}`, `Payment due: ${longDate(txn.dueDate ?? txn.date)}`, `Reference: ${ref}`] },
      { kind: "space" },
      { kind: "text", text: `In accordance with the limited partnership agreement, the General Partner hereby calls capital ${purpose}.` },
      { kind: "space" },
      {
        kind: "kv",
        rows: [
          ["Commitment", amt(h.currency, h.commitment)],
          ["Called before this notice", amt(h.currency, round2(priorTotal + pending))],
          ["Amount due under this notice", amt(h.currency, txn.amount)],
          ["Total called after this notice", `${amt(h.currency, calledAfter)} (${Math.round((calledAfter / h.commitment) * 1000) / 10}%)`],
          ["Remaining unfunded commitment", amt(h.currency, round2(Math.max(0, h.commitment - calledAfter)))],
        ],
        boldLast: true,
      },
      { kind: "space" },
      { kind: "text", text: "Payment instructions", bold: true },
      { kind: "kv", rows: [["Beneficiary account", FUND_BANK[o.id] ?? "See subscription documents"], ["Payment reference", ref], ["Value date", longDate(txn.dueDate ?? txn.date)]] },
      { kind: "space" },
      { kind: "text", text: "Nordhavn Private Bank will debit the amount from your linked bank account on the due date unless you instruct otherwise. Late payment may incur default interest under the partnership agreement.", size: 9, color: "muted" },
    ],
    { author: o.manager, fileName: `capital-call-${txn.number || "initial"}-${slug(o.shortName)}-${acc.number.toLowerCase()}.pdf` },
  );
}

async function distributionNotice(o: Opportunity, h: Holding, txn: Transaction, income: number, roc: number, gains: number): Promise<PortalDocument> {
  const acc = db().accounts.find((a) => a.id === h.accountId)!;
  const evergreen = o.structure === "evergreen";
  return generateDocument(
    { title: `${o.shortName} — Distribution notice${txn.number ? ` ${txn.number}` : ""}`, category: "distribution_notice", investorId: h.investorId, accountId: acc.id, holdingId: h.id, opportunityId: o.id, uploadedBy: gpDocActor, date: txn.date },
    [
      { kind: "title", text: evergreen ? "Income Distribution Notice" : `Distribution Notice No. ${txn.number ?? 1}` },
      { kind: "text", text: `${o.name} — ${o.manager}`, color: "muted" },
      { kind: "space" },
      { kind: "columns", left: [acc.name, `Account ${acc.number}`], right: [`Payment date: ${longDate(txn.date)}`, `Share class: ${o.shareClasses.find((c) => c.id === h.shareClassId)?.name ?? ""}`] },
      { kind: "space" },
      {
        kind: "table",
        columns: [
          { header: "Component", width: 280 },
          { header: "Amount", width: 140, align: "right" },
        ],
        rows: [...(roc ? [["Return of capital", amt(h.currency, roc)]] : []), ...(gains ? [["Realised gains", amt(h.currency, gains)]] : []), ...(income ? [["Income", amt(h.currency, income)]] : []), ["Total distribution", amt(h.currency, txn.amount)]],
        boldLastRow: true,
      },
      { kind: "space" },
      { kind: "text", text: `Paid to ${acc.bankAccounts.find((b) => b.primary)?.iban ?? acc.bankAccounts[0]?.iban ?? "your registered bank account"}. ${evergreen ? "" : "Distributions are not recallable."}`, size: 9 },
    ],
    { author: o.manager, fileName: `distribution-${txn.number ?? 1}-${slug(o.shortName)}-${acc.number.toLowerCase()}.pdf` },
  );
}

async function quarterlyReportDoc(o: Opportunity, h: Holding, period: string, qe: string, commentary: string, navPerUnit?: number): Promise<PortalDocument> {
  const acc = db().accounts.find((a) => a.id === h.accountId)!;
  const tvpi = h.called > 0 ? (h.nav + h.distributed) / h.called : 0;
  const ever = o.structure === "evergreen";
  return generateDocument(
    { title: `${o.shortName} — Quarterly report ${period}`, category: "quarterly_report", investorId: h.investorId, accountId: acc.id, holdingId: h.id, opportunityId: o.id, uploadedBy: gpDocActor, date: qe, period },
    [
      { kind: "title", text: o.name },
      { kind: "text", text: `Quarterly investor report — ${period} (as of ${longDate(qe)})`, color: "muted" },
      { kind: "space" },
      { kind: "text", text: "Fund update", bold: true },
      { kind: "text", text: commentary },
      { kind: "space" },
      { kind: "text", text: `Your capital account — ${acc.name} (${acc.number})`, bold: true },
      {
        kind: "kv",
        rows: [
          ...(ever
            ? ([
                ["Units held", h.units.toLocaleString("en-US")],
                ["NAV per unit", navPerUnit ? navPerUnit.toFixed(4) : "—"],
              ] as [string, string][])
            : ([["Commitment", amt(h.currency, h.commitment)]] as [string, string][])),
          ["Paid-in capital", amt(h.currency, h.called)],
          ["Distributions to date", amt(h.currency, h.distributed)],
          ["Net asset value", amt(h.currency, h.nav)],
          ...(ever ? [] : ([["Unfunded commitment", amt(h.currency, h.unfunded)]] as [string, string][])),
          ["TVPI", `${tvpi.toFixed(2)}x`],
          ["DPI", `${(h.called > 0 ? h.distributed / h.called : 0).toFixed(2)}x`],
        ],
      },
      { kind: "space" },
      { kind: "text", text: "Valuations are prepared by the manager in accordance with IPEV guidelines and are unaudited for interim periods. Past performance is not a reliable indicator of future results.", size: 8, color: "muted" },
    ],
    { author: o.manager, fileName: `quarterly-report-${period.toLowerCase()}-${slug(o.shortName)}-${acc.number.toLowerCase()}.pdf` },
  );
}

/** Hand newly published documents to the Document Explainer (one run per event; Settings → Automations). */
function explainDocuments(ctx: Ctx, docs: PortalDocument[], label: string, refId: string) {
  if (!docs.length) return null;
  const list = docs.slice(0, 20).map((d) => `- ${d.id} — ${d.title} (${investorName(d.investorId)})`).join("\n");
  const more = docs.length > 20 ? `\n…and ${docs.length - 20} more (list_documents with the opportunity and category finds them).` : "";
  return startAutomation({
    setting: "explainNewDocuments",
    agentId: "document-explainer",
    task: `New documents were published: ${label}. Write a plain-language summary for each document below (read_document, then save_document_summary for that document id):\n${list}${more}`,
    actor: ctx.actor,
    trigger: { kind: "document_published", refId, label },
    runAs: "system",
    investorId: docs.length === 1 ? docs[0].investorId : undefined,
  });
}

const activeHolders = (oppId: string) => db().holdings.filter((h) => h.opportunityId === oppId && h.status === "active");

// =====================================================================
// GP responses
// =====================================================================

def({
  name: "simulate_gp_response",
  title: "GP simulator: respond to a submission",
  category: "GP exchange",
  effect: "draft",
  audience: "admin",
  description:
    "Play the GP (ROYC fund operations) in the demo. kind=kyc (refId = account id/number): acknowledge, approve (account approved, investor active, notified), request_changes (with message and optional fields — delegates to request_kyc_changes) or reject. kind=subscription (refId = sub_…): acknowledge, approve (accepted → holding created; closed-end funds also get the initial equalisation capital call with a generated notice; evergreen funds are settled into units) or reject. kind=redemption (red_…): approve (accepted) or mark_paid (redemption paid, units reduced). kind=payment (txn_… capital call): mark_paid.",
  input: z.object({
    kind: z.enum(["kyc", "subscription", "redemption", "payment"]),
    refId: z.string(),
    decision: z.enum(["acknowledge", "approve", "request_changes", "reject", "mark_paid"]),
    message: z.string().optional().describe("GP's message: change request text, rejection reason or acceptance note"),
    fields: z.array(z.string()).optional().describe("request_changes: 'stepId' or 'stepId.field' the request concerns"),
    initialCallPct: z.number().min(0).max(1).optional().describe("subscription approve, closed-end: initial call as a fraction of commitment (default: the fund's current called % of other holders, or 10%)"),
    dueInDays: z.number().int().min(1).max(60).optional().describe("subscription approve: days until the initial call is due (default 10)"),
  }),
  handler: async (ctx, i) => {
    const g = gpCtx(ctx);
    const s = db();
    if (i.kind === "kyc") {
      const acc = assertAccountAccess(ctx, i.refId);
      if (i.decision === "acknowledge") {
        respond("kyc_package", acc.id, "acknowledged", i.message ?? "Received — in review.", { investorId: acc.investorId });
        audit(g, "gp.kyc_acknowledged", "account", acc.id, acc.investorId, `The GP acknowledged the KYC package for ${acc.number}${by(ctx)}`, undefined, { feed: false });
        return { ok: true, account: acc.number, status: acc.status };
      }
      if (i.decision === "approve") {
        if (!["submitted", "changes_requested"].includes(acc.status)) throw new PortalError(`Only submitted onboardings can be approved (${acc.number} is ${acc.status.replace(/_/g, " ")})`);
        const before = acc.status;
        acc.status = "approved";
        acc.onboarding.decidedAt = nowIso();
        acc.onboarding.gpReference ??= `GP-KYC-${acc.number}`;
        for (const cr of acc.onboarding.changeRequests) cr.resolvedAt ??= nowIso();
        acc.kycExpiresAt ??= addDays(today(), 730);
        acc.activity.push(activity(GP_ACTOR, "onboarding.approved", "KYC approved by the GP", i.message));
        const inv = s.investors.find((x) => x.id === acc.investorId)!;
        if (inv.status === "onboarding" || inv.status === "invited") inv.status = "active";
        respond("kyc_package", acc.id, "accepted", i.message ?? "KYC approved.", { investorId: acc.investorId, gpReference: acc.onboarding.gpReference });
        sendToInvestor(g, inv.id, {
          subject: `Your account ${acc.number} is approved`,
          body: `Good news — the fund administrator has approved the onboarding of ${acc.name} (${acc.number}). You can now invest through this account.${i.message ? `\n\n${i.message}` : ""}`,
          kind: "kyc_approved",
          link: `/settings/accounts/${acc.id}`,
          refId: acc.id,
          notify: { type: "ONBOARDING_APPROVED", title: `Account ${acc.number} approved — you can now invest`, href: `/settings/accounts/${acc.id}` },
        });
        notifyAdmins("ONBOARDING_APPROVED", `KYC approved: ${acc.name} (${acc.number})`, `/admin/accounts/${acc.id}`, { investorId: inv.id });
        audit(g, "onboarding.approved", "account", acc.id, inv.id, `KYC approved for ${acc.name} (${acc.number})${by(ctx)}`, [{ field: "status", from: before, to: "approved" }], { href: `/settings/accounts/${acc.id}` });
        return { ok: true, account: acc.number, status: acc.status };
      }
      if (i.decision === "request_changes") {
        if (!i.message?.trim()) throw new PortalError("A change request needs a message for the investor");
        if (!["submitted", "approved", "changes_requested"].includes(acc.status)) throw new PortalError(`Changes can be requested on submitted onboardings (${acc.number} is ${acc.status.replace(/_/g, " ")})`);
        const reviewer = settings().gpSimulator.reviewerName;
        const t = getTool("request_kyc_changes");
        const parsed = t?.input.safeParse({ accountId: acc.id, message: i.message, fields: i.fields });
        let delegated = false;
        if (t && parsed?.success) {
          await t.handler({ ...g, actor: { ...GP_ACTOR, name: reviewer } as Actor }, parsed.data as never);
          delegated = true;
        }
        if (!delegated || acc.status !== "changes_requested") {
          // Fallback (or complete what the delegate left out): record the change request ourselves.
          if (!acc.onboarding.changeRequests.some((c) => !c.resolvedAt && c.message === i.message)) acc.onboarding.changeRequests.push({ id: newId("chg"), at: nowIso(), by: reviewer, message: i.message, fields: i.fields });
          acc.status = "changes_requested";
          acc.onboarding.updatedAt = nowIso();
          acc.activity.push(activity(GP_ACTOR, "onboarding.changes_requested", "The GP requested changes", i.message));
          if (!delegated) {
            const step = i.fields?.[0]?.split(".")[0] ?? firstOpenStep(acc);
            sendToInvestor(g, acc.investorId, {
              subject: `Action needed: your onboarding (${acc.number})`,
              body: `The fund administrator reviewed your onboarding for ${acc.name} (${acc.number}) and needs the following:\n\n${i.message}\n\nPlease update your onboarding in the portal.`,
              kind: "kyc_changes_requested",
              link: `/accounts/${acc.id}/onboarding/${step}`,
              refId: acc.id,
              notify: { type: "ONBOARDING_CHANGES_REQUESTED", title: `Changes requested on your onboarding (${acc.number})`, href: `/accounts/${acc.id}/onboarding/${step}` },
            });
            notifyAdmins("ONBOARDING_CHANGES_REQUESTED", `GP requested changes: ${acc.name} (${acc.number})`, `/admin/accounts/${acc.id}`, { investorId: acc.investorId });
            audit(g, "onboarding.changes_requested", "account", acc.id, acc.investorId, `The GP requested changes on ${acc.number}: ${i.message}${by(ctx)}`, undefined, { href: `/accounts/${acc.id}/onboarding/${step}` });
          }
        }
        respond("kyc_package", acc.id, "changes_requested", i.message, { investorId: acc.investorId });
        return { ok: true, account: acc.number, status: acc.status, delegatedTo: delegated ? "request_kyc_changes" : undefined };
      }
      if (i.decision === "reject") {
        if (!["submitted", "changes_requested"].includes(acc.status)) throw new PortalError(`Only submitted onboardings can be rejected (${acc.number} is ${acc.status.replace(/_/g, " ")})`);
        const reason = i.message ?? "The fund administrator could not complete the KYC review.";
        acc.status = "rejected";
        acc.onboarding.decidedAt = nowIso();
        acc.activity.push(activity(GP_ACTOR, "onboarding.rejected", "KYC rejected by the GP", reason));
        respond("kyc_package", acc.id, "rejected", reason, { investorId: acc.investorId });
        notifyAdmins("GENERAL", `KYC rejected: ${acc.name} (${acc.number})`, `/admin/accounts/${acc.id}`, { investorId: acc.investorId });
        audit(g, "onboarding.rejected", "account", acc.id, acc.investorId, `KYC rejected for ${acc.number}: ${reason}${by(ctx)}`, [{ field: "status", from: "submitted", to: "rejected" }], { feed: false });
        return { ok: true, account: acc.number, status: acc.status, note: "The investor was not notified automatically — the advisor should call them." };
      }
      throw new PortalError(`Decision ${i.decision} does not apply to KYC`);
    }

    if (i.kind === "subscription") {
      const sub = assertSubscriptionAccess(ctx, i.refId);
      const o = getOpportunity(sub.opportunityId);
      if (i.decision === "acknowledge") {
        sub.gpStatus = "acknowledged";
        respond("subscription", sub.id, "acknowledged", i.message ?? "Received — in review.", { investorId: sub.investorId, opportunityId: o.id });
        audit(g, "gp.subscription_acknowledged", "subscription", sub.id, sub.investorId, `The GP acknowledged the ${o.shortName} subscription${by(ctx)}`, undefined, { feed: false });
        return { ok: true, status: sub.status, gpStatus: sub.gpStatus };
      }
      if (i.decision === "reject") {
        if (!["signed", "submitted_to_gp"].includes(sub.status)) throw new PortalError(`Only signed or submitted subscriptions can be rejected (this one is ${sub.status.replace(/_/g, " ")})`);
        const reason = i.message ?? "The subscription could not be accepted.";
        sub.status = "rejected";
        sub.gpStatus = "rejected";
        sub.updatedAt = nowIso();
        sub.activity.push(activity(GP_ACTOR, "subscription.rejected", "Rejected by the GP", reason));
        respond("subscription", sub.id, "rejected", reason, { investorId: sub.investorId, opportunityId: o.id });
        sendToInvestor(g, sub.investorId, { subject: `Your ${o.shortName} subscription was not accepted`, body: `The fund could not accept your subscription of ${amt(sub.currency, sub.amount)}.\n\nReason: ${reason}\n\nYour advisor will contact you.`, kind: "subscription_update", link: `/opportunities/${o.id}`, refId: sub.id, notify: { type: "SUBSCRIPTION_UPDATE", title: `${o.shortName} subscription not accepted`, href: `/opportunities/${o.id}` } });
        notifyAdmins("SUBSCRIPTION_UPDATE", `GP rejected: ${investorName(sub.investorId)} — ${o.shortName}`, `/admin/subscriptions/${sub.id}`, { investorId: sub.investorId });
        audit(g, "subscription.rejected", "subscription", sub.id, sub.investorId, `The GP rejected the ${o.shortName} subscription: ${reason}${by(ctx)}`, [{ field: "status", from: "submitted_to_gp", to: "rejected" }], { href: `/opportunities/${o.id}` });
        return { ok: true, status: sub.status };
      }
      if (i.decision !== "approve") throw new PortalError(`Decision ${i.decision} does not apply to subscriptions`);
      if (!["signed", "submitted_to_gp"].includes(sub.status)) throw new PortalError(`Only signed or submitted subscriptions can be accepted (this one is ${sub.status.replace(/_/g, " ")})`);
      const acc = s.accounts.find((a) => a.id === sub.accountId)!;
      if (acc.status !== "approved") throw new PortalError(`The KYC of ${acc.number} is not approved yet (${acc.status.replace(/_/g, " ")}) — approve the onboarding first`);
      const t0 = today();
      const evergreen = o.structure === "evergreen";
      const h: Holding = {
        id: newId("hld"),
        accountId: acc.id,
        investorId: sub.investorId,
        opportunityId: o.id,
        shareClassId: sub.shareClassId,
        commitment: sub.amount,
        called: 0,
        distributed: 0,
        nav: 0,
        units: 0,
        unfunded: evergreen ? 0 : sub.amount,
        costBasis: 0,
        currency: sub.currency,
        inceptionDate: t0,
        valuationDate: t0,
        status: "active",
        subscriptionId: sub.id,
        metrics: { tvpi: null, dpi: null, rvpi: null, irr: null, totalReturn: null, calledPct: null },
        navHistory: [],
      };
      s.holdings.push(h);
      const docs: PortalDocument[] = [];
      let callTxn: Transaction | undefined;
      if (evergreen) {
        const navPt = o.navHistory.at(-1);
        const unitPrice = navPt?.nav ?? 100;
        h.units = round2(sub.amount / unitPrice);
        h.nav = round2(h.units * unitPrice);
        h.costBasis = sub.amount;
        s.transactions.push({ id: newId("txn"), holdingId: h.id, accountId: acc.id, investorId: sub.investorId, opportunityId: o.id, type: "subscription", date: t0, amount: sub.amount, currency: sub.currency, status: "settled", description: `Subscription — ${h.units.toLocaleString("en-US")} units at ${unitPrice.toFixed(4)}`, eventId: `evt_${o.id}_sub_${h.id}` });
        h.navHistory = [{ date: t0, nav: h.nav }];
      } else {
        const peers = activeHolders(o.id).filter((x) => x.id !== h.id && x.commitment > 0);
        const peerPct = peers.length ? peers.reduce((a, x) => a + x.called / x.commitment, 0) / peers.length : 0;
        const pct = i.initialCallPct ?? (peerPct > 0.02 ? Math.round(peerPct * 20) / 20 : 0.1);
        const amount = round2(sub.amount * pct);
        if (amount > 0) {
          callTxn = { id: newId("txn"), holdingId: h.id, accountId: acc.id, investorId: sub.investorId, opportunityId: o.id, type: "capital_call", date: t0, dueDate: addDays(t0, i.dueInDays ?? 10), amount, currency: sub.currency, status: "due", description: `Initial capital call — ${Math.round(pct * 100)}% of commitment (equalisation)`, number: 0, eventId: `evt_${o.id}_init_${h.id}` };
          s.transactions.push(callTxn);
          const d = await capitalCallNotice(o, h, callTxn, "to bring your commitment in line with the fund's existing investors (equalisation)");
          callTxn.noticeDocId = d.id;
          docs.push(d);
        }
      }
      recomputeHolding(h);
      const before = sub.status;
      sub.status = "accepted";
      sub.gpStatus = "accepted";
      sub.holdingId = h.id;
      sub.updatedAt = nowIso();
      sub.gpReference ??= `GP-SUB-${sub.id.slice(-6).toUpperCase()}`;
      sub.activity.push(activity(GP_ACTOR, "subscription.accepted", "Accepted by the GP — holding created", i.message));
      respond("subscription", sub.id, "accepted", i.message ?? "Subscription accepted.", { investorId: sub.investorId, opportunityId: o.id, gpReference: sub.gpReference });
      const inv = s.investors.find((x) => x.id === sub.investorId)!;
      if (inv.status !== "active") inv.status = "active";
      sendToInvestor(g, inv.id, {
        subject: `Welcome to ${o.name}`,
        body: `Your subscription of ${amt(sub.currency, sub.amount)} to ${o.name} through ${acc.name} (${acc.number}) has been accepted.${callTxn ? `\n\nThe initial capital call of ${amt(callTxn.currency, callTxn.amount)} is due on ${longDate(callTxn.dueDate!)} — the notice is in your portal.` : `\n\nYou now hold ${h.units.toLocaleString("en-US")} units.`}`,
        kind: "subscription_update",
        link: `/portfolio/${h.id}`,
        refId: sub.id,
        notify: { type: "SUBSCRIPTION_UPDATE", title: `${o.shortName} subscription accepted`, href: `/portfolio/${h.id}` },
      });
      if (callTxn) sendToInvestor(g, inv.id, { subject: `Capital call notice — ${o.shortName}`, body: `An initial capital call of ${amt(callTxn.currency, callTxn.amount)} is due on ${callTxn.dueDate}. The notice is in your Nordhavn Investor Portal.`, kind: "capital_call_notice", link: `/portfolio/${h.id}`, refId: callTxn.id, notify: { type: "CAPITAL_CALL", title: `${o.shortName}: capital call of ${amt(callTxn.currency, callTxn.amount)} due ${callTxn.dueDate}`, href: `/portfolio/${h.id}` } });
      notifyAdmins("SUBSCRIPTION_UPDATE", `GP accepted: ${inv.name} — ${o.shortName} ${amt(sub.currency, sub.amount)}`, `/admin/subscriptions/${sub.id}`, { investorId: inv.id });
      audit(g, "subscription.accepted", "subscription", sub.id, inv.id, `The GP accepted the ${o.shortName} subscription (${amt(sub.currency, sub.amount)}) — holding created${by(ctx)}`, [{ field: "status", from: before, to: "accepted" }], { href: `/portfolio/${h.id}` });
      return { ok: true, status: sub.status, holdingId: h.id, initialCall: callTxn ? { id: callTxn.id, amount: callTxn.amount, currency: callTxn.currency, dueDate: callTxn.dueDate, noticeDocId: callTxn.noticeDocId } : undefined, units: evergreen ? h.units : undefined, documentIds: docs.map((d) => d.id) };
    }

    if (i.kind === "redemption") {
      const r = assertRedemptionAccess(ctx, i.refId);
      const h = s.holdings.find((x) => x.id === r.holdingId)!;
      const o = getOpportunity(r.opportunityId);
      if (i.decision === "approve") {
        if (r.status !== "submitted") throw new PortalError(`Only submitted redemptions can be accepted (this one is ${r.status})`);
        r.status = "accepted";
        r.gpReference ??= `GP-RED-${r.id.slice(-6).toUpperCase()}`;
        respond("redemption", r.id, "accepted", i.message ?? `Accepted for the ${r.dealingDate} dealing date.`, { investorId: r.investorId, opportunityId: o.id });
        sendToInvestor(g, r.investorId, { subject: `${o.shortName}: redemption accepted`, body: `Your redemption request will be executed at the ${longDate(r.dealingDate)} dealing date.`, kind: "subscription_update", link: `/portfolio/${h.id}`, refId: r.id, notify: { type: "REDEMPTION_UPDATE", title: `${o.shortName} redemption accepted`, href: `/portfolio/${h.id}` } });
        audit(g, "redemption.accepted", "redemption", r.id, r.investorId, `The GP accepted the ${o.shortName} redemption${by(ctx)}`, undefined, { href: `/portfolio/${h.id}` });
        return { ok: true, status: r.status };
      }
      if (i.decision === "mark_paid") {
        if (!["submitted", "accepted"].includes(r.status)) throw new PortalError(`Redemption is ${r.status}`);
        const unitPrice = o.navHistory.at(-1)?.nav ?? (h.units ? h.nav / h.units : 1);
        const units = r.units ?? (r.amount ? round2(r.amount / unitPrice) : 0);
        if (units <= 0 || units > h.units + 0.001) throw new PortalError(`Cannot redeem ${units} units (holding has ${h.units})`);
        const amount = round2(r.amount ?? units * unitPrice);
        h.units = round2(h.units - units);
        h.nav = round2(Math.max(0, h.units * unitPrice));
        if (h.units <= 0.001) h.status = "redeemed";
        s.transactions.push({ id: newId("txn"), holdingId: h.id, accountId: h.accountId, investorId: h.investorId, opportunityId: o.id, type: "redemption", date: today(), amount, currency: h.currency, status: "paid", description: `Redemption — ${units.toLocaleString("en-US")} units at ${unitPrice.toFixed(4)}` });
        recomputeHolding(h);
        r.status = "paid";
        respond("redemption", r.id, "accepted", `Paid ${amt(h.currency, amount)}.`, { investorId: r.investorId, opportunityId: o.id });
        sendToInvestor(g, r.investorId, { subject: `${o.shortName}: redemption paid`, body: `${amt(h.currency, amount)} for ${units.toLocaleString("en-US")} units has been paid to your bank account.`, kind: "subscription_update", link: `/portfolio/${h.id}`, refId: r.id, notify: { type: "REDEMPTION_UPDATE", title: `${o.shortName} redemption paid: ${amt(h.currency, amount)}`, href: `/portfolio/${h.id}` } });
        audit(g, "redemption.paid", "redemption", r.id, r.investorId, `Redemption paid: ${amt(h.currency, amount)} (${o.shortName})${by(ctx)}`, undefined, { href: `/portfolio/${h.id}` });
        return { ok: true, status: r.status, amount };
      }
      throw new PortalError(`Decision ${i.decision} does not apply to redemptions`);
    }

    // payment
    if (i.decision !== "mark_paid") throw new PortalError("kind=payment only supports mark_paid");
    const t = s.transactions.find((x) => x.id === i.refId);
    if (!t || t.type !== "capital_call") throw new PortalError(`Capital call ${i.refId} not found`);
    if (!["due", "overdue", "scheduled"].includes(t.status)) throw new PortalError(`The call is already ${t.status}`);
    const before = t.status;
    t.status = "paid";
    const h = s.holdings.find((x) => x.id === t.holdingId);
    if (h) {
      h.nav = round2(h.nav + t.amount);
      h.costBasis = round2(h.costBasis + t.amount);
      recomputeHolding(h);
    }
    audit(g, "capital_call.paid", "transaction", t.id, t.investorId, `Payment received: ${opportunityShortName(t.opportunityId)} capital call of ${amt(t.currency, t.amount)}${by(ctx)}`, [{ field: "status", from: before, to: "paid" }], { href: `/portfolio/${t.holdingId}` });
    return { ok: true, transactionId: t.id, status: t.status };
  },
  // An accepted subscription publishes its confirmation and first capital call notice: hand them to the Document Explainer.
  after: (ctx, i, r) => {
    const ids = (r as { documentIds?: string[] } | undefined)?.documentIds;
    if (i.kind !== "subscription" || !ids?.length) return null;
    const docs = db().documents.filter((d) => ids.includes(d.id));
    return explainDocuments(ctx, docs, `accepted subscription ${i.refId}`, i.refId);
  },
});

// =====================================================================
// Fund-level events
// =====================================================================

def({
  name: "issue_capital_call",
  title: "GP simulator: issue a capital call",
  category: "GP exchange",
  effect: "draft",
  audience: "admin",
  description:
    "Play the GP issuing a capital call for a closed-end fund: every Nordhavn holder with unfunded commitment gets a capital call transaction (pct × commitment, capped at their unfunded), a generated notice PDF, a portal notification and an email. Starts the Document Explainer on the notices (if enabled).",
  input: z.object({
    opportunityId: zOpportunityId,
    pctOfCommitment: z.number().min(0.005).max(1).describe("Fraction of each holder's commitment, e.g. 0.05 for 5%"),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Payment due date (default in 14 days)"),
    purpose: z.string().optional().describe("What the call finances, e.g. 'to fund the acquisition of Arctic Analytics AS'"),
  }),
  handler: async (ctx, i) => {
    const o = getOpportunity(i.opportunityId);
    if (o.structure !== "closed_end") throw new PortalError(`${o.name} is an evergreen fund — it does not issue capital calls`);
    const s = db();
    const t0 = today();
    const due = i.dueDate ?? addDays(t0, 14);
    if (due < t0) throw new PortalError("The due date is in the past");
    const n = Math.max(0, ...s.transactions.filter((t) => t.opportunityId === o.id && t.type === "capital_call").map((t) => t.number ?? 0)) + 1;
    const eventId = `evt_${o.id}_call_${n}`;
    const purpose = i.purpose?.trim() ? i.purpose.trim().replace(/^to\s+/i, "to ") : "for the investments and expenses of the fund";
    const docs: PortalDocument[] = [];
    const lines: Transaction[] = [];
    for (const h of activeHolders(o.id)) {
      const pending = s.transactions.filter((t) => t.holdingId === h.id && t.type === "capital_call" && ["due", "overdue", "scheduled"].includes(t.status)).reduce((a, t) => a + t.amount, 0);
      const amount = round2(Math.min(h.commitment * i.pctOfCommitment, Math.max(0, h.unfunded - pending)));
      if (amount < 1) continue;
      const txn: Transaction = { id: newId("txn"), holdingId: h.id, accountId: h.accountId, investorId: h.investorId, opportunityId: o.id, type: "capital_call", date: t0, dueDate: due, amount, currency: h.currency, status: "due", description: `Capital call ${n} — ${Math.round(i.pctOfCommitment * 1000) / 10}% of commitment`, number: n, eventId };
      s.transactions.push(txn);
      const d = await capitalCallNotice(o, h, txn, purpose);
      txn.noticeDocId = d.id;
      docs.push(d);
      lines.push(txn);
      sendToInvestor(gpCtx(ctx), h.investorId, {
        subject: `Capital call notice — ${o.shortName}`,
        body: `${o.name} has issued capital call ${n}. ${amt(h.currency, amount)} is due on ${longDate(due)} for ${accountLabel(h.accountId)}. The notice is in your Nordhavn Investor Portal.`,
        kind: "capital_call_notice",
        link: `/portfolio/${h.id}`,
        refId: txn.id,
        notify: { type: "CAPITAL_CALL", title: `${o.shortName}: capital call of ${amt(h.currency, amount)} due ${due}`, href: `/portfolio/${h.id}` },
      });
      audit(gpCtx(ctx), "capital_call.issued", "transaction", txn.id, h.investorId, `${o.shortName} capital call ${n}: ${amt(h.currency, amount)} due ${due}`, undefined, { href: `/portfolio/${h.id}` });
    }
    if (!lines.length) throw new PortalError(`No Nordhavn holder of ${o.name} has unfunded commitment left to call`);
    const total = round2(lines.reduce((a, t) => a + t.amount, 0));
    db().gpExchanges.push({ id: newId("gpx"), kind: "capital_call", refId: o.id, opportunityId: o.id, payloadSummary: `${o.shortName}: capital call ${n} for ${lines.length} Nordhavn holder(s), total ${amt(o.currency, total)}, due ${due}`, status: "accepted", sentAt: nowIso(), direction: "inbound", gpReference: eventId.toUpperCase() });
    notifyAdmins("CAPITAL_CALL", `${o.shortName} capital call ${n}: ${lines.length} holders, ${amt(o.currency, total)} due ${due}`, `/admin/capital-activity?opportunityId=${o.id}`);
    audit(ctx, "gp.capital_call", "opportunity", o.id, undefined, `GP simulator: issued ${o.shortName} capital call ${n} (${Math.round(i.pctOfCommitment * 1000) / 10}%) to ${lines.length} holders, total ${amt(o.currency, total)}`, undefined, { feed: false });
    return { opportunity: o.name, callNumber: n, eventId, dueDate: due, holders: lines.length, total, currency: o.currency, transactions: lines.map((t) => ({ id: t.id, investor: investorName(t.investorId), amount: t.amount, noticeDocId: t.noticeDocId })), documentIds: docs.map((d) => d.id) };
  },
  after: (ctx, i, r) => {
    const res = r as { documentIds: string[]; callNumber: number };
    const docs = db().documents.filter((d) => res.documentIds.includes(d.id));
    return explainDocuments(ctx, docs, `${opportunityShortName(i.opportunityId)} capital call ${res.callNumber} notices`, i.opportunityId);
  },
});

def({
  name: "issue_distribution",
  title: "GP simulator: issue a distribution",
  category: "GP exchange",
  effect: "draft",
  audience: "admin",
  description:
    "Play the GP paying a distribution to every Nordhavn holder of a fund: closed-end = pct × commitment (split into return of capital, gains and income; NAV reduced accordingly), evergreen = pct × NAV as an income distribution. Creates the transactions (paid, or scheduled for a future payment date), generated notice PDFs, notifications and emails. Starts the Document Explainer on the notices (if enabled).",
  input: z.object({
    opportunityId: zOpportunityId,
    pct: z.number().min(0.001).max(1).describe("Closed-end: fraction of commitment; evergreen: fraction of current NAV (e.g. 0.012 for a 1.2% quarterly income distribution)"),
    paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Default today"),
    note: z.string().optional().describe("What is being distributed, e.g. 'proceeds from the sale of Baltic Freight Systems'"),
  }),
  handler: async (ctx, i) => {
    const o = getOpportunity(i.opportunityId);
    const s = db();
    const t0 = today();
    const date = i.paymentDate ?? t0;
    const evergreen = o.structure === "evergreen";
    const n = Math.max(0, ...s.transactions.filter((t) => t.opportunityId === o.id && t.type === "distribution").map((t) => t.number ?? 0)) + 1;
    const eventId = evergreen ? `evt_${o.id}_inc_${quarterOf(date)}_${n}` : `evt_${o.id}_dist_${n}`;
    const docs: PortalDocument[] = [];
    const lines: Transaction[] = [];
    for (const h of activeHolders(o.id)) {
      const base = evergreen ? h.nav : h.commitment;
      const amount = round2(base * i.pct);
      if (amount < 1) continue;
      const income = evergreen ? amount : round2(amount * 0.25);
      const roc = evergreen ? 0 : round2(amount * 0.5);
      const gains = round2(amount - income - roc);
      const txn: Transaction = { id: newId("txn"), holdingId: h.id, accountId: h.accountId, investorId: h.investorId, opportunityId: o.id, type: "distribution", date, amount, currency: h.currency, status: date <= t0 ? "paid" : "scheduled", description: evergreen ? `Income distribution ${quarterOf(date)}` : `Distribution ${n} — ${Math.round(i.pct * 1000) / 10}% of commitment${i.note ? ` (${i.note})` : ""}`, number: n, eventId };
      s.transactions.push(txn);
      if (!evergreen && txn.status === "paid") h.nav = round2(Math.max(0, h.nav - amount));
      recomputeHolding(h);
      const d = await distributionNotice(o, h, txn, income, roc, gains);
      txn.noticeDocId = d.id;
      docs.push(d);
      lines.push(txn);
      sendToInvestor(gpCtx(ctx), h.investorId, {
        subject: `Distribution notice — ${o.shortName}`,
        body: `${o.name} ${txn.status === "paid" ? "has paid" : "will pay"} a distribution of ${amt(h.currency, amount)} to ${accountLabel(h.accountId)} on ${longDate(date)}.${i.note ? ` ${i.note}.` : ""} The notice is in your Nordhavn Investor Portal.`,
        kind: "distribution_notice",
        link: `/portfolio/${h.id}`,
        refId: txn.id,
        notify: { type: "DISTRIBUTION", title: `${o.shortName}: distribution of ${amt(h.currency, amount)}`, href: `/portfolio/${h.id}` },
      });
      audit(gpCtx(ctx), "distribution.issued", "transaction", txn.id, h.investorId, `${o.shortName} distribution: ${amt(h.currency, amount)} on ${date}`, undefined, { href: `/portfolio/${h.id}` });
    }
    if (!lines.length) throw new PortalError(`${o.name} has no active Nordhavn holders`);
    const total = round2(lines.reduce((a, t) => a + t.amount, 0));
    s.gpExchanges.push({ id: newId("gpx"), kind: "distribution", refId: o.id, opportunityId: o.id, payloadSummary: `${o.shortName}: ${evergreen ? "income distribution" : `distribution ${n}`} for ${lines.length} Nordhavn holder(s), total ${amt(o.currency, total)}`, status: "accepted", sentAt: nowIso(), direction: "inbound", gpReference: eventId.toUpperCase() });
    notifyAdmins("DISTRIBUTION", `${o.shortName} distribution: ${lines.length} holders, ${amt(o.currency, total)}`, `/admin/capital-activity?type=distribution&opportunityId=${o.id}`);
    audit(ctx, "gp.distribution", "opportunity", o.id, undefined, `GP simulator: issued a ${o.shortName} distribution to ${lines.length} holders, total ${amt(o.currency, total)}`, undefined, { feed: false });
    return { opportunity: o.name, number: n, paymentDate: date, holders: lines.length, total, currency: o.currency, transactions: lines.map((t) => ({ id: t.id, investor: investorName(t.investorId), amount: t.amount, status: t.status })), documentIds: docs.map((d) => d.id) };
  },
  after: (ctx, i, r) => {
    const res = r as { documentIds: string[] };
    return explainDocuments(ctx, db().documents.filter((d) => res.documentIds.includes(d.id)), `${opportunityShortName(i.opportunityId)} distribution notices`, i.opportunityId);
  },
});

def({
  name: "publish_quarterly_report",
  title: "GP simulator: publish a quarterly report",
  category: "GP exchange",
  effect: "draft",
  audience: "admin",
  description:
    "Play the GP publishing a quarterly report for a fund: revalues every Nordhavn holding by navChangePct (evergreen: adds a NAV per unit point), generates a personal quarterly report PDF per holder, notifies and emails them, and triggers document_published (the Document Explainer summarises the reports when enabled).",
  input: z.object({
    opportunityId: zOpportunityId,
    period: z.string().regex(/^\d{4}-Q[1-4]$/).optional().describe("e.g. 2026-Q3 (default: the last completed quarter)"),
    navChangePct: z.number().min(-0.5).max(0.5).optional().describe("Change in NAV over the quarter, e.g. 0.021 for +2.1% (default 0)"),
    commentary: z.string().optional().describe("Fund update paragraph for the report (default: a generic manager update)"),
  }),
  handler: async (ctx, i) => {
    const o = getOpportunity(i.opportunityId);
    const s = db();
    const lastQe = quarterEnd(addDays(quarterEnd(today()), -95));
    const period = i.period ?? quarterOf(lastQe);
    const [y, q] = period.split("-Q").map(Number);
    const qe = quarterEnd(`${y}-${String(q * 3).padStart(2, "0")}-01`);
    if (qe > today()) throw new PortalError(`${period} has not ended yet`);
    // A quarter is reported once: publishing it again would revalue every holding a second time.
    const already = s.documents.find((d) => d.category === "quarterly_report" && d.opportunityId === o.id && d.period === period);
    if (already) throw new PortalError(`The ${o.shortName} ${period} report was already published on ${already.uploadedAt.slice(0, 10)} — choose a later quarter that has ended`);
    const chg = i.navChangePct ?? 0;
    const commentary = i.commentary?.trim() || `${o.manager} reports on ${o.name} for ${period}. ${o.tagline}. The portfolio was revalued by ${chg >= 0 ? "+" : ""}${(chg * 100).toFixed(1)}% over the quarter.`;
    let navPerUnit: number | undefined;
    if (o.structure === "evergreen") {
      const prev = [...o.navHistory].reverse().find((p) => p.date <= qe) ?? o.navHistory.at(-1);
      navPerUnit = round2((prev?.nav ?? 100) * (1 + chg) * 10000) / 10000;
      const existing = o.navHistory.find((p) => p.date === qe);
      if (existing) existing.nav = navPerUnit;
      else {
        o.navHistory.push({ date: qe, nav: navPerUnit });
        o.navHistory.sort((a, b) => a.date.localeCompare(b.date));
      }
    }
    const docs: PortalDocument[] = [];
    for (const h of activeHolders(o.id)) {
      if (h.inceptionDate > qe) continue;
      h.nav = navPerUnit ? round2(h.units * navPerUnit) : round2(h.nav * (1 + chg));
      if (h.valuationDate < qe) h.valuationDate = qe;
      h.navHistory = [...(h.navHistory ?? []).filter((p) => p.date !== qe), { date: qe, nav: h.nav }].sort((a, b) => a.date.localeCompare(b.date));
      recomputeHolding(h);
      const d = await quarterlyReportDoc(o, h, period, qe, commentary, navPerUnit);
      docs.push(d);
      sendToInvestor(gpCtx(ctx), h.investorId, {
        subject: `New quarterly report — ${o.shortName} ${period}`,
        body: `The ${period} quarterly report for ${o.name} is available in your Nordhavn Investor Portal. Your NAV as of ${longDate(qe)}: ${amt(h.currency, h.nav)}.`,
        kind: "report_available",
        link: `/documents?doc=${d.id}`,
        refId: d.id,
        notify: { type: "DOCUMENT_PUBLISHED", title: `New document: ${d.title}`, href: `/documents?doc=${d.id}` },
      });
      audit(gpCtx(ctx), "document.published", "document", d.id, h.investorId, `Published ${d.title}`, undefined, { href: `/documents?doc=${d.id}` });
    }
    if (!docs.length) throw new PortalError(`${o.name} has no Nordhavn holders invested before ${qe}`);
    s.gpExchanges.push({ id: newId("gpx"), kind: "report", refId: o.id, opportunityId: o.id, payloadSummary: `${o.shortName}: quarterly report ${period} for ${docs.length} Nordhavn holder(s), NAV ${chg >= 0 ? "+" : ""}${(chg * 100).toFixed(1)}%`, status: "accepted", sentAt: nowIso(), direction: "inbound", gpReference: `RPT-${o.shortName.split(" ")[0].toUpperCase()}-${period}` });
    notifyAdmins("DOCUMENT_PUBLISHED", `${o.shortName} quarterly report ${period} published to ${docs.length} holders`, `/admin/opportunities/${o.id}`);
    audit(ctx, "gp.quarterly_report", "opportunity", o.id, undefined, `GP simulator: published the ${o.shortName} ${period} report to ${docs.length} holders (NAV ${chg >= 0 ? "+" : ""}${(chg * 100).toFixed(1)}%)`, undefined, { feed: false });
    return { opportunity: o.name, period, asOf: qe, navChangePct: chg, navPerUnit, holders: docs.length, documentIds: docs.map((d) => d.id) };
  },
  after: (ctx, i, r) => {
    const res = r as { documentIds: string[]; period: string };
    return explainDocuments(ctx, db().documents.filter((d) => res.documentIds.includes(d.id)), `${opportunityShortName(i.opportunityId)} quarterly report ${res.period}`, i.opportunityId);
  },
});

// =====================================================================
// Reads
// =====================================================================

def({
  name: "list_gp_exchanges",
  title: "List GP exchanges",
  category: "GP exchange",
  effect: "read",
  audience: "admin",
  description: "The simulated integration log with the GP: outbound submissions (KYC packages, subscriptions, redemptions) with their status and the GP's response, and inbound events the GP issued (capital calls, distributions, reports). Filter by kind, status, direction, investor or reference.",
  input: z.object({ kind: z.enum(["kyc_package", "subscription", "redemption", "capital_call", "distribution", "report"]).optional(), status: z.enum(["sent", "acknowledged", "accepted", "changes_requested", "rejected"]).optional(), direction: z.enum(["outbound", "inbound"]).optional(), investorId: z.string().optional(), refId: z.string().optional(), limit: zLimit }),
  handler: (_ctx, i) =>
    db()
      .gpExchanges.filter((g) => (!i.kind || g.kind === i.kind) && (!i.status || g.status === i.status) && (!i.direction || g.direction === i.direction) && (!i.investorId || g.investorId === i.investorId) && (!i.refId || g.refId === i.refId))
      .sort((a, b) => (b.respondedAt ?? b.sentAt).localeCompare(a.respondedAt ?? a.sentAt))
      .slice(0, i.limit ?? 200)
      .map((g) => ({ ...g, investor: g.investorId ? investorName(g.investorId) : undefined, opportunity: g.opportunityId ? opportunityShortName(g.opportunityId) : undefined })),
});

def({
  name: "get_gp_simulator_queue",
  title: "GP simulator: what is waiting for the GP",
  category: "GP exchange",
  effect: "read",
  audience: "admin",
  description: "Everything the simulated GP can act on: KYC packages submitted (and change requests outstanding), signed/submitted subscriptions, submitted/accepted redemptions, open capital calls (due/overdue), and per closed-end/evergreen fund the number of Nordhavn holders, unfunded commitment and last call/report.",
  input: z.object({}),
  handler: () => {
    const s = db();
    return {
      kyc: s.accounts
        .filter((a) => a.status === "submitted" || a.status === "changes_requested")
        .map((a) => ({ id: a.id, number: a.number, name: a.name, investorId: a.investorId, investor: investorName(a.investorId), status: a.status, submittedAt: a.onboarding.submittedAt, gpStatus: latestExchange("kyc_package", a.id)?.status, precheckAttention: a.onboarding.precheck?.findings.filter((f) => f.level === "attention").length, openChangeRequests: a.onboarding.changeRequests.filter((c) => !c.resolvedAt).length })),
      subscriptions: s.subscriptions
        .filter((x) => x.status === "signed" || x.status === "submitted_to_gp")
        .map((x) => ({ id: x.id, investorId: x.investorId, investor: investorName(x.investorId), account: accountLabel(x.accountId), accountApproved: s.accounts.find((a) => a.id === x.accountId)?.status === "approved", opportunityId: x.opportunityId, opportunity: opportunityShortName(x.opportunityId), amount: x.amount, currency: x.currency, status: x.status, gpStatus: x.gpStatus, signedAt: x.signedAt, submittedAt: x.submittedAt })),
      redemptions: s.redemptions.filter((r) => r.status === "submitted" || r.status === "accepted").map((r) => ({ id: r.id, investor: investorName(r.investorId), opportunity: opportunityShortName(r.opportunityId), units: r.units, amount: r.amount, currency: r.currency, status: r.status, dealingDate: r.dealingDate })),
      openCalls: s.transactions
        .filter((t) => t.type === "capital_call" && ["due", "overdue", "scheduled"].includes(t.status))
        .sort((a, b) => (a.dueDate ?? a.date).localeCompare(b.dueDate ?? b.date))
        .map((t) => ({ id: t.id, investorId: t.investorId, investor: investorName(t.investorId), opportunity: opportunityShortName(t.opportunityId), amount: t.amount, currency: t.currency, dueDate: t.dueDate, status: t.status })),
      funds: s.opportunities.map((o) => {
        const hs = activeHolders(o.id);
        const calls = s.transactions.filter((t) => t.opportunityId === o.id && t.type === "capital_call").sort((a, b) => b.date.localeCompare(a.date));
        const reports = s.documents.filter((d) => d.opportunityId === o.id && d.category === "quarterly_report").sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
        return { id: o.id, name: o.name, shortName: o.shortName, structure: o.structure, currency: o.currency, status: o.status, holders: hs.length, commitment: round2(hs.reduce((a, h) => a + h.commitment, 0)), unfunded: round2(hs.reduce((a, h) => a + h.unfunded, 0)), nav: round2(hs.reduce((a, h) => a + h.nav, 0)), lastCall: calls[0] ? { date: calls[0].date, number: calls[0].number } : undefined, lastReport: reports[0]?.period, latestNavPerUnit: o.navHistory.at(-1) };
      }),
      reviewerName: settings().gpSimulator.reviewerName,
      advisor: displayName("advisor"),
    };
  },
});
