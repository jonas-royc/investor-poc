"use client";

import { Building2 } from "lucide-react";
import { Suspense } from "react";
import { AskCopilotLink, assetLabel, FilterBar, MultiMoney, SearchBox, byCurrency, plural } from "@/components/admin/shared";
import { DataTable, Pill, Select, Stat, StatusPill, fdate, money, useParam } from "@/components/ops";
import { EmptyState, Page, PageHeader, Spinner, useTool } from "@/components/ui";

interface OppInterest {
  id: string;
  name: string;
  shortName: string;
  manager: string;
  assetClass: string;
  structure: "closed_end" | "evergreen";
  status: "open" | "upcoming" | "closed";
  currency: string;
  minimumInvestment: number;
  riskLevel: number;
  eligibility: string;
  closingDate?: string;
  targetReturn: string;
  holders: number;
  commitment: number;
  nav: number;
  unfunded: number;
  openSubscriptions: number;
  openSubscriptionAmount: number;
  proposals: { total: number; open: number; accepted: number; declined: number };
  messageMentions: number;
}

function OpportunitiesPage() {
  const [status, setStatus] = useParam("status", "");
  const [q, setQ] = useParam("q", "");
  const { data } = useTool<OppInterest[]>("list_opportunity_interest", {}, { interval: 30000 });
  const rows = (data ?? []).filter((o) => (!status || o.status === status) && (!q || `${o.name} ${o.manager} ${o.assetClass}`.toLowerCase().includes(q.toLowerCase())));
  const open = (data ?? []).filter((o) => o.status === "open");
  return (
    <Page wide>
      <PageHeader
        title="Opportunities"
        subtitle="The GP's fund catalogue (read-only) and how your clients engage with each fund — holders, open subscriptions and proposals."
        actions={<AskCopilotLink prompt="Which of our open opportunities have the most client interest but few subscriptions, and which investors should we follow up with?">Ask Copilot</AskCopilotLink>}
      />
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Open for subscription" value={open.length} sub={`${plural((data ?? []).filter((o) => o.status === "upcoming").length, "upcoming fund")}`} />
        <Stat label="Client NAV in catalogue funds" value={<MultiMoney items={byCurrency(data ?? [], (o) => o.currency, (o) => o.nav)} />} />
        <Stat label="Open subscriptions" value={(data ?? []).reduce((a, o) => a + o.openSubscriptions, 0)} sub={<MultiMoney items={byCurrency(data ?? [], (o) => o.currency, (o) => o.openSubscriptionAmount)} />} />
        <Stat label="Proposals out" value={(data ?? []).reduce((a, o) => a + o.proposals.open, 0)} sub="Sent and not yet answered" tone="accent" />
      </div>
      <FilterBar active={Boolean(status || q)} onClear={() => (setStatus(""), setQ(""))}>
        <SearchBox value={q} onChange={setQ} placeholder="Search fund, manager or asset class" />
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-40" aria-label="Status">
          <option value="">All statuses</option>
          <option value="open">Open</option>
          <option value="upcoming">Upcoming</option>
          <option value="closed">Closed</option>
        </Select>
      </FilterBar>
      <DataTable
        className="mt-4"
        rows={data ? rows : undefined}
        rowKey={(r) => r.id}
        href={(r) => `/admin/opportunities/${r.id}`}
        empty={<EmptyState icon={Building2} title="No opportunities match">Try clearing the filters.</EmptyState>}
        columns={[
          {
            key: "n",
            header: "Fund",
            sortValue: (r) => r.name,
            cell: (r) => (
              <span>
                <span className="block font-medium text-ink">{r.name}</span>
                <span className="text-[12px] text-muted">
                  {r.manager} · {assetLabel(r.assetClass)} · {r.structure === "evergreen" ? "Evergreen" : "Closed-end"}
                </span>
              </span>
            ),
          },
          { key: "s", header: "Status", cell: (r) => <span><StatusPill status={r.status} />{r.closingDate && r.status !== "closed" && <span className="block text-[11px] text-muted">closes {fdate(r.closingDate)}</span>}</span> },
          { key: "r", header: "Risk", align: "center", sortValue: (r) => r.riskLevel, cell: (r) => <Pill tone={r.riskLevel >= 6 ? "red" : r.riskLevel >= 4 ? "amber" : "green"}>SRI {r.riskLevel}</Pill> },
          { key: "m", header: "Minimum", align: "right", sortValue: (r) => r.minimumInvestment, cell: (r) => money(r.minimumInvestment, r.currency, { compact: true }) },
          { key: "h", header: "Holders", align: "right", sortValue: (r) => r.holders, cell: (r) => r.holders || <span className="text-faint">—</span> },
          { key: "nav", header: "Client NAV", align: "right", sortValue: (r) => r.nav, cell: (r) => (r.nav ? money(r.nav, r.currency, { compact: true }) : <span className="text-faint">—</span>) },
          { key: "os", header: "Open subs", align: "right", sortValue: (r) => r.openSubscriptions, cell: (r) => (r.openSubscriptions ? <span>{r.openSubscriptions}<span className="block text-[11px] text-muted">{money(r.openSubscriptionAmount, r.currency, { compact: true })}</span></span> : <span className="text-faint">—</span>) },
          { key: "p", header: "Proposals", align: "right", sortValue: (r) => r.proposals.total, cell: (r) => (r.proposals.total ? <span>{r.proposals.total}<span className="block text-[11px] text-muted">{r.proposals.accepted} accepted · {r.proposals.open} open</span></span> : <span className="text-faint">—</span>) },
          { key: "i", header: "Asked about", align: "right", sortValue: (r) => r.messageMentions, cell: (r) => (r.messageMentions ? plural(r.messageMentions, "thread") : <span className="text-faint">—</span>) },
        ]}
      />
    </Page>
  );
}

export default function Page_() {
  return (
    <Suspense fallback={<Spinner />}>
      <OpportunitiesPage />
    </Suspense>
  );
}
