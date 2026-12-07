"use client";

import { AlertTriangle, ArrowLeftRight, CheckCheck, ClipboardCheck, FileSignature, Inbox, MailPlus, MessagesSquare, ShieldAlert, Sparkles, Timer, UserRound, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AttentionCard, FunnelBar, MultiMoney, SeeAll, plural } from "@/components/admin/shared";
import { Composer } from "@/components/Composer";
import { AiSummaryCard } from "@/components/ai"; // Area D: cached advisor briefing
import { usePortalContext } from "@/components/portal";
import { RunList } from "@/components/RunList";
import { BarList, Pill, Stat, StatusPill, fdate, money } from "@/components/ops";
import { Card, LiveDot, Page, SectionTitle, cn, usePolling, useTool } from "@/components/ui";
import type { RunSummary } from "@/lib/types";
import { BASE } from "@/lib/base";

interface Dashboard {
  today: string;
  aum: { byCurrency: { currency: string; commitment: number; called: number; distributed: number; nav: number; unfunded: number }[]; indicativeEur: { nav: number; commitment: number; unfunded: number; called: number; distributed: number }; fxNote: string };
  allocationByAssetClass: { assetClass: string; navEur: number }[];
  investors: { total: number; byStatus: Record<string, number> };
  accounts: number;
  holdings: number;
  onboardingFunnel: { status: string; count: number }[];
  onboarding: { inProgress: number; stalled: number; stalledDays: number; submitted: number; changesRequested: number };
  capitalCalls: { next30Days: number; amountsByCurrency: { currency: string; amount: number }[]; overdue: number; investorsAffected: number; upcoming: { id: string; investorId: string; investor: string; opportunity: string; amount: number; currency: string; dueDate?: string; status: string }[] };
  approvalsWaiting: number;
  confirmationsWaiting: number;
  subscriptions: { open: number; byStatus: Record<string, number> };
  invites: { sent: number; drafts: number; acceptedLast30Days: number };
  messages: { waitingOnAdvisor: number };
  topInvestors: { id: string; name: string; nav: number }[];
  needsAttention: { kind: string; severity: "high" | "medium" | "low"; title: string; detail: string; href: string; investorId?: string; at?: string }[];
}

const KIND_ICON: Record<string, LucideIcon> = {
  overdue_call: AlertTriangle,
  call_due_soon: Timer,
  message: MessagesSquare,
  approvals: CheckCheck,
  submitted: ClipboardCheck,
  changes_requested: ClipboardCheck,
  stalled: Timer,
  awaiting_signature: FileSignature,
  kyc_expiry: ShieldAlert,
  invite_expiring: MailPlus,
};

const SUGGESTIONS = ["Which onboardings have been stuck more than 14 days?", "Who has a capital call due next week with low liquidity?", "Prepare a review for Erik Lindqvist", "Draft invites for three prospects I met at the Aarhus seminar"];

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Working late" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export default function AdminDashboard() {
  const router = useRouter();
  const { me } = usePortalContext();
  const [prompt, setPrompt] = useState("");
  const { data: d } = useTool<Dashboard>("get_admin_dashboard", {}, { interval: 15000 });
  const { data: runs } = usePolling<RunSummary[]>(`${BASE}/api/runs?limit=6`, { interval: 4000 });
  const ask = (q: string) => q.trim() && router.push(`/admin/copilot?q=${encodeURIComponent(q.trim())}`);
  const eur = d?.aum.indicativeEur;
  const funnel = d?.onboardingFunnel ?? [];
  const f = (st: string) => funnel.find((x) => x.status === st)?.count ?? 0;
  const running = runs?.some((r) => r.status === "running");

  return (
    <Page wide>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-gray-800">
            {greeting()}
            {me?.name ? `, ${me.name.split(" ")[0]}` : ""}
          </h1>
          <p className="mt-1 text-sm text-gray-600">
            Nordhavn Private Bank · advisor portal · {d ? fdate(d.today) : "…"} · {d ? `${d.investors.total} investors, ${d.accounts} accounts, ${d.holdings} holdings` : ""}
          </p>
        </div>
      </div>

      {/* KPIs */}
      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <Stat label="Assets under management (NAV)" value={eur ? money(eur.nav, "EUR", { compact: true }) : "—"} sub={<span title={d?.aum.fxNote}>{d ? <MultiMoney items={d.aum.byCurrency.map((x) => ({ currency: x.currency, amount: x.nav }))} /> : "…"} · indicative EUR</span>} />
        <Stat label="Commitments" value={eur ? money(eur.commitment, "EUR", { compact: true }) : "—"} sub={eur ? `${Math.round((eur.called / Math.max(1, eur.commitment)) * 100)}% called · ${money(eur.distributed, "EUR", { compact: true })} distributed` : "…"} />
        <Stat label="Unfunded commitments" value={eur ? money(eur.unfunded, "EUR", { compact: true }) : "—"} sub={d ? <MultiMoney items={d.aum.byCurrency.map((x) => ({ currency: x.currency, amount: x.unfunded }))} /> : "…"} />
        <Stat label="Investors" value={d ? d.investors.byStatus.active ?? 0 : "—"} sub={d ? `active · ${d.investors.byStatus.onboarding ?? 0} onboarding · ${d.investors.byStatus.invited ?? 0} invited` : "…"} />
        <Stat label="Capital calls due · 30 days" value={d ? d.capitalCalls.next30Days : "—"} tone={d?.capitalCalls.overdue ? "danger" : undefined} sub={d ? <><MultiMoney items={d.capitalCalls.amountsByCurrency} />{d.capitalCalls.overdue ? <span className="text-danger"> · {d.capitalCalls.overdue} overdue</span> : null}</> : "…"} />
        <Stat label="Approvals waiting" value={d ? d.approvalsWaiting : "—"} tone={d?.approvalsWaiting ? "accent" : undefined} sub={d ? (d.confirmationsWaiting ? `${d.confirmationsWaiting} investor confirmation(s)` : "agent actions for maker-checker") : "…"} />
      </div>

      <div className="mt-6 grid gap-5 lg:grid-cols-3">
        {/* Needs attention */}
        <div className="lg:col-span-2">
          <SectionTitle actions={d && <span className="text-[12px] text-muted">{plural(d.needsAttention.length, "item")}</span>}>Needs attention</SectionTitle>
          <Card className="overflow-hidden">
            {!d && <div className="h-64 animate-pulse bg-subtle" />}
            {d && d.needsAttention.length === 0 && (
              <div className="flex items-center gap-3 px-5 py-8 text-sm text-muted">
                <CheckCheck size={18} className="text-accent" /> Nothing needs your attention right now.
              </div>
            )}
            {d && d.needsAttention.length > 0 && (
              <ul className="max-h-[460px] divide-y divide-line overflow-y-auto">
                {d.needsAttention.map((n, k) => {
                  const Icon = KIND_ICON[n.kind] ?? AlertTriangle;
                  return (
                    <li key={k}>
                      <Link href={n.href} className="flex items-start gap-3 px-4 py-3 hover:bg-subtle">
                        <span className={cn("mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md", n.severity === "high" ? "bg-danger-soft text-danger" : n.severity === "medium" ? "bg-warn-soft text-warn" : "bg-subtle text-ink-soft")}>
                          <Icon size={14} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium text-ink">{n.title}</span>
                          <span className="block truncate text-[12px] text-muted">{n.detail}</span>
                        </span>
                        {n.severity === "high" && <Pill tone="red">Urgent</Pill>}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>

        {/* AI briefing slot + copilot */}
        <div className="space-y-5">
          <div>
            <SectionTitle>
              <Sparkles size={15} className="text-accent" /> AI briefing
            </SectionTitle>
            <AiSummaryCard kind="dashboard" title="Today's briefing" className="mb-3" /> {/* Area D */}
            <Card className="border-accent-line bg-accent-soft/40 p-4">
              <p className="text-[13px] font-medium text-ink">Ask Advisor Copilot</p>
              <p className="mt-0.5 text-[12px] text-muted">Who needs a call, what changed overnight, which agent results wait for review.</p>
              <div className="mt-3">
                <Composer value={prompt} onChange={setPrompt} onSubmit={() => ask(prompt)} placeholder="Ask Copilot anything about your clients…" />
              </div>
              <div className="mt-2 flex flex-col gap-1">
                {SUGGESTIONS.map((s) => (
                  <button key={s} onClick={() => ask(s)} className="truncate rounded px-1 py-0.5 text-left text-[12px] text-muted hover:bg-white hover:text-ink">
                    → {s}
                  </button>
                ))}
              </div>
            </Card>
          </div>
        </div>
      </div>

      {/* Queues */}
      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <AttentionCard href="/admin/onboarding" icon={ClipboardCheck} value={d?.onboarding.inProgress} label="Onboardings in progress" tone={d?.onboarding.stalled ? "warn" : undefined} hint={d ? `${d.onboarding.stalled} stalled > ${d.onboarding.stalledDays} days · ${d.onboarding.changesRequested} with change requests` : "…"} />
        <AttentionCard href="/admin/subscriptions" icon={FileSignature} value={d?.subscriptions.open} label="Open subscriptions" hint={d ? `${d.subscriptions.byStatus.awaiting_signature ?? 0} awaiting signature · ${d.subscriptions.byStatus.submitted_to_gp ?? 0} with the GP${d.subscriptions.byStatus.signed ? ` · ${d.subscriptions.byStatus.signed} signed, not yet sent` : ""}` : "…"} />
        <AttentionCard href="/admin/messages" icon={MessagesSquare} value={d?.messages.waitingOnAdvisor} label="Messages waiting" tone={d?.messages.waitingOnAdvisor ? "warn" : undefined} hint="Threads where the investor is waiting for an advisor." />
        <AttentionCard href="/admin/invites" icon={MailPlus} value={d?.invites.sent} label="Invites pending" hint={d ? `${d.invites.drafts} draft(s) · ${d.invites.acceptedLast30Days} accepted in the last 30 days` : "…"} />
      </div>

      <div className="mt-6 grid gap-5 lg:grid-cols-3">
        <Card className="p-5">
          <SectionTitle actions={<SeeAll href="/admin/onboarding">Pipeline</SeeAll>}>Onboarding funnel</SectionTitle>
          <FunnelBar
            steps={[
              { label: "Draft", value: f("draft"), tone: "bg-gray-400" },
              { label: "Onboarding", value: f("onboarding"), tone: "bg-blue-500" },
              { label: "Changes requested", value: f("changes_requested"), tone: "bg-orange-400" },
              { label: "With the GP", value: f("submitted"), tone: "bg-yellow-500" },
              { label: "Approved", value: f("approved"), tone: "bg-accent" },
              { label: "Rejected / inactive", value: f("rejected") + f("inactive"), tone: "bg-red-400" },
            ]}
          />
          <div className="mt-5 border-t border-line pt-4">
            <p className="mb-2 text-[12px] font-medium text-muted">Investors by status</p>
            <BarList
              items={["active", "onboarding", "invited", "inactive"].map((st) => ({ label: <StatusPill status={st} />, value: d?.investors.byStatus[st] ?? 0, tone: st === "active" ? "accent" : st === "inactive" ? "muted" : "warn" }))}
            />
          </div>
        </Card>
        <Card className="p-5">
          <SectionTitle actions={<SeeAll href="/admin/capital-activity">Capital activity</SeeAll>}>
            <ArrowLeftRight size={15} className="text-accent" /> Upcoming capital calls
          </SectionTitle>
          {d && d.capitalCalls.upcoming.length === 0 && <p className="text-[13px] text-muted">No capital calls due in the next 30 days.</p>}
          <ul className="divide-y divide-line">
            {(d?.capitalCalls.upcoming ?? []).map((c) => (
              <li key={c.id} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <Link href={`/admin/investors/${c.investorId}?tab=portfolio`} className="block truncate text-[13px] font-medium text-ink hover:underline">
                    {c.investor}
                  </Link>
                  <span className="text-[12px] text-muted">
                    {c.opportunity} · due {fdate(c.dueDate)}
                  </span>
                </div>
                <div className="text-right">
                  <p className="text-[13px] tabular-nums text-ink">{money(c.amount, c.currency)}</p>
                  {c.status === "overdue" && <StatusPill status="overdue" />}
                </div>
              </li>
            ))}
          </ul>
          {d && <p className="mt-3 text-[12px] text-muted">{plural(d.capitalCalls.investorsAffected, "investor")} with calls due or overdue.</p>}
        </Card>
        <Card className="p-5">
          <SectionTitle actions={<SeeAll href="/admin/holdings">Holdings</SeeAll>}>Allocation (NAV, indicative EUR)</SectionTitle>
          <BarList items={(d?.allocationByAssetClass ?? []).map((a) => ({ label: a.assetClass, value: a.navEur }))} currency="EUR" />
          <div className="mt-5 border-t border-line pt-4">
            <p className="mb-2 text-[12px] font-medium text-muted">Largest relationships</p>
            <ul className="space-y-1.5">
              {(d?.topInvestors ?? []).map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2 text-[13px]">
                  <Link href={`/admin/investors/${t.id}`} className="inline-flex min-w-0 items-center gap-1.5 truncate text-ink hover:underline">
                    <UserRound size={12} className="shrink-0 text-faint" /> {t.name}
                  </Link>
                  <span className="tabular-nums text-muted">{money(t.nav, "EUR", { compact: true })}</span>
                </li>
              ))}
            </ul>
          </div>
        </Card>
      </div>

      <section className="mt-8">
        <SectionTitle actions={<SeeAll href="/admin/runs">All runs</SeeAll>}>
          {running ? (
            <span className="inline-flex items-center gap-2">
              <LiveDot /> Agents at work
            </span>
          ) : (
            "Recent agent runs"
          )}
        </SectionTitle>
        {runs && runs.length > 0 ? (
          <RunList runs={runs} />
        ) : runs ? (
          <div className="flex items-center gap-3 rounded-lg border border-dashed border-line-strong px-5 py-6 text-sm text-muted">
            <Inbox size={18} /> No agent runs yet. Start one from an investor page, the Invites or Communications page, or ask Copilot.
          </div>
        ) : (
          <div className="h-24 animate-pulse rounded-lg bg-subtle" />
        )}
      </section>
    </Page>
  );
}
