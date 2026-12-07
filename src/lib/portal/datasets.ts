import "server-only";
import { filterByScope } from "./access";
import { accountLabel, investorName, opportunityName } from "./common";
import { db, ready } from "./db";
import { FX_TO_EUR } from "./investor-shared";
import type { Scope } from "./util";

/**
 * Datasets an agent can export straight into its Python sandbox as CSV, without routing the data through the model.
 * Each dataset is gated by the read tool that exposes the same data (the agent's allow-list) AND by the run's access
 * scope: an investor-scoped run only ever gets that investor's rows.
 */
export interface DatasetRequest {
  name: DatasetName;
  investorId?: string;
  opportunityId?: string;
  period?: string;
}

type Row = Record<string, string | number | boolean | null | undefined>;

interface DatasetDef {
  description: string;
  /** The MCP read tool that grants access to this data. */
  requires: string;
  rows: (r: DatasetRequest, scope: Scope) => Row[];
}

const scoped = <T extends { investorId?: string }>(scope: Scope, xs: T[]) => filterByScope({ scope }, xs);
const narrow = <T extends { investorId?: string; opportunityId?: string }>(xs: T[], r: DatasetRequest) =>
  xs.filter((x) => (!r.investorId || x.investorId === r.investorId) && (!r.opportunityId || x.opportunityId === r.opportunityId));

const DATASETS = {
  investors: {
    description: "Investor profiles: id, name, type, country, segment, risk profile, status, advisor, investable assets (EUR), liquidity needs, created",
    requires: "list_investors",
    rows: (r, scope) =>
      scoped(scope, db().investors.map((i) => ({ ...i, investorId: i.id })))
        .filter((i) => !r.investorId || i.id === r.investorId)
        .map((i) => ({
          investor_id: i.id,
          name: i.name,
          type: i.type,
          country: i.country,
          segment: i.segment,
          risk_profile: i.riskProfile,
          status: i.status,
          advisor: i.advisor,
          investable_assets_eur: i.investableAssets,
          liquidity_needs: i.liquidityNeeds,
          created: i.createdAt.slice(0, 10),
        })),
  },
  accounts: {
    description: "Investment accounts: id, number, investor, holder name, account/entity type, workflow, status, onboarding started/updated/submitted, open change requests, KYC expiry, risk rating",
    requires: "list_accounts",
    rows: (r, scope) =>
      narrow(scoped(scope, db().accounts), r).map((a) => ({
        account_id: a.id,
        number: a.number,
        investor_id: a.investorId,
        investor: investorName(a.investorId),
        holder: a.name,
        account_type: a.accountType,
        entity_type: a.entityType ?? "",
        workflow: a.workflowKey,
        status: a.status,
        onboarding_started: a.onboarding.startedAt?.slice(0, 10) ?? "",
        onboarding_updated: a.onboarding.updatedAt?.slice(0, 10) ?? "",
        submitted: a.onboarding.submittedAt?.slice(0, 10) ?? "",
        open_change_requests: a.onboarding.changeRequests.filter((c) => !c.resolvedAt).length,
        kyc_expires: a.kycExpiresAt ?? "",
        risk_rating: a.riskRating ?? "",
      })),
  },
  holdings: {
    description:
      "Holdings: id, investor, account, opportunity, asset_class, structure, currency, commitment, called, distributed, NAV, unfunded, units, inception, valuation date, TVPI, DPI, IRR, status, plus fx_to_eur (the portal's indicative rate) with nav_eur and unfunded_eur — use these for cross-currency totals and weights",
    requires: "list_holdings",
    rows: (r, scope) =>
      narrow(scoped(scope, db().holdings), r).map((h) => {
        const o = db().opportunities.find((x) => x.id === h.opportunityId);
        const fx = FX_TO_EUR[h.currency] ?? 1;
        return {
        holding_id: h.id,
        investor_id: h.investorId,
        investor: investorName(h.investorId),
        account: accountLabel(h.accountId),
        opportunity_id: h.opportunityId,
        opportunity: opportunityName(h.opportunityId),
        asset_class: o?.assetClass ?? "",
        structure: o?.structure ?? "",
        currency: h.currency,
        commitment: h.commitment,
        called: h.called,
        distributed: h.distributed,
        nav: h.nav,
        unfunded: h.unfunded,
        units: h.units,
        inception: h.inceptionDate,
        valuation_date: h.valuationDate,
        tvpi: h.metrics.tvpi,
        dpi: h.metrics.dpi,
        irr: h.metrics.irr,
        status: h.status,
        fx_to_eur: fx,
        nav_eur: Math.round(h.nav * fx * 100) / 100,
        unfunded_eur: Math.round(h.unfunded * fx * 100) / 100,
      };
      }),
  },
  opportunities: {
    description: "Opportunities (the GP catalogue): id, name, manager, asset_class, structure, currency, status, minimum_investment, risk_level (SRI 1–7), eligibility, workflow, target_return, liquidity",
    requires: "list_opportunities",
    rows: () =>
      db().opportunities.map((o) => ({
        opportunity_id: o.id,
        opportunity: o.name,
        manager: o.manager,
        asset_class: o.assetClass,
        structure: o.structure,
        currency: o.currency,
        status: o.status,
        minimum_investment: o.minimumInvestment,
        risk_level: o.riskLevel,
        eligibility: o.eligibility ?? "",
        workflow: o.workflowKey,
        target_return: o.targetReturn,
        liquidity: o.liquidity ?? "",
      })),
  },
  transactions: {
    description: "Transactions: id, holding, investor, opportunity, type (capital_call, distribution, subscription, redemption, fee, equalization), date, due date, amount, currency, status",
    requires: "list_transactions",
    rows: (r, scope) =>
      narrow(scoped(scope, db().transactions), r).map((t) => ({
        transaction_id: t.id,
        holding_id: t.holdingId,
        investor_id: t.investorId,
        opportunity: opportunityName(t.opportunityId),
        type: t.type,
        date: t.date,
        due_date: t.dueDate ?? "",
        amount: t.amount,
        currency: t.currency,
        status: t.status,
        description: t.description,
      })),
  },
  subscriptions: {
    description: "Subscriptions: id, investor, account, opportunity, share class, amount, currency, status, created, signed, submitted",
    requires: "list_subscriptions",
    rows: (r, scope) =>
      narrow(scoped(scope, db().subscriptions), r).map((s) => ({
        subscription_id: s.id,
        investor_id: s.investorId,
        investor: investorName(s.investorId),
        account: accountLabel(s.accountId),
        opportunity: opportunityName(s.opportunityId),
        share_class: s.shareClassId,
        amount: s.amount,
        currency: s.currency,
        status: s.status,
        created: s.createdAt.slice(0, 10),
        signed: s.signedAt?.slice(0, 10) ?? "",
        submitted: s.submittedAt?.slice(0, 10) ?? "",
      })),
  },
  opportunity_nav: {
    description: "Monthly NAV per unit of evergreen opportunities: opportunity, date, nav",
    requires: "list_opportunities",
    rows: (r) =>
      db()
        .opportunities.filter((o) => !r.opportunityId || o.id === r.opportunityId)
        .flatMap((o) => o.navHistory.map((n) => ({ opportunity_id: o.id, opportunity: o.name, currency: o.currency, date: n.date, nav: n.nav }))),
  },
} satisfies Record<string, DatasetDef>;

export type DatasetName = keyof typeof DATASETS;
export const DATASET_NAMES = Object.keys(DATASETS) as [DatasetName, ...DatasetName[]];

export function datasetCatalog() {
  return Object.entries(DATASETS).map(([name, d]) => `- ${name}: ${d.description}`).join("\n");
}

function toCsv(rows: Row[]): string {
  if (!rows.length) return "";
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v: Row[string]) => {
    if (v === null || v === undefined) return "";
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n");
}

/** Build the requested datasets as CSV files, enforcing the agent's tool allow-list (null = all tools) and access scope. */
export async function buildDatasets(requests: DatasetRequest[], allow: string[] | null, scope: Scope = { kind: "admin" }) {
  await ready();
  const files: { path: string; content: string }[] = [];
  const summary: { path: string; rows: number; columns: string[] }[] = [];
  for (const r of requests) {
    const def = DATASETS[r.name] as DatasetDef | undefined;
    if (!def) throw new Error(`Unknown dataset ${r.name}`);
    if (allow && !allow.includes(def.requires)) throw new Error(`Dataset ${r.name} needs the ${def.requires} tool, which this agent may not use`);
    const rows = def.rows(r, scope);
    const suffix = [r.investorId, r.opportunityId, r.period].filter(Boolean).join("_");
    const path = `data/${r.name}${suffix ? `_${suffix}` : ""}.csv`;
    files.push({ path, content: toCsv(rows) });
    summary.push({ path: `/work/${path}`, rows: rows.length, columns: rows.length ? Object.keys(rows[0]) : [] });
  }
  return { files, summary };
}
