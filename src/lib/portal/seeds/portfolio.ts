import "server-only";
import { audit } from "../audit";
import { recomputeHolding } from "../common";
import { db, newId } from "../db";
import { ADVISOR, ADVISOR2, GP, SEED_TODAY, ago, agoIso, chance, int, nice, pick, rand, sid, userAt } from "./kit";
import type { Actor, Currency, Holding, InvestmentAccount, Investor, ISODate, Opportunity, Subscription, SubscriptionStatus, Transaction } from "../types";
import { quarterOf } from "../types";
import { addDays, daysBetween, longDate, quarterEnd, round2 } from "../util";
import { ACCOUNT_PLANS } from "./investors";
import { OPP } from "./opportunities";
import { amt, seedDocument } from "./pdf";

/** The one payment reference of a capital call notice (header and payment instructions). */
const callRef = (shortName: string, n: number | undefined, accNumber: string) => `${shortName.split(" ")[0].toUpperCase()}-${n ? `CC${n}` : "INIT"}-${accNumber}`;

/**
 * Holdings with transaction histories (SPEC §7): fund-level capital call / distribution schedules for the closed-end
 * funds (every holder gets a line of each event after their inception), monthly-NAV evergreen holdings with
 * subscriptions and quarterly income distributions, an upcoming Northwind and Copperline call (next 30 days), a
 * recent Helix call one holder has not paid (overdue), accepted subscriptions per holding plus open subscriptions in
 * every state, a couple of redemptions, and generated notices / quarterly reports / statements.
 */

export const ERIK = "inv_lindqvist";
export const SOFIA = "inv_andersen";

interface ClosedPlan {
  startDays: number;
  calls: number[];
  callEndDays: number;
  dists: number[];
  distStartDays: number;
  distEndDays: number;
  tvpi: number;
  /** A last paid (or overdue) call before the upcoming one. */
  recent?: { pct: number; noticeDaysAgo: number; dueDaysAgo: number };
  upcoming?: { pct: number; noticeDaysAgo: number; dueInDays: number };
  purpose: string;
}

const CLOSED: Record<string, ClosedPlan> = {
  [OPP.helix]: {
    startDays: 1500,
    calls: [0.12, 0.1, 0.11, 0.09, 0.1, 0.08, 0.08, 0.07, 0.07],
    callEndDays: 120,
    dists: [0.04, 0.06, 0.05, 0.08, 0.06, 0.06],
    distStartDays: 650,
    distEndDays: 45,
    tvpi: 1.48,
    recent: { pct: 0.03, noticeDaysAgo: 25, dueDaysAgo: 4 },
    purpose: "follow-on investment in Nordlys Software and management fees for the quarter",
  },
  [OPP.meridian]: {
    startDays: 1900,
    calls: [0.25, 0.2, 0.15, 0.12, 0.1, 0.08],
    callEndDays: 1100,
    dists: [0.05, 0.07, 0.08, 0.1, 0.09, 0.08, 0.1, 0.09, 0.08],
    distStartDays: 1300,
    distEndDays: 60,
    tvpi: 1.38,
    purpose: "acquisition of a portfolio of LP interests",
  },
  [OPP.northwind]: {
    startDays: 700,
    calls: [0.1, 0.08, 0.09, 0.07, 0.06, 0.05],
    callEndDays: 95,
    dists: [0.01, 0.012],
    distStartDays: 250,
    distEndDays: 70,
    tvpi: 1.1,
    upcoming: { pct: 0.08, noticeDaysAgo: 6, dueInDays: 12 },
    purpose: "acquisition of the Vindeby onshore wind portfolio (DK) and fund expenses",
  },
  [OPP.copper]: {
    startDays: 330,
    calls: [0.08, 0.07],
    callEndDays: 100,
    dists: [],
    distStartDays: 0,
    distEndDays: 0,
    tvpi: 1.04,
    upcoming: { pct: 0.1, noticeDaysAgo: 3, dueInDays: 24 },
    purpose: "new investment in Arctic Analytics AS and management fees",
  },
};

/** Distribution yield per quarter for distributing evergreen share classes. */
const EVERGREEN_YIELD: Record<string, number> = { sc_au_d: 0.018, sc_fj_d: 0.013 };

const FUND_BANK: Record<string, string> = {
  [OPP.helix]: "DE44 5001 0517 5407 3249 31 (Helix VIII Access SCSp)",
  [OPP.meridian]: "LU28 0019 4006 4475 0000 (Meridian Secondaries Access SCSp)",
  [OPP.northwind]: "LU12 0010 0012 3456 7891 (Northwind II Access SCSp)",
  [OPP.copper]: "LU89 0141 1234 5678 9000 USD (Copperline III Access SCSp)",
  [OPP.aurora]: "LU55 0019 2955 7392 2000 (Aurora Private Credit SICAV)",
  [OPP.fjord]: "LU41 0030 0002 9988 1100 (Fjordline Income SICAV)",
  [OPP.boreal]: "LU77 0024 1100 4400 2200 (Boreal Infrastructure SICAV)",
};

const COMMENTARY: Record<string, string> = {
  [OPP.helix]: "The fund is fully invested across 14 companies. Two exits were completed in the period (Baltic Freight Systems and Sundby Health), returning 2.1x invested capital. Portfolio EBITDA grew 11% year on year.",
  [OPP.meridian]: "The secondaries portfolio continued to distribute as underlying managers realised mature assets. The portfolio is 96% cash-flow positive; NAV discount at acquisition continues to unwind.",
  [OPP.northwind]: "Construction of the Vindeby wind portfolio is on schedule. The district heating platform in Tampere delivered revenue ahead of budget; 72% of revenues are contracted or regulated.",
  [OPP.copper]: "The fund made its second and third investments (Arctic Analytics AS and Lumen Payments). Deployment is in line with plan at 15% of commitments.",
  [OPP.aurora]: "The loan book of 86 senior secured loans had no new defaults in the quarter. Average spread was E+575bp; the distributing class paid its quarterly income distribution.",
  [OPP.fjord]: "Occupancy across the 31 Nordic logistics and residential assets was 97%. Rental income grew 4.2% with CPI indexation.",
  [OPP.boreal]: "Monthly NAV progressed steadily; the portfolio added a stake in a Spanish fibre network. Inflation linkage remained above 70% of revenues.",
};

// ---------- holding plans ----------

interface HoldingPlan {
  accountId: string;
  opportunityId: string;
  shareClassId?: string;
  commitment: number;
  inceptionDays?: number;
}

const ERIK_HOLDINGS: HoldingPlan[] = [
  { accountId: "acc_lindqvist_ind", opportunityId: OPP.helix, shareClassId: "sc_h8_a", commitment: 250_000, inceptionDays: 1450 },
  { accountId: "acc_lindqvist_ind", opportunityId: OPP.northwind, shareClassId: "sc_nw_a", commitment: 300_000, inceptionDays: 690 },
  { accountId: "acc_lindqvist_ind", opportunityId: OPP.aurora, shareClassId: "sc_au_d", commitment: 150_000, inceptionDays: 820 },
  { accountId: "acc_lindqvist_ind", opportunityId: OPP.meridian, shareClassId: "sc_me_a", commitment: 200_000, inceptionDays: 1478 },
  { accountId: "acc_lindqvist_ab", opportunityId: OPP.copper, shareClassId: "sc_cu_a", commitment: 400_000, inceptionDays: 320 },
  { accountId: "acc_lindqvist_ab", opportunityId: OPP.boreal, shareClassId: "sc_bo_a", commitment: 250_000, inceptionDays: 560 },
];

function fundStartDays(o: Opportunity): number {
  const c = CLOSED[o.id];
  if (c) return c.startDays;
  return daysBetween(o.navHistory[0]?.date ?? SEED_TODAY, SEED_TODAY);
}

/** Pick funds for an approved account that is not Erik's. */
function planFor(acc: InvestmentAccount, inv: Investor, n: number): HoldingPlan[] {
  const ageDays = daysBetween(acc.createdAt.slice(0, 10), SEED_TODAY);
  const joinDays = ageDays - 45;
  const professional = acc.kycSummary.professionalStatus !== "well_informed" && acc.kycSummary.professionalStatus !== "retail";
  const s = db();
  const candidates = s.opportunities.filter((o) => {
    if (o.status === "upcoming") return false;
    if (o.eligibility === "professional" && !professional) return false;
    if (o.status === "closed") {
      const closingDays = daysBetween(o.closingDate ?? SEED_TODAY, SEED_TODAY);
      return joinDays > closingDays + 20;
    }
    return joinDays > 60;
  });
  const out: HoldingPlan[] = [];
  const pool = [...candidates];
  while (out.length < n && pool.length) {
    const o = pool.splice(Math.floor(rand() * pool.length), 1)[0];
    const big = inv.type === "organization" || inv.investableAssets > 5_000_000;
    const sc = o.shareClasses.length > 1 && big && chance(0.4) ? o.shareClasses[1] : o.shareClasses[0];
    const base = big ? 250_000 + rand() * 1_500_000 : 50_000 + rand() * 400_000;
    const commitment = Math.max(sc.min, nice(base, o.structure === "evergreen" ? 5_000 : 25_000));
    const latest = Math.min(fundStartDays(o) - 10, joinDays);
    const earliest = o.status === "closed" ? daysBetween(o.closingDate ?? SEED_TODAY, SEED_TODAY) + 5 : 40;
    out.push({ accountId: acc.id, opportunityId: o.id, shareClassId: sc.id, commitment, inceptionDays: Math.max(earliest, latest - int(0, Math.max(0, Math.floor((latest - earliest) / 2)))) });
  }
  return out;
}

// ---------- seeding ----------

interface NoticeTask {
  kind: "call" | "dist";
  txn: Transaction;
  holding: Holding;
}

export async function seedPortfolio() {
  const s = db();
  const plans: HoldingPlan[] = [...ERIK_HOLDINGS];
  for (const acc of s.accounts) {
    if (acc.investorId === ERIK || acc.status !== "approved") continue;
    const ap = ACCOUNT_PLANS.get(acc.id);
    const inv = s.investors.find((i) => i.id === acc.investorId)!;
    plans.push(...planFor(acc, inv, ap?.holdings ?? 1));
  }

  const notices: NoticeTask[] = [];
  let overdueAssigned = false;
  for (const p of plans) {
    const acc = s.accounts.find((a) => a.id === p.accountId)!;
    const inv = s.investors.find((i) => i.id === acc.investorId)!;
    const o = s.opportunities.find((x) => x.id === p.opportunityId)!;
    const inceptionDays = p.inceptionDays ?? Math.min(fundStartDays(o) - 10, 400);
    const inception = ago(inceptionDays);
    const sc = o.shareClasses.find((c) => c.id === p.shareClassId) ?? o.shareClasses[0];
    const h: Holding = {
      id: sid("hld"),
      accountId: acc.id,
      investorId: inv.id,
      opportunityId: o.id,
      shareClassId: sc.id,
      commitment: p.commitment,
      called: 0,
      distributed: 0,
      nav: 0,
      units: 0,
      unfunded: 0,
      costBasis: 0,
      currency: sc.currency as Currency,
      inceptionDate: inception,
      valuationDate: SEED_TODAY,
      status: "active",
      metrics: { tvpi: null, dpi: null, rvpi: null, irr: null, totalReturn: null, calledPct: null },
    };
    s.holdings.push(h);
    const subscription = acceptedSubscription(inv, acc, o, h, inceptionDays);
    h.subscriptionId = subscription.id;

    const txns: Transaction[] = [];
    const line = (t: Omit<Transaction, "id" | "holdingId" | "accountId" | "investorId" | "opportunityId" | "currency">): Transaction => {
      const x: Transaction = { id: sid("txn"), holdingId: h.id, accountId: acc.id, investorId: inv.id, opportunityId: o.id, currency: h.currency, ...t };
      txns.push(x);
      s.transactions.push(x);
      return x;
    };

    const closed = CLOSED[o.id];
    if (closed) {
      // Fund-level calls (evenly spaced) — the holder joins at inception and pays the earlier calls as a catch-up.
      const callDays = spread(closed.startDays, closed.callEndDays, closed.calls.length);
      let catchUp = 0;
      let firstCallDone = false;
      closed.calls.forEach((pct, i) => {
        const due = callDays[i];
        if (due > inceptionDays) {
          catchUp += pct;
          return;
        }
        const total = pct + (firstCallDone ? 0 : catchUp);
        const t = line({
          type: "capital_call",
          date: ago(due),
          dueDate: ago(due),
          amount: round2(h.commitment * total),
          status: "paid",
          description: `Capital call ${i + 1} — ${Math.round(pct * 100)}% of commitment${!firstCallDone && catchUp > 0 ? ` (incl. ${Math.round(catchUp * 100)}% equalisation for earlier calls)` : ""}`,
          number: i + 1,
          eventId: `evt_${o.id}_call_${i + 1}`,
        });
        void t;
        firstCallDone = true;
      });
      if (!firstCallDone && catchUp > 0) {
        line({ type: "capital_call", date: inception, dueDate: inception, amount: round2(h.commitment * catchUp), status: "paid", description: `Initial capital call — ${Math.round(catchUp * 100)}% of commitment (equalisation)`, number: 0, eventId: `evt_${o.id}_init_${h.id}` });
      }
      let n = closed.calls.length;
      if (closed.recent && closed.recent.dueDaysAgo < inceptionDays) {
        n++;
        const overdue = !overdueAssigned && inv.id !== ERIK && chance(0.5);
        if (overdue) overdueAssigned = true;
        line({
          type: "capital_call",
          date: ago(closed.recent.noticeDaysAgo),
          dueDate: ago(closed.recent.dueDaysAgo),
          amount: round2(h.commitment * closed.recent.pct),
          status: overdue ? "overdue" : "paid",
          description: `Capital call ${n} — ${Math.round(closed.recent.pct * 100)}% of commitment`,
          number: n,
          eventId: `evt_${o.id}_call_${n}`,
        });
        if (overdue) {
          // keep the paid flow date on the due date for the paid holders
        }
      }
      // Paid calls are dated at their due date (cash flow date).
      for (const t of txns) if (t.type === "capital_call" && t.status === "paid") t.date = t.dueDate ?? t.date;
      if (closed.upcoming) {
        n++;
        line({
          type: "capital_call",
          date: ago(closed.upcoming.noticeDaysAgo),
          dueDate: ago(-closed.upcoming.dueInDays),
          amount: round2(h.commitment * closed.upcoming.pct),
          status: "due",
          description: `Capital call ${n} — ${Math.round(closed.upcoming.pct * 100)}% of commitment`,
          number: n,
          eventId: `evt_${o.id}_call_${n}`,
        });
      }
      const distDays = closed.dists.length ? spread(closed.distStartDays, closed.distEndDays, closed.dists.length) : [];
      closed.dists.forEach((pct, i) => {
        if (distDays[i] >= inceptionDays) return;
        line({ type: "distribution", date: ago(distDays[i]), amount: round2(h.commitment * pct), status: "paid", description: `Distribution ${i + 1} — ${pct * 100 >= 1 ? Math.round(pct * 1000) / 10 : pct * 100}% of commitment`, number: i + 1, eventId: `evt_${o.id}_dist_${i + 1}` });
      });
      // NAV: called × TVPI ramp (J-curve) − distributions; quarterly history.
      const tvpiAt = (daysAgo: number) => {
        const frac = Math.max(0, Math.min(1, (closed.startDays - daysAgo) / closed.startDays));
        return frac < 0.25 ? 0.95 : 0.95 + (closed.tvpi - 0.95) * ((frac - 0.25) / 0.75);
      };
      const history: { date: ISODate; nav: number }[] = [];
      for (let qe = quarterEnd(inception); qe < SEED_TODAY; qe = quarterEnd(addDays(qe, 1))) {
        const d = daysBetween(qe, SEED_TODAY);
        const paid = txns.filter((t) => t.status === "paid" && t.date <= qe);
        const called = paid.filter((t) => t.type === "capital_call").reduce((a, t) => a + t.amount, 0);
        const dist = paid.filter((t) => t.type === "distribution").reduce((a, t) => a + t.amount, 0);
        if (called > 0) history.push({ date: qe, nav: round2(Math.max(0, called * tvpiAt(d) * (1 + (rand() - 0.5) * 0.02) - dist)) });
      }
      h.navHistory = history;
      const lastQe = history.at(-1);
      h.valuationDate = lastQe?.date ?? inception;
      recomputeHolding(h);
      const paidCalled = h.called;
      h.nav = round2(Math.max(0, paidCalled * tvpiAt(daysBetween(h.valuationDate, SEED_TODAY)) - h.distributed));
      if (lastQe) lastQe.nav = h.nav;
      h.units = 0;
    } else {
      // Evergreen: initial subscription at the month-end NAV, maybe a top-up, quarterly income for distributing classes.
      const navAt = (date: ISODate) => [...o.navHistory].reverse().find((x) => x.date <= date) ?? o.navHistory[0];
      const first = navAt(inception);
      line({ type: "subscription", date: first.date, amount: h.commitment, status: "settled", description: `Subscription — ${round2(h.commitment / first.nav).toLocaleString("en-US")} units at NAV ${first.nav.toFixed(4)}` });
      h.units = round2(h.commitment / first.nav);
      if (inceptionDays > 300 && (inv.id === ERIK ? o.id === OPP.boreal : chance(0.35))) {
        const topDays = Math.floor(inceptionDays / 2);
        const at = navAt(ago(topDays));
        const topUp = nice(h.commitment * (0.3 + rand() * 0.3), 5_000);
        line({ type: "subscription", date: at.date, amount: topUp, status: "settled", description: `Additional subscription — ${round2(topUp / at.nav).toLocaleString("en-US")} units at NAV ${at.nav.toFixed(4)}` });
        h.units = round2(h.units + topUp / at.nav);
        h.commitment = round2(h.commitment + topUp); // evergreen: "commitment" = total subscribed
        topUpSubscription(inv, acc, o, h, subscription, topUp, topDays);
      }
      const y = EVERGREEN_YIELD[sc.id];
      if (y) {
        let q = 1;
        for (let qe = quarterEnd(addDays(first.date, 1)); addDays(qe, 15) <= SEED_TODAY; qe = quarterEnd(addDays(qe, 1))) {
          const unitsThen = txns.filter((t) => t.type === "subscription" && t.date <= qe).reduce((a, t) => a + t.amount / navAt(t.date).nav, 0);
          line({ type: "distribution", date: addDays(qe, 15), amount: round2(unitsThen * navAt(qe).nav * y), status: "paid", description: `Quarterly income distribution ${quarterOf(qe)}`, number: q++, eventId: `evt_${o.id}_${sc.id}_${quarterOf(qe)}` });
        }
      }
      const latest = o.navHistory.at(-1)!;
      h.valuationDate = latest.date;
      h.nav = round2(h.units * latest.nav);
      recomputeHolding(h);
    }
    h.costBasis = h.called;
    recomputeHolding(h);

    // Notices: Erik gets the last three calls and distributions per holding; everyone gets the latest call and the upcoming one.
    const calls = txns.filter((t) => t.type === "capital_call");
    const dists = txns.filter((t) => t.type === "distribution");
    const erik = inv.id === ERIK;
    for (const t of erik ? calls.slice(-3) : calls.slice(-1)) notices.push({ kind: "call", txn: t, holding: h });
    if (!erik && calls.length > 1 && calls.at(-1)!.status === "due") notices.push({ kind: "call", txn: calls.at(-2)!, holding: h });
    for (const t of erik ? dists.slice(-3) : dists.slice(-1).filter(() => chance(0.5))) notices.push({ kind: "dist", txn: t, holding: h });

    // Audit the last year of cash flows (investor feed).
    for (const t of txns.filter((x) => daysBetween(x.date, SEED_TODAY) <= 365 && x.type !== "subscription")) {
      audit({ actor: GP }, t.type === "capital_call" ? "capital_call.issued" : "distribution.paid", "transaction", t.id, inv.id, `${o.shortName}: ${t.description} — ${amt(t.currency, t.amount)}${t.dueDate && t.type === "capital_call" ? `, due ${t.dueDate}` : ""}`, undefined, { at: `${t.date}T08:00:00.000Z`, href: `/portfolio/${h.id}` });
    }
  }

  for (const n of notices) await noticeDocument(n);
  await quarterlyReports();
  await erikStatements();
  await openSubscriptions();
  redemptions();
}

/** n day-offsets evenly spaced from `from` days ago to `to` days ago. */
function spread(from: number, to: number, n: number): number[] {
  if (n === 1) return [to];
  return Array.from({ length: n }, (_, i) => Math.round(from - (i * (from - to)) / (n - 1)));
}

function advisorOf(inv: Investor): Actor {
  return inv.advisor === "advisor2" ? ADVISOR2 : ADVISOR;
}

function investorActor(inv: Investor): Actor {
  return inv.username ? userAt(inv.username, inv.name) : advisorOf(inv);
}

function subscriptionSteps(inv: Investor, acc: InvestmentAccount, o: Opportunity, shareClassId: string, amount: number, signedAt?: string): Subscription["steps"] {
  const bank = acc.bankAccounts[0];
  return {
    investmentDetails: { amount, shareClassId, currency: o.currency },
    sourceOfFunds: {
      source: acc.accountType === "entity" ? "Retained earnings" : "Savings and investment income",
      description: acc.accountType === "entity" ? "Retained earnings of the company, held on its account with Nordhavn Private Bank" : "Savings from salary and investment income built up over several years",
      originCountry: inv.country,
    },
    bankAccount: bank ? { bankAccountId: bank.id, iban: bank.iban, bankName: bank.bankName, holder: bank.holder } : undefined,
    documentsAcknowledged: o.documents.map((d) => ({ documentId: d, at: signedAt ?? agoIso(1) })),
    signatories: [{ name: inv.name, email: inv.email, username: inv.username, signedAt }],
    declarations: { detailsConfirmed: true, riskWarningAccepted: true, termsAccepted: true, notUsPerson: true },
  };
}

function acceptedSubscription(inv: Investor, acc: InvestmentAccount, o: Opportunity, h: Holding, inceptionDays: number): Subscription {
  const by = investorActor(inv);
  const signedAt = agoIso(inceptionDays + 20);
  const sub: Subscription = {
    id: sid("sub"),
    accountId: acc.id,
    investorId: inv.id,
    opportunityId: o.id,
    shareClassId: h.shareClassId,
    amount: h.commitment,
    currency: h.currency,
    status: "accepted",
    steps: subscriptionSteps(inv, acc, o, h.shareClassId, h.commitment, signedAt),
    signedAt,
    signedBy: inv.username ?? inv.name,
    submittedAt: agoIso(inceptionDays + 18),
    gpStatus: "accepted",
    gpReference: `SUB-${o.shortName.split(" ")[0].toUpperCase()}-${int(1000, 9999)}`,
    createdBy: by,
    createdAt: agoIso(inceptionDays + 25),
    updatedAt: agoIso(inceptionDays),
    holdingId: h.id,
    activity: [],
  };
  db().subscriptions.push(sub);
  audit({ actor: by }, "subscription.sign", "subscription", sub.id, inv.id, `Signed the subscription to ${o.shortName} (${amt(sub.currency, sub.amount)})`, undefined, { at: signedAt });
  audit({ actor: GP }, "subscription.accepted", "subscription", sub.id, inv.id, `The GP accepted the subscription to ${o.shortName} — holding created`, undefined, { at: agoIso(inceptionDays), href: `/portfolio/${h.id}` });
  return sub;
}

/** The accepted subscription behind an evergreen top-up (so subscriptions add up to the holding's total subscribed). */
function topUpSubscription(inv: Investor, acc: InvestmentAccount, o: Opportunity, h: Holding, initial: Subscription, amount: number, daysAgo: number) {
  const by = investorActor(inv);
  const signedAt = agoIso(daysAgo + 10);
  const sub: Subscription = {
    ...initial,
    id: `${initial.id}_t`,
    amount,
    status: "accepted",
    steps: subscriptionSteps(inv, acc, o, h.shareClassId, amount, signedAt),
    signedAt,
    submittedAt: agoIso(daysAgo + 8),
    gpReference: `${initial.gpReference}-T`,
    createdBy: by,
    createdAt: agoIso(daysAgo + 14),
    updatedAt: agoIso(daysAgo),
    activity: [],
  };
  db().subscriptions.push(sub);
  audit({ actor: by }, "subscription.sign", "subscription", sub.id, inv.id, `Signed an additional subscription to ${o.shortName} (${amt(sub.currency, amount)})`, undefined, { at: signedAt });
  audit({ actor: GP }, "subscription.accepted", "subscription", sub.id, inv.id, `The GP accepted the additional subscription to ${o.shortName} — units added to the holding`, undefined, { at: agoIso(daysAgo), href: `/portfolio/${h.id}` });
}

// ---------- documents ----------

async function noticeDocument({ kind, txn, holding: h }: NoticeTask) {
  const s = db();
  const o = s.opportunities.find((x) => x.id === h.opportunityId)!;
  const acc = s.accounts.find((a) => a.id === h.accountId)!;
  const inv = s.investors.find((i) => i.id === h.investorId)!;
  const prior = s.transactions.filter((t) => t.holdingId === h.id && t.type === txn.type && (t.status === "paid" || t.status === "settled") && t.date < txn.date && t.id !== txn.id);
  const priorTotal = round2(prior.reduce((a, t) => a + t.amount, 0));
  const unread = inv.id === ERIK && (txn.status === "due" || daysBetween(txn.date, SEED_TODAY) < 30);
  const readBy = inv.username && !unread ? [inv.username] : [];
  if (kind === "call") {
    const calledAfter = round2(priorTotal + txn.amount);
    const d = await seedDocument(
      {
        title: `${o.shortName} — ${txn.number ? `Capital call notice ${txn.number}` : "Initial capital call notice"}`,
        category: "capital_call_notice",
        investorId: inv.id,
        accountId: acc.id,
        holdingId: h.id,
        opportunityId: o.id,
        uploadedBy: "gp",
        uploadedAt: `${txn.date}T07:30:00.000Z`,
        date: txn.date,
        readBy,
      },
      [
        { kind: "title", text: txn.number ? `Capital Call Notice No. ${txn.number}` : "Initial Capital Call Notice" },
        { kind: "text", text: `${o.name} — ${o.manager}`, color: "muted" },
        { kind: "space" },
        { kind: "columns", left: [acc.name, `Account ${acc.number}`, `c/o Nordhavn Private Bank`], right: [`Notice date: ${longDate(txn.date)}`, `Payment due: ${longDate(txn.dueDate ?? txn.date)}`, `Reference: ${callRef(o.shortName, txn.number, acc.number)}`] },
        { kind: "space" },
        { kind: "text", text: `In accordance with the limited partnership agreement, the General Partner hereby calls capital for the ${CLOSED[o.id]?.purpose ?? "investments of the fund"}.` },
        { kind: "space" },
        {
          kind: "kv",
          rows: [
            ["Commitment", amt(h.currency, h.commitment)],
            ["Called before this notice", amt(h.currency, priorTotal)],
            ["Amount due under this notice", amt(h.currency, txn.amount)],
            ["Total called after this notice", `${amt(h.currency, calledAfter)} (${Math.round((calledAfter / h.commitment) * 1000) / 10}%)`],
            ["Remaining unfunded commitment", amt(h.currency, round2(Math.max(0, h.commitment - calledAfter)))],
          ],
          boldLast: true,
        },
        { kind: "space" },
        { kind: "text", text: "Payment instructions", bold: true },
        { kind: "kv", rows: [["Beneficiary account", FUND_BANK[o.id] ?? "See subscription documents"], ["Payment reference", callRef(o.shortName, txn.number, acc.number)], ["Value date", longDate(txn.dueDate ?? txn.date)]] },
        { kind: "space" },
        { kind: "text", text: "Nordhavn Private Bank will debit the amount from your linked bank account on the due date unless you instruct otherwise. Late payment may incur default interest under the partnership agreement.", size: 9, color: "muted" },
      ],
      { author: o.manager, fileName: `capital-call-${txn.number || "initial"}-${o.shortName.toLowerCase().replace(/\s+/g, "-")}-${acc.number.toLowerCase()}.pdf` },
    );
    txn.noticeDocId = d.id;
  } else {
    const evergreen = o.structure === "evergreen";
    const income = evergreen ? txn.amount : round2(txn.amount * 0.35);
    const roc = evergreen ? 0 : round2(txn.amount * 0.45);
    const gains = round2(txn.amount - income - roc);
    const d = await seedDocument(
      {
        title: `${o.shortName} — Distribution notice${txn.number ? ` ${txn.number}` : ""}`,
        category: "distribution_notice",
        investorId: inv.id,
        accountId: acc.id,
        holdingId: h.id,
        opportunityId: o.id,
        uploadedBy: "gp",
        uploadedAt: `${txn.date}T07:30:00.000Z`,
        date: txn.date,
        readBy,
      },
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
          rows: [
            ...(roc ? [["Return of capital", amt(h.currency, roc)]] : []),
            ...(gains ? [["Realised gains", amt(h.currency, gains)]] : []),
            ["Income", amt(h.currency, income)],
            ["Total distribution", amt(h.currency, txn.amount)],
          ],
          boldLastRow: true,
        },
        { kind: "space" },
        { kind: "text", text: `Paid to ${acc.bankAccounts[0]?.iban ?? "your registered bank account"}. ${evergreen ? "" : "Distributions are not recallable."}`, size: 9 },
      ],
      { author: o.manager, fileName: `distribution-${txn.number ?? 1}-${o.shortName.toLowerCase().replace(/\s+/g, "-")}-${acc.number.toLowerCase()}.pdf` },
    );
    txn.noticeDocId = d.id;
  }
}

async function quarterlyReports() {
  const s = db();
  const lastQe = quarterEnd(addDays(quarterEnd(SEED_TODAY), -95)); // last completed quarter
  const qes = [lastQe];
  for (let i = 1; i < 4; i++) qes.push(quarterEnd(addDays(qes[i - 1], -92)));
  for (const h of s.holdings) {
    const inv = s.investors.find((i) => i.id === h.investorId)!;
    const o = s.opportunities.find((x) => x.id === h.opportunityId)!;
    const acc = s.accounts.find((a) => a.id === h.accountId)!;
    const erik = inv.id === ERIK;
    for (const [i, qe] of (erik ? qes : qes.slice(0, 1)).entries()) {
      if (qe < h.inceptionDate) continue;
      const paid = s.transactions.filter((t) => t.holdingId === h.id && (t.status === "paid" || t.status === "settled") && t.date <= qe);
      const called = round2(paid.filter((t) => t.type === "capital_call" || t.type === "subscription").reduce((a, t) => a + t.amount, 0));
      const dist = round2(paid.filter((t) => t.type === "distribution" || t.type === "redemption").reduce((a, t) => a + t.amount, 0));
      const navPt = o.structure === "evergreen" ? [...o.navHistory].reverse().find((x) => x.date <= qe) : undefined;
      const nav = navPt ? round2(h.units * navPt.nav) : (h.navHistory?.find((x) => x.date === qe)?.nav ?? h.nav);
      const tvpi = called > 0 ? (nav + dist) / called : 0;
      const period = quarterOf(qe);
      const published = addDays(qe, 45) <= SEED_TODAY ? addDays(qe, 45) : addDays(SEED_TODAY, -2);
      await seedDocument(
        {
          title: `${o.shortName} — Quarterly report ${period}`,
          category: "quarterly_report",
          investorId: inv.id,
          accountId: acc.id,
          holdingId: h.id,
          opportunityId: o.id,
          uploadedBy: "gp",
          uploadedAt: `${published}T10:00:00.000Z`,
          date: qe,
          period,
          readBy: erik && i > 0 && inv.username ? [inv.username] : [],
        },
        [
          { kind: "title", text: `${o.name}` },
          { kind: "text", text: `Quarterly investor report — ${period} (as of ${longDate(qe)})`, color: "muted" },
          { kind: "space" },
          { kind: "text", text: "Fund update", bold: true },
          { kind: "text", text: COMMENTARY[o.id] ?? o.tagline },
          { kind: "space" },
          { kind: "text", text: `Your capital account — ${acc.name} (${acc.number})`, bold: true },
          {
            kind: "kv",
            rows: [
              ...(o.structure === "evergreen"
                ? ([
                    ["Units held", h.units.toLocaleString("en-US")],
                    ["NAV per unit", navPt ? navPt.nav.toFixed(4) : "—"],
                  ] as [string, string][])
                : ([["Commitment", amt(h.currency, h.commitment)]] as [string, string][])),
              ["Paid-in capital", amt(h.currency, called)],
              ["Distributions to date", amt(h.currency, dist)],
              ["Net asset value", amt(h.currency, nav)],
              ...(o.structure === "evergreen" ? [] : ([["Unfunded commitment", amt(h.currency, round2(Math.max(0, h.commitment - called)))]] as [string, string][])),
              ["TVPI", `${tvpi.toFixed(2)}x`],
              ["DPI", `${(called > 0 ? dist / called : 0).toFixed(2)}x`],
            ],
          },
          { kind: "space" },
          { kind: "text", text: "Valuations are prepared by the manager in accordance with IPEV guidelines and are unaudited for interim periods. Past performance is not a reliable indicator of future results.", size: 8, color: "muted" },
        ],
        { author: o.manager, fileName: `quarterly-report-${period.toLowerCase()}-${o.shortName.toLowerCase().replace(/\s+/g, "-")}-${acc.number.toLowerCase()}.pdf` },
      );
    }
  }
}

async function erikStatements() {
  const s = db();
  const inv = s.investors.find((i) => i.id === ERIK)!;
  const qe = quarterEnd(addDays(quarterEnd(SEED_TODAY), -95));
  const lastYear = Number(SEED_TODAY.slice(0, 4)) - 1;
  for (const acc of s.accounts.filter((a) => a.investorId === ERIK && a.status === "approved")) {
    const hs = s.holdings.filter((h) => h.accountId === acc.id);
    await seedDocument(
      { title: `Account statement ${quarterOf(qe)} — ${acc.number}`, category: "account_statement", investorId: ERIK, accountId: acc.id, uploadedBy: "system", uploadedAt: `${addDays(qe, 20)}T06:00:00.000Z`, date: qe, period: quarterOf(qe), readBy: ["investor"] },
      [
        { kind: "title", text: "Account statement" },
        { kind: "text", text: `Nordhavn Private Bank — Private Markets`, color: "muted" },
        { kind: "space" },
        { kind: "columns", left: [acc.name, `Account ${acc.number}`, inv.email], right: [`Statement date: ${longDate(qe)}`, `Client number: ${inv.clientNumber}`, `Advisor: Mette Kjær`] },
        { kind: "space" },
        {
          kind: "table",
          columns: [
            { header: "Fund", width: 150 },
            { header: "Commitment", width: 90, align: "right" },
            { header: "Paid-in", width: 90, align: "right" },
            { header: "Distributed", width: 90, align: "right" },
            { header: "NAV", width: 90, align: "right" },
          ],
          rows: hs.map((h) => {
            const o = s.opportunities.find((x) => x.id === h.opportunityId)!;
            return [o.shortName, o.structure === "evergreen" ? "—" : amt(h.currency, h.commitment), amt(h.currency, h.called), amt(h.currency, h.distributed), amt(h.currency, h.nav)];
          }),
          size: 8,
        },
        { kind: "space" },
        { kind: "text", text: "Values in the fund currency. NAV as of the latest valuation reported by each manager.", size: 8, color: "muted" },
      ],
      { fileName: `statement-${quarterOf(qe).toLowerCase()}-${acc.number.toLowerCase()}.pdf` },
    );
    const yearDist = s.transactions.filter((t) => t.accountId === acc.id && t.type === "distribution" && t.date.startsWith(String(lastYear)));
    await seedDocument(
      { title: `Tax voucher ${lastYear} — ${acc.number}`, category: "tax", investorId: ERIK, accountId: acc.id, uploadedBy: "system", uploadedAt: `${lastYear + 1}-02-15T06:00:00.000Z`, date: `${lastYear}-12-31`, period: String(lastYear), readBy: ["investor"] },
      [
        { kind: "title", text: `Tax voucher ${lastYear}` },
        { kind: "text", text: `${acc.name} — ${acc.number} — tax residency ${acc.kycSummary.taxResidencies.map((t) => t.country).join(", ")}`, color: "muted" },
        { kind: "space" },
        {
          kind: "table",
          columns: [
            { header: "Date", width: 90 },
            { header: "Fund", width: 160 },
            { header: "Distribution", width: 120, align: "right" },
          ],
          rows: yearDist.length ? yearDist.map((t) => [t.date, s.opportunities.find((o) => o.id === t.opportunityId)?.shortName ?? "", amt(t.currency, t.amount)]) : [["—", "No distributions in the year", ""]],
          size: 9,
        },
        { kind: "space" },
        { kind: "text", text: "This voucher summarises distributions for your tax return. Please consult your tax advisor on the treatment of each component.", size: 8, color: "muted" },
      ],
      { fileName: `tax-voucher-${lastYear}-${acc.number.toLowerCase()}.pdf` },
    );
  }
}

// ---------- open subscriptions & redemptions ----------

async function openSubscriptions() {
  const s = db();
  const mk = (accId: string, oppId: string, amount: number, status: SubscriptionStatus, createdBy: Actor, daysAgo: number, extra: Partial<Subscription> = {}) => {
    const acc = s.accounts.find((a) => a.id === accId)!;
    const inv = s.investors.find((i) => i.id === acc.investorId)!;
    const o = s.opportunities.find((x) => x.id === oppId)!;
    const sc = o.shareClasses[0];
    const signed = ["signed", "submitted_to_gp", "rejected"].includes(status);
    const sub: Subscription = {
      id: sid("sub"),
      accountId: acc.id,
      investorId: inv.id,
      opportunityId: o.id,
      shareClassId: sc.id,
      amount,
      currency: sc.currency,
      status,
      steps: subscriptionSteps(inv, acc, o, sc.id, amount, signed ? agoIso(daysAgo - 1) : undefined),
      currentStep: status === "draft" ? "source-of-funds" : "signature",
      createdBy,
      createdAt: agoIso(daysAgo),
      updatedAt: agoIso(Math.max(0, daysAgo - 1)),
      expiresAt: o.closingDate,
      activity: [],
      ...extra,
    };
    if (status === "draft") {
      sub.steps.signatories = undefined;
      sub.steps.declarations = undefined;
      sub.steps.documentsAcknowledged = undefined;
    }
    if (signed) {
      sub.signedAt = agoIso(daysAgo - 1);
      sub.signedBy = inv.username ?? inv.name;
    }
    if (status === "submitted_to_gp" || status === "rejected") {
      sub.submittedAt = agoIso(Math.max(0, daysAgo - 2));
      sub.gpStatus = status === "rejected" ? "rejected" : "acknowledged";
      sub.gpReference = `SUB-${o.shortName.split(" ")[0].toUpperCase()}-${int(1000, 9999)}`;
      s.gpExchanges.push({ id: sid("gpx"), kind: "subscription", refId: sub.id, investorId: inv.id, opportunityId: o.id, payloadSummary: `Subscription ${acc.number} → ${o.shortName}, ${amt(sub.currency, amount)}`, status: sub.gpStatus, sentAt: sub.submittedAt, respondedAt: agoIso(Math.max(0, daysAgo - 3)), response: status === "rejected" ? "Rejected: investor category does not meet the share class eligibility (professional investors only)." : "Received — under review by Investor Services.", gpReference: sub.gpReference, direction: "outbound" });
    }
    s.subscriptions.push(sub);
    const onBehalf = createdBy.id !== inv.username;
    audit({ actor: createdBy }, "subscription.create", "subscription", sub.id, inv.id, `${onBehalf ? "Prepared" : "Started"} a subscription to ${o.shortName} (${amt(sub.currency, amount)})`, undefined, { at: sub.createdAt, href: `/opportunities/${o.id}/invest?subscription=${sub.id}` });
    if (signed) audit({ actor: investorActor(inv) }, "subscription.sign", "subscription", sub.id, inv.id, `Signed the subscription to ${o.shortName}`, undefined, { at: sub.signedAt! });
    if (status === "cancelled") audit({ actor: createdBy }, "subscription.cancel", "subscription", sub.id, inv.id, `Cancelled the subscription to ${o.shortName}: ${sub.cancelledReason ?? ""}`, undefined, { at: agoIso(Math.max(0, daysAgo - 5)) });
    return sub;
  };

  // Erik: Northwind II from Lindqvist Holding AB, prepared by Mette, waiting for his signature.
  const erikSub = mk("acc_lindqvist_ab", OPP.northwind, 250_000, "awaiting_signature", ADVISOR, 3, { id: "sub_lindqvist_nw" });
  erikSub.steps.signatories = [{ name: "Erik Lindqvist", email: "erik.lindqvist@example.se", username: "investor" }];
  // Sofia: a draft Aurora subscription (saved for when her account is approved).
  mk("acc_andersen_ind", OPP.aurora, 50_000, "draft", userAt("investor2", "Sofia Andersen"), 12, { id: "sub_andersen_aurora" });

  // Others, spread over the remaining states.
  const others = s.accounts.filter((a) => a.status === "approved" && a.investorId !== ERIK);
  const states: { status: SubscriptionStatus; opp: string; daysAgo: number; reason?: string }[] = [
    { status: "submitted_to_gp", opp: OPP.northwind, daysAgo: 9 },
    { status: "submitted_to_gp", opp: OPP.aurora, daysAgo: 5 },
    { status: "signed", opp: OPP.fjord, daysAgo: 2 },
    { status: "awaiting_signature", opp: OPP.copper, daysAgo: 6 },
    { status: "draft", opp: OPP.boreal, daysAgo: 15 },
    { status: "draft", opp: OPP.northwind, daysAgo: 24 },
    { status: "rejected", opp: OPP.copper, daysAgo: 40 },
    { status: "cancelled", opp: OPP.aurora, daysAgo: 60, reason: "Client decided to wait for the next dealing date" },
    { status: "expired", opp: OPP.helix, daysAgo: 1200 },
  ];
  states.forEach((st, i) => {
    const acc = others[(i * 5 + 3) % others.length];
    const inv = s.investors.find((x) => x.id === acc.investorId)!;
    const o = s.opportunities.find((x) => x.id === st.opp)!;
    const amount = Math.max(o.minimumInvestment, nice(o.minimumInvestment * (1 + rand() * 3), 25_000));
    const by = st.status === "awaiting_signature" || i % 3 === 0 ? advisorOf(inv) : investorActor(inv);
    mk(acc.id, o.id, amount, st.status, by, st.daysAgo, st.reason ? { cancelledReason: st.reason } : {});
  });
}

function redemptions() {
  const s = db();
  const evergreen = s.holdings.filter((h) => [OPP.aurora, OPP.fjord, OPP.boreal].includes(h.opportunityId as never) && h.investorId !== ERIK);
  const nextQe = quarterEnd(addDays(SEED_TODAY, 31));
  if (evergreen[0]) {
    const h = evergreen[0];
    const inv = s.investors.find((i) => i.id === h.investorId)!;
    const units = round2(h.units * 0.25);
    s.redemptions.push({ id: sid("red"), holdingId: h.id, accountId: h.accountId, investorId: h.investorId, opportunityId: h.opportunityId, units, currency: h.currency, status: "submitted", requestedAt: agoIso(4), dealingDate: nextQe, requestedBy: investorActor(inv), reason: "Liquidity for a property purchase", gpReference: `RED-${int(1000, 9999)}` });
    s.gpExchanges.push({ id: sid("gpx"), kind: "redemption", refId: s.redemptions.at(-1)!.id, investorId: inv.id, opportunityId: h.opportunityId, payloadSummary: `Redemption of ${units} units`, status: "acknowledged", sentAt: agoIso(4), respondedAt: agoIso(3), response: `Received for dealing date ${nextQe}.`, direction: "outbound" });
    audit({ actor: investorActor(inv) }, "redemption.submit", "redemption", s.redemptions.at(-1)!.id, inv.id, `Requested redemption of ${units} units for dealing date ${nextQe}`, undefined, { at: agoIso(4) });
  }
  if (evergreen[1]) {
    // A past, paid partial redemption with its transaction.
    const h = evergreen[1];
    const inv = s.investors.find((i) => i.id === h.investorId)!;
    const o = s.opportunities.find((x) => x.id === h.opportunityId)!;
    const dealing = quarterEnd(addDays(SEED_TODAY, -120));
    const navPt = [...o.navHistory].reverse().find((x) => x.date <= dealing) ?? o.navHistory.at(-1)!;
    const units = round2(h.units * 0.1);
    const amount = round2(units * navPt.nav);
    const red = { id: sid("red"), holdingId: h.id, accountId: h.accountId, investorId: h.investorId, opportunityId: h.opportunityId, units, amount, currency: h.currency, status: "paid" as const, requestedAt: agoIso(160), dealingDate: dealing, requestedBy: investorActor(inv), gpReference: `RED-${int(1000, 9999)}` };
    s.redemptions.push(red);
    s.transactions.push({ id: sid("txn"), holdingId: h.id, accountId: h.accountId, investorId: h.investorId, opportunityId: h.opportunityId, type: "redemption", date: addDays(dealing, 10), amount, currency: h.currency, status: "paid", description: `Redemption of ${units} units at NAV ${navPt.nav.toFixed(4)}` });
    h.units = round2(h.units - units);
    h.nav = round2(h.units * o.navHistory.at(-1)!.nav);
    recomputeHolding(h);
  }
  void newId;
  void pick;
}
