"use client";

import { Building2, ExternalLink, FileText } from "lucide-react";
import Link from "next/link";
import { Suspense, use } from "react";
import { AgentButton, AiBadge, InvestorLink, MultiMoney, assetLabel, byCurrency, plural } from "@/components/admin/shared";
import { fileUrl } from "@/components/documents/upload";
import { useCopilotContext } from "@/components/portal";
import { ActorChip, DataTable, KV, Pill, Progress, Stat, StatusPill, Tabs, fdate, money, pct, useTab } from "@/components/ops";
import { Card, EmptyState, LinkButton, Markdown, Page, SectionTitle, Spinner, relativeTime, useTool } from "@/components/ui";
import type { Actor, Opportunity } from "@/lib/portal/types";

type OppFull = Opportunity & { dataRoom: { id: string; title: string; fileId: string; category: string; date?: string; hasSummary: boolean }[] };
interface Interest {
  holders: number;
  commitment: number;
  nav: number;
  unfunded: number;
  openSubscriptions: number;
  openSubscriptionAmount: number;
  proposals: { total: number; open: number; accepted: number; declined: number };
  holderList: { holdingId: string; investorId: string; investor: string; account: string; commitment: number; called: number; nav: number; unfunded: number; currency: string; inceptionDate: string }[];
  subscriptionList: { id: string; investorId: string; investor: string; account: string; amount: number; currency: string; status: string; createdAt: string; createdBy: Actor }[];
  proposalList: { id: string; investorId: string; investor: string; title: string; status: string; amount?: number; currency?: string; sentAt?: string; aiGenerated?: boolean }[];
  interestedInvestors: { threadId: string; investorId: string; investor: string; subject: string; at: string }[];
}
type TabKey = "overview" | "holders" | "subscriptions" | "proposals" | "interest" | "documents";

function OpportunityPage({ id }: { id: string }) {
  const [tab, setTab] = useTab<TabKey>("overview");
  const { data: o, error } = useTool<OppFull>("get_opportunity", { opportunityId: id }, { interval: 0 });
  const { data: intr } = useTool<Interest[]>("list_opportunity_interest", { opportunityId: id }, { interval: 20000 });
  useCopilotContext(o ? { label: `Opportunity: ${o.name} (${o.id})` } : null);
  if (error && !o) return <Page><EmptyState icon={Building2} title="Opportunity not found">{error}</EmptyState></Page>;
  if (!o) return <Spinner />;
  const i = intr?.[0];
  const navNow = o.navHistory.at(-1);
  const nav12 = o.navHistory.length > 12 ? o.navHistory.at(-13) : o.navHistory[0];
  const calledPct = i && i.commitment ? (i.commitment - i.unfunded) / i.commitment : null;

  return (
    <Page wide>
      <Link href="/admin/opportunities" className="text-[13px] text-muted hover:text-ink">
        ← Opportunities
      </Link>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-gray-800">{o.name}</h1>
            <StatusPill status={o.status} />
            <Pill tone={o.riskLevel >= 6 ? "red" : o.riskLevel >= 4 ? "amber" : "green"}>SRI {o.riskLevel}</Pill>
            {o.sfdr && <Pill>{o.sfdr}</Pill>}
          </div>
          <p className="mt-1 text-sm text-gray-600">
            {o.manager} · {assetLabel(o.assetClass)} · {o.structure === "evergreen" ? "Evergreen" : `Closed-end${o.vintage ? `, vintage ${o.vintage}` : ""}`} · {o.currency}
          </p>
          <p className="mt-2 max-w-3xl text-[14px] text-ink-soft">{o.tagline}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <AgentButton agentId="opportunity-matcher" label="Find suitable investors" task={`Find the Nordhavn investors for whom ${o.name} (${o.id}) is suitable (risk profile, eligibility, liquidity needs, existing exposure, minimum investment ${money(o.minimumInvestment, o.currency)}) and who do not already hold it. Rank the top 5 with a one-line rationale each. Do not create proposals unless asked.`} />
          <LinkButton href="/admin/settings?tab=gp" size="sm">
            GP simulator
          </LinkButton>
        </div>
      </div>

      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Client holders" value={i?.holders ?? "…"} sub={i ? <MultiMoney items={[{ currency: o.currency, amount: i.commitment }]} /> : undefined} />
        <Stat label="Client NAV" value={i ? money(i.nav, o.currency, { compact: true }) : "…"} sub={calledPct !== null && o.structure === "closed_end" ? `${pct(calledPct, 0)} of commitments called` : undefined} />
        <Stat label="Open subscriptions" value={i?.openSubscriptions ?? "…"} sub={i ? money(i.openSubscriptionAmount, o.currency, { compact: true }) : undefined} />
        <Stat label="Proposals" value={i?.proposals.total ?? "…"} sub={i ? `${i.proposals.accepted} accepted · ${i.proposals.open} open · ${i.proposals.declined} declined` : undefined} tone="accent" />
      </div>

      <Tabs
        className="mt-6"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "overview", label: "Overview" },
          { key: "holders", label: "Holders", count: i?.holderList.length },
          { key: "subscriptions", label: "Subscriptions", count: i?.subscriptionList.length },
          { key: "proposals", label: "Proposals", count: i?.proposalList.length },
          { key: "interest", label: "Asked about it", count: i?.interestedInvestors.length },
          { key: "documents", label: "Data room", count: o.dataRoom.length },
        ]}
      />

      <div className="mt-6">
        {tab === "overview" && (
          <div className="grid gap-5 lg:grid-cols-3">
            <div className="space-y-5 lg:col-span-2">
              <Card className="p-5">
                <SectionTitle>Overview</SectionTitle>
                <Markdown className="text-[13px]">{o.overview}</Markdown>
                {o.highlights.length > 0 && (
                  <ul className="mt-4 list-disc space-y-1 pl-5 text-[13px] text-ink-soft">
                    {o.highlights.map((h) => (
                      <li key={h}>{h}</li>
                    ))}
                  </ul>
                )}
              </Card>
              <Card className="p-5">
                <SectionTitle>Share classes</SectionTitle>
                <DataTable
                  dense
                  rows={o.shareClasses}
                  rowKey={(r) => r.id}
                  columns={[
                    { key: "n", header: "Class", cell: (r) => <span className="font-medium text-ink">{r.name}</span> },
                    { key: "c", header: "Currency", cell: (r) => r.currency },
                    { key: "m", header: "Minimum", align: "right", cell: (r) => money(r.min, r.currency) },
                    { key: "f", header: "Mgmt fee", align: "right", cell: (r) => pct(r.managementFee, 2) },
                    { key: "s", header: "Subscription fee", align: "right", cell: (r) => (r.subscriptionFee ? pct(r.subscriptionFee, 2) : "—") },
                    { key: "e", header: "Eligibility", cell: (r) => <span className="text-[12px] text-muted">{r.eligibility ?? "—"}</span> },
                  ]}
                />
              </Card>
              {o.faq.length > 0 && (
                <Card className="p-5">
                  <SectionTitle>FAQ</SectionTitle>
                  <dl className="space-y-3">
                    {o.faq.map((f) => (
                      <div key={f.q}>
                        <dt className="text-[13px] font-medium text-ink">{f.q}</dt>
                        <dd className="text-[13px] text-ink-soft">{f.a}</dd>
                      </div>
                    ))}
                  </dl>
                </Card>
              )}
            </div>
            <div className="space-y-5">
              <Card className="p-5">
                <SectionTitle>Key terms</SectionTitle>
                <KV
                  items={[
                    ["Target return", o.targetReturn],
                    ["Target size", o.targetSize],
                    ["Minimum", money(o.minimumInvestment, o.currency)],
                    ["Eligibility", o.eligibility === "all" ? "All eligible investors" : o.eligibility === "professional" ? "Professional investors" : "Semi-professional and professional"],
                    ["Closing", o.closingDate ? fdate(o.closingDate) : "—"],
                    ["Subscription workflow", o.workflowKey],
                    ...(o.dealingFrequency ? [["Dealing", o.dealingFrequency] as [string, string]] : []),
                    ...(o.noticePeriodDays ? [["Redemption notice", `${o.noticePeriodDays} days`] as [string, string]] : []),
                    ...o.keyTerms.map((k) => [k.label, k.value] as [string, string]),
                  ]}
                />
              </Card>
              {navNow && (
                <Card className="p-5">
                  <SectionTitle>NAV per unit</SectionTitle>
                  <p className="text-2xl font-semibold tabular-nums text-ink">{navNow.nav.toFixed(4)}</p>
                  <p className="text-[12px] text-muted">
                    as of {fdate(navNow.date)}
                    {nav12 && nav12 !== navNow ? ` · ${pct(navNow.nav / nav12.nav - 1)} over ${o.navHistory.length > 12 ? "12 months" : "the period"}` : ""}
                  </p>
                  <Sparkline points={o.navHistory.slice(-24).map((p) => p.nav)} />
                </Card>
              )}
              <Card className="p-5">
                <SectionTitle>Liquidity & suitability</SectionTitle>
                <p className="text-[13px] text-ink-soft">{o.liquidity}</p>
                <p className="mt-2 text-[13px] text-ink-soft">{o.suitability}</p>
                <p className="mt-2 text-[12px] text-muted">Fees: {o.fees}</p>
              </Card>
            </div>
          </div>
        )}

        {tab === "holders" && (
          <DataTable
            rows={i?.holderList}
            rowKey={(r) => r.holdingId}
            href={(r) => `/admin/investors/${r.investorId}?tab=portfolio`}
            empty="No client holds this fund yet."
            columns={[
              { key: "i", header: "Investor", sortValue: (r) => r.investor, cell: (r) => <InvestorLink id={r.investorId} name={r.investor} sub={r.account} /> },
              { key: "c", header: "Commitment", align: "right", sortValue: (r) => r.commitment, cell: (r) => money(r.commitment, r.currency) },
              { key: "cp", header: "Called", align: "right", cell: (r) => (o.structure === "closed_end" && r.commitment ? <span className="inline-flex items-center gap-2"><Progress value={r.called / r.commitment} className="w-12" />{pct(r.called / r.commitment, 0)}</span> : <span className="text-faint">—</span>) },
              { key: "n", header: "NAV", align: "right", sortValue: (r) => r.nav, cell: (r) => money(r.nav, r.currency) },
              { key: "u", header: "Unfunded", align: "right", sortValue: (r) => r.unfunded, cell: (r) => (r.unfunded ? money(r.unfunded, r.currency) : "—") },
              { key: "d", header: "Since", sortValue: (r) => r.inceptionDate, cell: (r) => fdate(r.inceptionDate) },
            ]}
            footer={
              i && i.holderList.length > 1 ? (
                <tr>
                  <td className="px-4 py-2.5 text-[12px]">Total · {plural(i.holders, "investor")}</td>
                  <td className="px-4 py-2.5 text-right">
                    <MultiMoney items={byCurrency(i.holderList, (h) => h.currency, (h) => h.commitment)} compact={false} />
                  </td>
                  <td />
                  <td className="px-4 py-2.5 text-right">
                    <MultiMoney items={byCurrency(i.holderList, (h) => h.currency, (h) => h.nav)} compact={false} />
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <MultiMoney items={byCurrency(i.holderList, (h) => h.currency, (h) => h.unfunded)} compact={false} />
                  </td>
                  <td />
                </tr>
              ) : undefined
            }
          />
        )}

        {tab === "subscriptions" && (
          <DataTable
            rows={i?.subscriptionList}
            rowKey={(r) => r.id}
            href={(r) => `/admin/subscriptions/${r.id}`}
            empty="No subscriptions into this fund."
            columns={[
              { key: "i", header: "Investor", sortValue: (r) => r.investor, cell: (r) => <InvestorLink id={r.investorId} name={r.investor} sub={r.account} /> },
              { key: "a", header: "Amount", align: "right", sortValue: (r) => r.amount, cell: (r) => money(r.amount, r.currency) },
              { key: "s", header: "Status", cell: (r) => <StatusPill status={r.status} /> },
              { key: "b", header: "Prepared by", cell: (r) => <ActorChip actor={r.createdBy} /> },
              { key: "d", header: "Started", sortValue: (r) => r.createdAt, cell: (r) => fdate(r.createdAt) },
            ]}
          />
        )}

        {tab === "proposals" && (
          <DataTable
            rows={i?.proposalList}
            rowKey={(r) => r.id}
            href={(r) => `/admin/proposals/${r.id}`}
            empty="This fund is not in any proposal yet."
            columns={[
              { key: "i", header: "Investor", sortValue: (r) => r.investor, cell: (r) => <InvestorLink id={r.investorId} name={r.investor} /> },
              { key: "t", header: "Proposal", cell: (r) => <span className="inline-flex items-center gap-1.5 text-ink">{r.title}{r.aiGenerated && <AiBadge />}</span> },
              { key: "a", header: "Amount", align: "right", cell: (r) => (r.amount ? money(r.amount, r.currency ?? o.currency) : "—") },
              { key: "s", header: "Status", cell: (r) => <StatusPill status={r.status} /> },
              { key: "d", header: "Sent", cell: (r) => (r.sentAt ? fdate(r.sentAt) : <span className="text-faint">draft</span>) },
            ]}
          />
        )}

        {tab === "interest" && (
          <DataTable
            rows={i?.interestedInvestors}
            rowKey={(r) => r.threadId}
            href={(r) => `/admin/messages?thread=${r.threadId}`}
            empty="No investor has mentioned this fund in messages."
            columns={[
              { key: "i", header: "Investor", cell: (r) => <InvestorLink id={r.investorId} name={r.investor} /> },
              { key: "s", header: "Thread", cell: (r) => r.subject },
              { key: "d", header: "Last message", align: "right", cell: (r) => <span className="text-[12px] text-muted">{relativeTime(r.at)}</span> },
            ]}
          />
        )}

        {tab === "documents" && (
          <DataTable
            rows={o.dataRoom}
            rowKey={(r) => r.id}
            onRowClick={(r) => window.open(fileUrl(r.fileId), "_blank")}
            empty={<EmptyState icon={FileText} title="No data-room documents">The GP has not published documents for this fund.</EmptyState>}
            columns={[
              { key: "t", header: "Document", cell: (r) => <span className="inline-flex items-center gap-2"><FileText size={14} className="text-faint" /><span className="font-medium text-ink">{r.title}</span>{r.hasSummary && <AiBadge title="Has an AI summary" />}</span> },
              { key: "d", header: "Date", cell: (r) => fdate(r.date) },
              { key: "o", header: "", align: "right", cell: () => <ExternalLink size={13} className="inline text-faint" /> },
            ]}
          />
        )}
      </div>
    </Page>
  );
}

function Sparkline({ points }: { points: number[] }) {
  if (points.length < 2) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const w = 260;
  const h = 48;
  const d = points.map((p, k) => `${k === 0 ? "M" : "L"}${((k / (points.length - 1)) * w).toFixed(1)},${(h - ((p - min) / (max - min || 1)) * (h - 4) - 2).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="mt-3 h-12 w-full" preserveAspectRatio="none" aria-hidden>
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" className="text-accent" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export default function Page_({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense fallback={<Spinner />}>
      <OpportunityPage id={id} />
    </Suspense>
  );
}
