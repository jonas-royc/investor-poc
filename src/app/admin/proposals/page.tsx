"use client";

import { FileSignature, Plus } from "lucide-react";
import { Suspense, useState } from "react";
import { AiBadge, FilterBar, InvestorLink, MultiMoney, SearchBox, plural } from "@/components/admin/shared";
import { ActorChip, DataTable, Stat, StatusPill, Tabs, fdate, useTab } from "@/components/ops";
import { EmptyState, LinkButton, Page, PageHeader, Spinner, relativeTime, useTool } from "@/components/ui";
import type { Actor } from "@/lib/portal/types";

interface ProposalRow {
  id: string;
  investorId: string;
  investor: string;
  title: string;
  status: "draft" | "sent" | "viewed" | "accepted" | "declined";
  items: { opportunity: string; shortName?: string; amount: number; currency: string }[];
  totals: { currency: string; amount: number }[];
  createdBy: Actor;
  createdAt: string;
  sentAt?: string;
  viewedAt?: string;
  decidedAt?: string;
  investorComment?: string;
  aiGenerated: boolean;
}
type TabKey = "all" | ProposalRow["status"];

function ProposalsPage() {
  const [tab, setTab] = useTab<TabKey>("all");
  const [q, setQ] = useState("");
  const { data } = useTool<ProposalRow[]>("list_proposals", {}, { interval: 15000 });
  const all = data ?? [];
  const c = (k: TabKey) => (k === "all" ? all.length : all.filter((p) => p.status === k).length);
  const rows = all.filter((p) => (tab === "all" || p.status === tab) && (!q || `${p.title} ${p.investor} ${p.items.map((i) => i.opportunity).join(" ")}`.toLowerCase().includes(q.toLowerCase())));
  const decided = all.filter((p) => p.status === "accepted" || p.status === "declined");
  return (
    <Page wide>
      <PageHeader
        title="Proposals"
        subtitle="Investment proposals to clients — one or more opportunities with suggested amounts and a rationale. Drafts stay invisible to the investor until you send them."
        actions={
          <LinkButton href="/admin/proposals/new" variant="primary">
            <Plus size={15} /> New proposal
          </LinkButton>
        }
      />
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Drafts" value={c("draft")} sub={`${all.filter((p) => p.status === "draft" && p.aiGenerated).length} prepared by AI`} />
        <Stat label="Waiting for the investor" value={c("sent") + c("viewed")} sub={`${c("viewed")} opened`} />
        <Stat label="Accepted" value={c("accepted")} sub={decided.length ? `${Math.round((c("accepted") / decided.length) * 100)}% of decided` : undefined} tone="accent" />
        <Stat label="Declined" value={c("declined")} />
      </div>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={(["all", "draft", "sent", "viewed", "accepted", "declined"] as TabKey[]).map((k) => ({ key: k, label: k === "all" ? "All" : k[0].toUpperCase() + k.slice(1), count: c(k) }))}
      />
      <FilterBar>
        <SearchBox value={q} onChange={setQ} placeholder="Search proposal, investor or fund" />
      </FilterBar>
      <DataTable
        className="mt-4"
        rows={data ? rows : undefined}
        rowKey={(r) => r.id}
        href={(r) => `/admin/proposals/${r.id}`}
        empty={<EmptyState icon={FileSignature} title="No proposals here">Create one, or ask the Opportunity Matcher on an investor&apos;s profile to suggest one.</EmptyState>}
        columns={[
          { key: "t", header: "Proposal", sortValue: (r) => r.title, cell: (r) => <span><span className="flex items-center gap-1.5 font-medium text-ink">{r.title}{r.aiGenerated && <AiBadge />}</span><span className="text-[12px] text-muted">{r.items.map((i) => i.shortName ?? i.opportunity).join(" · ")}</span></span> },
          { key: "i", header: "Investor", sortValue: (r) => r.investor, cell: (r) => <InvestorLink id={r.investorId} name={r.investor} /> },
          { key: "a", header: "Amount", align: "right", cell: (r) => <MultiMoney items={r.totals} compact={false} /> },
          { key: "s", header: "Status", cell: (r) => <span><StatusPill status={r.status} />{r.investorComment && <span className="mt-0.5 block max-w-[220px] truncate text-[11px] text-muted" title={r.investorComment}>&ldquo;{r.investorComment}&rdquo;</span>}</span> },
          { key: "b", header: "Prepared by", cell: (r) => <ActorChip actor={r.createdBy} /> },
          { key: "d", header: "Sent", sortValue: (r) => r.sentAt ?? r.createdAt, cell: (r) => <span className="text-[12px] text-muted">{r.sentAt ? fdate(r.sentAt) : `draft · ${relativeTime(r.createdAt)}`}</span> },
        ]}
      />
      <p className="mt-3 text-[12px] text-muted">{plural(all.length, "proposal")} in total.</p>
    </Page>
  );
}

export default function Page_() {
  return (
    <Suspense fallback={<Spinner />}>
      <ProposalsPage />
    </Suspense>
  );
}
