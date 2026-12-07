"use client";

import { Briefcase } from "lucide-react";
import Link from "next/link";
import { Suspense, useMemo } from "react";
import { AskCopilotLink, FilterBar, InvestorLink, MultiMoney, SearchBox, byCurrency, plural } from "@/components/admin/shared";
import { DataTable, Progress, Select, Stat, fdate, money, mult, pct, useParam, type OpportunityLite } from "@/components/ops";
import { EmptyState, Page, PageHeader, Spinner, useTool } from "@/components/ui";

interface HoldingRow {
  id: string;
  investorId: string;
  investor: string;
  accountId: string;
  account: string;
  opportunityId: string;
  opportunity: string;
  commitment: number;
  called: number;
  distributed: number;
  nav: number;
  unfunded: number;
  units: number;
  currency: string;
  inceptionDate: string;
  valuationDate: string;
  status: "active" | "redeemed" | "transferred";
  metrics: { tvpi: number | null; dpi: number | null; irr: number | null; totalReturn: number | null; calledPct: number | null };
}

function HoldingsPage() {
  const [fund, setFund] = useParam("fund", "");
  const [account, setAccount] = useParam("account", "");
  const [investor, setInvestor] = useParam("investor", "");
  const [status, setStatus] = useParam("status", "active");
  const [q, setQ] = useParam("q", "");
  const { data } = useTool<HoldingRow[]>("list_holdings", { limit: 500 }, { interval: 30000 });
  const { data: opps } = useTool<OpportunityLite[]>("list_opportunities", {}, { interval: 0 });

  const all = data ?? [];
  const investors = useMemo(() => [...new Map(all.map((h) => [h.investorId, h.investor])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [all]);
  const accounts = useMemo(() => [...new Map(all.filter((h) => !investor || h.investorId === investor).map((h) => [h.accountId, h.account])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [all, investor]);
  const rows = all.filter(
    (h) =>
      (!fund || h.opportunityId === fund) &&
      (!account || h.accountId === account) &&
      (!investor || h.investorId === investor) &&
      (!status || h.status === status) &&
      (!q || `${h.investor} ${h.opportunity} ${h.account}`.toLowerCase().includes(q.toLowerCase())),
  );
  const tot = (f: (h: HoldingRow) => number) => byCurrency(rows, (h) => h.currency, f);
  const investorsCount = new Set(rows.map((h) => h.investorId)).size;

  return (
    <Page wide>
      <PageHeader
        title="Holdings"
        subtitle="Every admitted investment across Nordhavn's clients — commitments, capital called, NAV and performance per holding."
        actions={<AskCopilotLink prompt="Summarise our holdings across all clients: exposure by fund and asset class, unfunded commitments by currency, and the investors with the largest concentration.">Analyse with Copilot</AskCopilotLink>}
      />
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="NAV" value={<MultiMoney items={tot((h) => h.nav)} />} sub={`${plural(rows.length, "holding")} · ${plural(investorsCount, "investor")}`} />
        <Stat label="Commitments" value={<MultiMoney items={tot((h) => h.commitment)} />} />
        <Stat label="Unfunded" value={<MultiMoney items={tot((h) => h.unfunded)} />} sub="Still to be called" />
        <Stat label="Distributed" value={<MultiMoney items={tot((h) => h.distributed)} />} sub="Since inception" tone="accent" />
      </div>

      <FilterBar active={Boolean(fund || account || investor || q || status !== "active")} onClear={() => (setFund(""), setAccount(""), setInvestor(""), setQ(""), setStatus("active"))}>
        <SearchBox value={q} onChange={setQ} placeholder="Search investor, fund or account" className="w-64" />
        <Select value={fund} onChange={(e) => setFund(e.target.value)} className="w-56" aria-label="Fund">
          <option value="">All funds</option>
          {(opps ?? []).map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </Select>
        <Select value={investor} onChange={(e) => (setInvestor(e.target.value), setAccount(""))} className="w-56" aria-label="Investor">
          <option value="">All investors</option>
          {investors.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Select>
        <Select value={account} onChange={(e) => setAccount(e.target.value)} className="w-56" aria-label="Account">
          <option value="">All accounts</option>
          {accounts.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </Select>
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-36" aria-label="Status">
          <option value="active">Active</option>
          <option value="redeemed">Redeemed</option>
          <option value="">All statuses</option>
        </Select>
      </FilterBar>

      <DataTable
        className="mt-4"
        rows={data ? rows : undefined}
        rowKey={(r) => r.id}
        href={(r) => `/admin/investors/${r.investorId}?tab=portfolio`}
        empty={<EmptyState icon={Briefcase} title="No holdings match">Holdings are created when the GP accepts a subscription (Settings → GP simulator).</EmptyState>}
        columns={[
          { key: "i", header: "Investor", sortValue: (r) => r.investor, cell: (r) => <InvestorLink id={r.investorId} name={r.investor} sub={r.account} /> },
          {
            key: "f",
            header: "Fund",
            sortValue: (r) => r.opportunity,
            cell: (r) => (
              <span>
                <Link href={`/admin/opportunities/${r.opportunityId}`} onClick={(e) => e.stopPropagation()} className="font-medium text-ink hover:underline">
                  {r.opportunity}
                </Link>
                <span className="block text-[12px] text-muted">since {fdate(r.inceptionDate)}</span>
              </span>
            ),
          },
          { key: "c", header: "Commitment", align: "right", sortValue: (r) => r.commitment, cell: (r) => money(r.commitment, r.currency) },
          {
            key: "cp",
            header: "Called",
            align: "right",
            sortValue: (r) => r.metrics.calledPct ?? -1,
            cell: (r) => (r.metrics.calledPct !== null ? <span className="inline-flex items-center gap-2"><Progress value={r.metrics.calledPct} className="w-12" />{pct(r.metrics.calledPct, 0)}</span> : <span className="text-faint">evergreen</span>),
          },
          { key: "n", header: "NAV", align: "right", sortValue: (r) => r.nav, cell: (r) => money(r.nav, r.currency) },
          { key: "u", header: "Unfunded", align: "right", sortValue: (r) => r.unfunded, cell: (r) => (r.unfunded ? money(r.unfunded, r.currency) : <span className="text-faint">—</span>) },
          { key: "d", header: "Distributed", align: "right", sortValue: (r) => r.distributed, cell: (r) => money(r.distributed, r.currency) },
          { key: "t", header: "TVPI", align: "right", sortValue: (r) => r.metrics.tvpi ?? -1, cell: (r) => mult(r.metrics.tvpi) },
          { key: "r", header: "IRR / return", align: "right", sortValue: (r) => r.metrics.irr ?? r.metrics.totalReturn ?? -1, cell: (r) => pct(r.metrics.irr ?? r.metrics.totalReturn) },
        ]}
        footer={
          rows.length > 1 ? (
            <tr>
              <td className="px-4 py-2.5 text-[12px]" colSpan={2}>
                Total · {plural(rows.length, "holding")}
              </td>
              <td className="px-4 py-2.5 text-right">
                <MultiMoney items={tot((h) => h.commitment)} compact={false} />
              </td>
              <td />
              <td className="px-4 py-2.5 text-right">
                <MultiMoney items={tot((h) => h.nav)} compact={false} />
              </td>
              <td className="px-4 py-2.5 text-right">
                <MultiMoney items={tot((h) => h.unfunded)} compact={false} />
              </td>
              <td className="px-4 py-2.5 text-right">
                <MultiMoney items={tot((h) => h.distributed)} compact={false} />
              </td>
              <td colSpan={2} />
            </tr>
          ) : undefined
        }
      />
    </Page>
  );
}

export default function Page_() {
  return (
    <Suspense fallback={<Spinner />}>
      <HoldingsPage />
    </Suspense>
  );
}
