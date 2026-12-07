"use client";

import { Download, FileText, PieChart, Wallet } from "lucide-react";
import Link from "next/link";
import { Suspense, useMemo, useState } from "react";
import { FullPageSpinner, useCopilotContext, usePortalContext } from "@/components/portal";
import { DataTable, Pill, Segmented, Select, StatusPill, Tabs, fdate, mult, pct, useParam, useTab } from "@/components/ops";
import { Card, EmptyState, Page, PageHeader, SectionTitle, cn, useTool } from "@/components/ui";
import { CashFlowBars, ChartLegend, Donut, LineChart } from "@/components/investor/charts";
import { AiInsightSlot } from "@/components/investor/ai-slots";
import { ExplainButton } from "@/components/ai";
import { DocumentViewer, GainValue, InvestmentCard, Kpi, TxnTypePill, ccy, eur, useScope, type CashFlows, type DocRow, type PortfolioSummary } from "@/components/investor/shared";

type Tab = "overview" | "investments" | "cash-flows";

export default function PortfolioPage() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <Portfolio />
    </Suspense>
  );
}

function Portfolio() {
  const { investorId, accountId } = usePortalContext();
  const scope = useScope({ withAccount: true });
  const [tab, setTab] = useTab<Tab>("overview");
  const { data } = useTool<PortfolioSummary>(investorId ? "get_portfolio_summary" : null, scope, { interval: 30000 });
  useCopilotContext(investorId ? { investorId, accountId, label: accountId ? "Portfolio of one investment account" : "Portfolio (all accounts)" } : null);
  if (!data) return <FullPageSpinner />;
  return (
    <Page wide>
      <PageHeader
        title="Portfolio"
        subtitle={
          <>
            {data.account ? `${data.account.name} (${data.account.number})` : "All investment accounts"} · {data.holdingsCount} investment{data.holdingsCount === 1 ? "" : "s"}
            {data.asOf && ` · valuations as of ${fdate(data.asOf)}`}
          </>
        }
      />
      <Tabs
        className="mt-5"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "overview", label: "Overview" },
          { key: "investments", label: "Investments", count: data.holdingsCount },
          { key: "cash-flows", label: "Cash flows" },
        ]}
      />
      <div className="mt-6">
        {tab === "overview" && <Overview data={data} onShowAll={() => setTab("investments")} />}
        {tab === "investments" && <Investments data={data} />}
        {tab === "cash-flows" && <CashFlowsTab />}
      </div>
    </Page>
  );
}

function Overview({ data, onShowAll }: { data: PortfolioSummary; onShowAll: () => void }) {
  const { investorId, accountId } = usePortalContext();
  const t = data.totalsEur;
  const approx = data.approximate ? "≈ " : "";
  if (!data.holdingsCount && !data.pendingSubscriptions.length)
    return (
      <EmptyState icon={PieChart} title="No investments yet">
        Your portfolio appears here once a subscription has been accepted by the fund. <Link href="/opportunities" className="text-primary-700 hover:underline">Explore opportunities</Link>.
      </EmptyState>
    );
  return (
    <div className="space-y-6">
      <Card className="grid grid-cols-2 gap-x-6 gap-y-5 px-6 py-5 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Value (NAV)" value={`${approx}${eur(t.nav, { compact: true })}`} sub={data.approximate ? "Converted to EUR at indicative rates" : "Latest reported NAV"} />
        <Kpi label="Paid-in" value={`${approx}${eur(t.paidIn, { compact: true })}`} sub={`of ${eur(t.commitment, { compact: true })} committed`} />
        <Kpi label="Distributions" value={`${approx}${eur(t.distributed, { compact: true })}`} sub={`${eur(data.performance.distributionsLast12mEur, { compact: true })} in the last 12 months`} tone="accent" />
        <Kpi label="Unfunded" value={`${approx}${eur(t.unfunded, { compact: true })}`} sub="Commitments not yet called" />
        <Kpi label="Gain / (Loss)" value={<GainValue value={t.gain} currency="EUR" />} sub="NAV + distributions − paid-in" />
        <Kpi label="TVPI · DPI · IRR" value={`${mult(data.performance.tvpi)}`} sub={`DPI ${mult(data.performance.dpi)} · IRR ${pct(data.performance.irr)}`} />
      </Card>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card className="px-5 py-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <SectionTitle className="mb-0">Performance</SectionTitle>
            <ChartLegend items={[{ label: "Value", color: "#2a7b61" }, { label: "Paid-in (cumulative)", color: "#7a8294", dashed: true }, { label: "Distributions (cumulative)", color: "#1f62c0" }]} />
          </div>
          <LineChart
            dates={data.valueHistory.map((v) => v.date)}
            series={[
              { key: "v", label: "Value", color: "#2a7b61", values: data.valueHistory.map((v) => v.valueEur), area: true },
              { key: "p", label: "Paid-in", color: "#7a8294", values: data.valueHistory.map((v) => v.paidInEur), dashed: true },
              { key: "d", label: "Distributions", color: "#1f62c0", values: data.valueHistory.map((v) => v.distributedEur) },
            ]}
            height={260}
            format={(n) => eur(n, { compact: true })}
          />
          {data.approximate && <p className="mt-2 text-xs text-gray-500">Amounts in other currencies are converted to EUR at indicative rates ({Object.entries(data.fx.rates).filter(([c]) => c !== "EUR" && data.totals.some((x) => x.currency === c)).map(([c, r]) => `1 ${c} = ${r} EUR`).join(", ")}).</p>}
        </Card>
        <div className="space-y-6">
          <AiInsightSlot investorId={investorId} accountId={accountId} scope="portfolio" />
          <Card className="px-5 py-4">
            <SectionTitle>By currency</SectionTitle>
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-gray-500">
                  <th className="pb-1.5 font-medium">Currency</th>
                  <th className="pb-1.5 text-right font-medium">NAV</th>
                  <th className="pb-1.5 text-right font-medium">Unfunded</th>
                  <th className="pb-1.5 text-right font-medium">Distributed</th>
                </tr>
              </thead>
              <tbody>
                {data.totals.map((x) => (
                  <tr key={x.currency} className="border-t border-gray-200">
                    <td className="py-1.5 font-medium text-gray-800">{x.currency}</td>
                    <td className="py-1.5 text-right tabular-nums">{ccy(x.nav, x.currency)}</td>
                    <td className="py-1.5 text-right tabular-nums">{ccy(x.unfunded, x.currency)}</td>
                    <td className="py-1.5 text-right tabular-nums">{ccy(x.distributed, x.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      </div>

      <section>
        <SectionTitle>Allocation</SectionTitle>
        <div className="grid gap-4 lg:grid-cols-3">
          {(
            [
              ["By asset class", data.allocation.byAssetClass],
              ["By fund", data.allocation.byFund],
              ["By currency", data.allocation.byCurrency],
            ] as const
          ).map(([title, items]) => (
            <Card key={title} className="px-5 py-4">
              <p className="mb-3 text-sm font-medium text-gray-700">{title}</p>
              <Donut items={items.map((a) => ({ label: a.label, value: a.valueEur, pct: a.pct }))} format={(n) => eur(n, { compact: true })} center={{ label: "NAV", value: eur(t.nav, { compact: true }) }} size={132} />
            </Card>
          ))}
        </div>
      </section>

      {data.upcomingCalls.length > 0 && (
        <section>
          <SectionTitle>Upcoming capital calls</SectionTitle>
          <DataTable
            rows={data.upcomingCalls}
            rowKey={(r) => r.id}
            href={(r) => `/portfolio/${r.holdingId}`}
            dense
            columns={[
              { key: "fund", header: "Fund", cell: (r) => <span className="font-medium text-gray-800">{r.opportunity}</span> },
              { key: "acc", header: "Account", cell: (r) => r.account },
              { key: "due", header: "Due", cell: (r) => fdate(r.dueDate) },
              { key: "status", header: "Status", cell: (r) => <StatusPill status={r.status} /> },
              { key: "amt", header: "Amount", align: "right", cell: (r) => <span className="font-medium">{ccy(r.amount, r.currency)}</span> },
            ]}
          />
        </section>
      )}

      {data.pendingSubscriptions.length > 0 && (
        <section>
          <SectionTitle>Pending admission</SectionTitle>
          <DataTable
            rows={data.pendingSubscriptions}
            rowKey={(r) => r.id}
            href={(r) => r.href}
            dense
            columns={[
              { key: "fund", header: "Fund", cell: (r) => <span className="font-medium text-gray-800">{r.opportunity}</span> },
              { key: "acc", header: "Account", cell: (r) => r.account },
              { key: "status", header: "Status", cell: (r) => <StatusPill status={r.status} /> },
              { key: "upd", header: "Updated", cell: (r) => fdate(r.updatedAt) },
              { key: "amt", header: "Intended commitment", align: "right", cell: (r) => ccy(r.amount, r.currency) },
            ]}
          />
        </section>
      )}

      <section>
        <SectionTitle actions={<button onClick={onShowAll} className="text-[13px] font-medium text-primary-700 hover:underline">Show all</button>}>Investments</SectionTitle>
        <div className="space-y-3">
          {data.holdings.slice(0, 4).map((h) => (
            <InvestmentCard key={h.id} h={h} showAccount={!data.account} />
          ))}
        </div>
      </section>
    </div>
  );
}

function Investments({ data }: { data: PortfolioSummary }) {
  const [filter, setFilter] = useState<"all" | "closed_end" | "evergreen">("all");
  const rows = data.holdings.filter((h) => filter === "all" || h.structure === filter);
  const groups = useMemo(() => {
    const m = new Map<string, typeof rows>();
    for (const h of rows) m.set(h.account, [...(m.get(h.account) ?? []), h]);
    return [...m.entries()];
  }, [rows]);
  if (!data.holdings.length) return <EmptyState icon={Wallet} title="No investments yet">Once the fund accepts a subscription, the investment shows here.</EmptyState>;
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: `All (${data.holdings.length})` },
            { value: "closed_end", label: "Closed-end" },
            { value: "evergreen", label: "Evergreen" },
          ]}
        />
        <p className="text-xs text-gray-500">Values in each fund&apos;s own currency, as of the latest report.</p>
      </div>
      <div className="space-y-6">
        {groups.map(([account, hs]) => (
          <section key={account}>
            {!data.account && <p className="mb-2 text-sm font-bold text-gray-700">{account}</p>}
            <div className="space-y-3">
              {hs.map((h) => (
                <InvestmentCard key={h.id} h={h} showAccount={false} />
              ))}
            </div>
          </section>
        ))}
        {!rows.length && <p className="py-8 text-center text-sm text-gray-500">No investments of this type.</p>}
      </div>
    </div>
  );
}

function CashFlowsTab() {
  const { investorId } = usePortalContext();
  const scope = useScope({ withAccount: true });
  const [type, setType] = useParam("type", "");
  const [status, setStatus] = useParam("status", "");
  const [fund, setFund] = useParam("fund", "");
  const [dir, setDir] = useParam("dir", "");
  const [doc, setDoc] = useState<DocRow | null>(null);
  const { data } = useTool<CashFlows>(investorId ? "get_cash_flows" : null, { ...scope, type: type || undefined, status: status || undefined, opportunityId: fund || undefined, direction: dir || undefined }, { interval: 30000 });
  const { data: all } = useTool<CashFlows>(investorId ? "get_cash_flows" : null, { ...scope, limit: 1 }, { interval: 0 });
  const { data: docs } = useTool<DocRow[]>(investorId ? "list_documents" : null, { investorId, excludeDataRoom: true }, { interval: 0 });
  const funds = Object.keys(all?.counts.opportunity ?? {});
  const fundName = (id: string) => data?.rows.find((r) => r.opportunityId === id)?.opportunity ?? id.replace("opp_", "");
  const exportCsv = () => {
    if (!data) return;
    const head = ["Date", "Due date", "Fund", "Account", "Type", "Status", "Currency", "Amount (signed)", "Description"];
    const lines = data.rows.map((r) => [r.date, r.dueDate ?? "", r.opportunity, r.account, r.type, r.status, r.currency, r.signedAmount, r.description].map((v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v))).join(","));
    const blob = new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `cash-flows_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  };
  const filtered = Boolean(type || status || fund || dir);
  return (
    <div className="space-y-6">
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <Card className="px-5 py-4">
          <SectionTitle>Summary</SectionTitle>
          {!data ? null : data.summary.length === 0 ? (
            <p className="text-sm text-gray-500">No cash flows match.</p>
          ) : (
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-gray-500">
                  <th className="pb-1.5 font-medium" />
                  <th className="pb-1.5 text-right font-medium">Paid in</th>
                  <th className="pb-1.5 text-right font-medium">Received</th>
                  <th className="pb-1.5 text-right font-medium">Net</th>
                  <th className="pb-1.5 text-right font-medium">Upcoming</th>
                </tr>
              </thead>
              <tbody>
                {data.summary.map((x) => (
                  <tr key={x.currency} className="border-t border-gray-200">
                    <td className="py-1.5 font-medium text-gray-800">{x.currency}</td>
                    <td className="py-1.5 text-right tabular-nums">{ccy(x.paidIn, x.currency)}</td>
                    <td className="py-1.5 text-right tabular-nums text-primary-700">{ccy(x.received, x.currency)}</td>
                    <td className="py-1.5 text-right tabular-nums">
                      <GainValue value={x.net} currency={x.currency} />
                    </td>
                    <td className={cn("py-1.5 text-right tabular-nums", x.overdue > 0 && "text-red-600")}>{x.upcoming ? ccy(x.upcoming, x.currency) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card className="px-5 py-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <SectionTitle className="mb-0">Per year (≈ EUR)</SectionTitle>
            <ChartLegend items={[{ label: "Received", color: "#2a7b61" }, { label: "Paid in", color: "#7a8294" }]} />
          </div>
          <CashFlowBars rows={(data?.byYear ?? []).map((y) => ({ year: y.year, paidIn: y.paidInEur, received: y.receivedEur }))} format={(n) => eur(n, { compact: true })} height={180} />
        </Card>
      </div>

      <section>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Select value={fund} onChange={(e) => setFund(e.target.value)} className="w-auto min-w-[200px]">
            <option value="">All funds</option>
            {funds.map((f) => (
              <option key={f} value={f}>
                {fundName(f)} ({all?.counts.opportunity[f]})
              </option>
            ))}
          </Select>
          <Select value={type} onChange={(e) => setType(e.target.value)} className="w-auto">
            <option value="">All types</option>
            {Object.entries(all?.counts.type ?? {}).map(([k, n]) => (
              <option key={k} value={k}>
                {k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())} ({n})
              </option>
            ))}
          </Select>
          <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-auto">
            <option value="">All statuses</option>
            {Object.entries(all?.counts.status ?? {}).map(([k, n]) => (
              <option key={k} value={k}>
                {k.replace(/^./, (c) => c.toUpperCase())} ({n})
              </option>
            ))}
          </Select>
          <Segmented
            value={(dir || "all") as "all" | "in" | "out"}
            onChange={(v) => setDir(v === "all" ? "" : v)}
            options={[
              { value: "all", label: "All" },
              { value: "in", label: "Paid in" },
              { value: "out", label: "Received" },
            ]}
          />
          {filtered && (
            <button onClick={() => (setType(""), setStatus(""), setFund(""), setDir(""))} className="text-[13px] text-primary-700 hover:underline">
              Clear all
            </button>
          )}
          <span className="flex-1" />
          <button onClick={exportCsv} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-primary-600 hover:bg-primary-100">
            <Download size={14} /> Export CSV
          </button>
        </div>
        <DataTable
          rows={data?.rows}
          rowKey={(r) => r.id}
          href={(r) => `/portfolio/${r.holdingId}`}
          dense
          empty={filtered ? "No cash flows match these filters." : "Cash flows appear here once your first investment is admitted."}
          rowClassName={(r) => (r.status === "overdue" ? "bg-red-100/40" : r.status === "due" || r.status === "scheduled" ? "bg-yellow-50" : undefined)}
          columns={[
            { key: "date", header: "Date", cell: (r) => fdate(r.status === "paid" || r.status === "settled" ? r.date : (r.dueDate ?? r.date)), sortValue: (r) => r.dueDate ?? r.date },
            { key: "fund", header: "Fund", cell: (r) => <span className="font-medium text-gray-800">{r.opportunity}</span> },
            { key: "type", header: "Type", cell: (r) => <TxnTypePill type={r.type} /> },
            { key: "desc", header: "Description", cell: (r) => <span className="line-clamp-1 max-w-[320px] text-gray-600">{r.description}</span>, sortable: false },
            { key: "acc", header: "Account", cell: (r) => <span className="text-gray-600">{r.account.replace(/^.*\(/, "").replace(")", "")}</span> },
            { key: "status", header: "Status", cell: (r) => <StatusPill status={r.status} /> },
            {
              key: "explain",
              header: "",
              sortable: false,
              cell: (r) => (
                <span onClick={(e) => e.stopPropagation()}>
                  <ExplainButton kind={r.type === "capital_call" ? "capital_call" : r.type === "distribution" ? "distribution" : "transaction"} id={r.id} name={`${r.opportunity} ${r.type.replace(/_/g, " ")} ${ccy(r.amount, r.currency)} ${fdate(r.dueDate ?? r.date)}`} size="xs" variant="ghost" context={{ holdingId: r.holdingId, transactionId: r.id }} />
                </span>
              ),
            },
            {
              key: "doc",
              header: "",
              cell: (r) => {
                const d = r.noticeDocId ? docs?.find((x) => x.id === r.noticeDocId) : undefined;
                return d ? (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setDoc(d);
                    }}
                    className="inline-flex items-center gap-1 text-xs text-primary-700 hover:underline"
                  >
                    <FileText size={12} /> Notice
                  </button>
                ) : null;
              },
            },
            { key: "amt", header: "Amount", align: "right", cell: (r) => <span className={cn("font-medium", r.direction === "out" ? "text-primary-700" : "text-gray-800")}>{ccy(r.signedAmount, r.currency, { sign: true })}</span>, sortValue: (r) => r.signedAmount },
          ]}
        />
        {data && data.total > data.rows.length && <p className="mt-2 text-xs text-gray-500">Showing {data.rows.length} of {data.total}.</p>}
        <p className="mt-2 text-xs text-gray-500">
          <Pill tone="gray">−</Pill> paid in by you (capital calls, subscriptions, fees) · <Pill tone="green">+</Pill> received by you (distributions, redemptions)
        </p>
      </section>
      <DocumentViewer doc={doc} onClose={() => setDoc(null)} />
    </div>
  );
}
