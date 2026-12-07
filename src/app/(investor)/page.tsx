"use client";

import { AlertTriangle, ArrowRight, Banknote, CalendarClock, CheckCircle2, ClipboardList, FileText, Inbox, MessageSquare, PenLine, ShieldCheck, Sparkles, UserRoundCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { FullPageSpinner, useCopilotContext, usePortalContext } from "@/components/portal";
import { Pill, fdate, mult, pct } from "@/components/ops";
import { Card, EmptyState, LinkButton, Page, SectionTitle, cn, relativeTime, useTool } from "@/components/ui";
import { ChartLegend, LineChart } from "@/components/investor/charts";
import { AiInsightSlot } from "@/components/investor/ai-slots";
import { ConfirmationsList } from "@/components/ai";
import { DocumentViewer, Kpi, ccy, docCategory, eur, useScope, type DocRow, type NextAction, type NextActions, type PortfolioSummary } from "@/components/investor/shared";
import { activityText, type ActivityEntry } from "@/lib/portal/types";

const ICON: Record<string, typeof Banknote> = {
  capital_call: Banknote,
  capital_call_overdue: AlertTriangle,
  onboarding: UserRoundCheck,
  onboarding_changes: AlertTriangle,
  onboarding_submitted: CheckCircle2,
  kyc_expiring: CalendarClock,
  subscription_sign: PenLine,
  subscription_draft: ClipboardList,
  proposal: Sparkles,
  confirmations: ShieldCheck,
  message: MessageSquare,
  documents: FileText,
};

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export default function HomePage() {
  const { investorId, accountId, isImpersonating, me } = usePortalContext();
  const scope = useScope({ withAccount: true });
  const { data: summary } = useTool<PortfolioSummary>(investorId ? "get_portfolio_summary" : null, scope, { interval: 30000 });
  const { data: next } = useTool<NextActions>(investorId ? "get_next_actions" : null, { investorId }, { interval: 15000 });
  const { data: docs, refresh: refreshDocs } = useTool<DocRow[]>(investorId ? "list_documents" : null, { investorId, accountId, excludeDataRoom: true, limit: 6 }, { interval: 30000 });
  const { data: feed } = useTool<ActivityEntry[]>(investorId ? "get_activity_feed" : null, { investorId, limit: 8 }, { interval: 30000 });
  const [doc, setDoc] = useState<DocRow | null>(null);
  useCopilotContext(investorId ? { investorId, label: "Investor home" } : null);

  if (!next || !summary) return <FullPageSpinner />;
  const t = summary.totalsEur;
  const urgent = next.items.filter((i) => i.priority <= 2).length;
  const calls = summary.upcomingCalls.slice(0, 4);

  return (
    <Page wide>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-gray-800">
            {greeting()}, {next.firstName}
          </h1>
          <p className="mt-1 text-sm text-gray-600">
            {next.items.length ? `${next.items.length} thing${next.items.length === 1 ? "" : "s"} need${next.items.length === 1 ? "s" : ""} your attention${urgent ? ` (${urgent} urgent)` : ""}` : "Everything is up to date"} · Your advisor is {next.advisor.name}
            {isImpersonating && <span className="text-gray-500"> · viewed by {me?.name}</span>}
          </p>
        </div>
        <div className="flex gap-2">
          <LinkButton href="/messages?new=1" size="sm">
            <MessageSquare size={14} /> Message {next.advisor.name.split(" ")[0]}
          </LinkButton>
          <LinkButton href="/opportunities" size="sm" variant="primary">
            Explore opportunities <ArrowRight size={14} />
          </LinkButton>
        </div>
      </div>

      {/* Portfolio value */}
      <Card className="mt-6 overflow-hidden">
        <div className="grid gap-0 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <div className="border-b border-gray-300 px-6 py-5 lg:border-b-0 lg:border-r">
            <p className="text-sm text-gray-600">
              Portfolio value{summary.account ? ` · ${summary.account.name}` : ""} {summary.approximate && <span title={summary.fx.note} className="cursor-help text-gray-500">(≈ in EUR)</span>}
            </p>
            <p className="mt-1 text-[32px] leading-10 font-bold tabular-nums tracking-tight text-gray-800">
              {summary.approximate ? "≈ " : ""}
              {eur(t.nav)}
            </p>
            <p className="mt-1 text-[13px] text-gray-500">
              {summary.holdingsCount} investment{summary.holdingsCount === 1 ? "" : "s"}
              {summary.asOf ? ` · latest valuation ${fdate(summary.asOf)}` : ""}
            </p>
            {summary.totals.length > 1 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {summary.totals.map((x) => (
                  <Pill key={x.currency} tone="gray">
                    {ccy(x.nav, x.currency)}
                  </Pill>
                ))}
              </div>
            )}
            <div className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4">
              <Kpi label="Unfunded commitments" value={eur(t.unfunded, { compact: true })} sub="Still to be called" />
              <Kpi label="Distributions (12 m)" value={eur(summary.performance.distributionsLast12mEur, { compact: true })} sub={`YTD ${eur(summary.performance.distributionsYtdEur, { compact: true })}`} tone="accent" />
              <Kpi label="TVPI" value={mult(summary.performance.tvpi)} sub="Total value / paid-in" />
              <Kpi label="IRR" value={pct(summary.performance.irr)} sub="Since inception (≈ EUR)" />
            </div>
          </div>
          <div className="px-5 py-4">
            <div className="mb-1 flex items-center justify-between">
              <p className="text-sm font-medium text-gray-700">Value and paid-in capital</p>
              <ChartLegend items={[{ label: "Value", color: "#2a7b61" }, { label: "Paid-in", color: "#7a8294", dashed: true }]} />
            </div>
            <LineChart
              dates={summary.valueHistory.map((v) => v.date)}
              series={[
                { key: "v", label: "Value", color: "#2a7b61", values: summary.valueHistory.map((v) => v.valueEur), area: true },
                { key: "p", label: "Paid-in", color: "#7a8294", values: summary.valueHistory.map((v) => v.paidInEur), dashed: true },
              ]}
              height={230}
              format={(n) => eur(n, { compact: true })}
              empty="Your portfolio chart appears once your first investment is admitted."
            />
            <div className="mt-1 text-right">
              <Link href="/portfolio" className="text-[13px] font-medium text-primary-700 hover:underline">
                Open portfolio →
              </Link>
            </div>
          </div>
        </div>
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <section>
          <SectionTitle>Next actions</SectionTitle>
          {next.items.length === 0 ? (
            <EmptyState icon={CheckCircle2} title="You're all set">
              No capital calls, signatures or onboarding steps are waiting for you.
            </EmptyState>
          ) : (
            <Card className="divide-y divide-gray-200">
              {next.items.slice(0, 8).map((a, k) => (
                <ActionRow key={`${a.kind}-${a.refId ?? k}`} a={a} />
              ))}
            </Card>
          )}

          {next.items.some((i) => i.kind === "confirmations") && (
            <div className="mt-6">
              <SectionTitle actions={<Link href="/confirmations" className="text-[13px] font-medium text-primary-700 hover:underline">All confirmations</Link>}>Waiting for your confirmation</SectionTitle>
              <ConfirmationsList pendingOnly limitDecided={0} />
            </div>
          )}

          {next.proposals.filter((p) => p.status === "sent" || p.status === "viewed").length > 0 && (
            <div className="mt-6">
              <SectionTitle actions={<Link href="/opportunities?tab=proposals" className="text-[13px] font-medium text-primary-700 hover:underline">All proposals</Link>}>Proposals from your advisor</SectionTitle>
              <div className="grid gap-3 sm:grid-cols-2">
                {next.proposals
                  .filter((p) => p.status === "sent" || p.status === "viewed")
                  .map((p) => (
                    <Link key={p.id} href={`/opportunities?proposal=${p.id}`} className="rounded-lg border border-gray-300 bg-white px-4 py-3.5 hover:border-primary-300 hover:bg-primary-100/30">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate font-medium text-gray-800">{p.title}</p>
                        {p.status === "sent" && <Pill tone="blue">New</Pill>}
                      </div>
                      <p className="mt-1 text-[13px] text-gray-600">{p.items.map((i) => `${i.shortName ?? i.opportunity} ${ccy(i.amount, i.currency, { compact: true })}`).join(" · ")}</p>
                      <p className="mt-1.5 text-xs text-gray-500">From {p.createdByName} · {fdate(p.sentAt ?? p.createdAt)}</p>
                    </Link>
                  ))}
              </div>
            </div>
          )}

          <div className="mt-6">
            <SectionTitle actions={<Link href="/documents" className="text-[13px] font-medium text-primary-700 hover:underline">All documents</Link>}>Latest documents</SectionTitle>
            {!docs ? null : docs.length === 0 ? (
              <EmptyState icon={FileText} title="No documents yet">Notices, reports and statements appear here when they are published.</EmptyState>
            ) : (
              <Card className="divide-y divide-gray-200">
                {docs.map((d) => (
                  <button key={d.id} onClick={() => setDoc(d)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-gray-100">
                    <span className={cn("size-2 shrink-0 rounded-full", d.read ? "bg-transparent" : "bg-primary-600")} title={d.read ? undefined : "Unread"} />
                    <FileText size={16} className="shrink-0 text-gray-500" />
                    <span className="min-w-0 flex-1">
                      <span className={cn("block truncate text-sm", d.read ? "text-gray-700" : "font-medium text-gray-800")}>{d.title}</span>
                      <span className="block text-xs text-gray-500">
                        {docCategory(d.category)}
                        {d.opportunity ? ` · ${d.opportunity}` : ""}
                      </span>
                    </span>
                    {d.hasSummary && (
                      <span title="Plain-language summary available" className="text-primary-600">
                        <Sparkles size={14} />
                      </span>
                    )}
                    <span className="shrink-0 text-xs text-gray-500">{fdate(d.date ?? d.uploadedAt)}</span>
                  </button>
                ))}
              </Card>
            )}
          </div>
        </section>

        <aside className="space-y-6">
          <AiInsightSlot investorId={investorId} accountId={accountId} scope="home" />

          <section>
            <SectionTitle>Capital calls due</SectionTitle>
            {calls.length === 0 ? (
              <Card className="px-4 py-5 text-center text-sm text-gray-500">No capital calls due.</Card>
            ) : (
              <Card className="divide-y divide-gray-200">
                {calls.map((c) => (
                  <Link key={c.id} href={`/portfolio/${c.holdingId}`} className="block px-4 py-3 hover:bg-gray-100">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-gray-800">{c.opportunity}</span>
                      <span className="shrink-0 text-sm font-bold tabular-nums text-gray-800">{ccy(c.amount, c.currency)}</span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2 text-xs text-gray-500">
                      <span className="truncate">{c.account}</span>
                      <span className={cn(c.status === "overdue" && "font-medium text-red-600")}>{c.status === "overdue" ? "Overdue · " : "Due "}{fdate(c.dueDate)}</span>
                    </div>
                  </Link>
                ))}
              </Card>
            )}
          </section>

          <section>
            <SectionTitle>Recent activity</SectionTitle>
            {!feed?.length ? (
              <Card className="px-4 py-5 text-center text-sm text-gray-500">No activity yet.</Card>
            ) : (
              <Card className="px-4 py-2">
                <ol className="divide-y divide-gray-200">
                  {feed.map((e) => (
                    <li key={e.id} className="py-2.5 text-[13px]">
                      {e.href ? (
                        <Link href={e.href} className="text-gray-700 hover:text-primary-700">
                          {activityText(e)}
                        </Link>
                      ) : (
                        <span className="text-gray-700">{activityText(e)}</span>
                      )}
                      <span className="mt-0.5 block text-xs text-gray-500">{relativeTime(e.at)}</span>
                    </li>
                  ))}
                </ol>
              </Card>
            )}
          </section>

          <Card className="flex items-center gap-3 px-4 py-3.5">
            <Inbox size={18} className="text-gray-500" />
            <div className="min-w-0 flex-1 text-[13px]">
              <p className="font-medium text-gray-800">Questions?</p>
              <p className="text-gray-600">Write to {next.advisor.name} through secure messages.</p>
            </div>
            <LinkButton href="/messages?new=1" size="sm">
              Write
            </LinkButton>
          </Card>
        </aside>
      </div>
      <DocumentViewer doc={doc} onClose={() => setDoc(null)} onRead={() => refreshDocs()} />
    </Page>
  );
}

function ActionRow({ a }: { a: NextAction }) {
  const Icon = ICON[a.kind] ?? ClipboardList;
  const danger = a.kind === "capital_call_overdue" || a.kind === "onboarding_changes";
  const strong = a.priority <= 2;
  return (
    <Link href={a.href} className="group flex items-start gap-3 px-4 py-3.5 hover:bg-gray-100">
      <span className={cn("mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-full", danger ? "bg-red-100 text-red-600" : strong ? "bg-yellow-100 text-yellow-700" : "bg-primary-100 text-primary-600")}>
        <Icon size={16} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-gray-800">{a.title}</span>
        <span className="mt-0.5 block text-[13px] leading-5 text-gray-600">{a.detail}</span>
      </span>
      <ArrowRight size={16} className="mt-1 shrink-0 text-gray-400 group-hover:text-primary-600" />
    </Link>
  );
}
