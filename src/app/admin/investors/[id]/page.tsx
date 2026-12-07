"use client";

import { ArrowRight, BellRing, Bot, Briefcase, ExternalLink, FileText, LogIn, Mail, MessageSquarePlus, Pencil, Pin, Sparkles, UserPlus, Users, WalletCards } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, use, useMemo, useState } from "react";
import { InvestorFormModal, type InvestorProfileFields } from "@/components/admin/InvestorForm";
import { InviteMemberModal, MessageModal, ReminderModal } from "@/components/admin/InvestorActions";
import { DraftReminderButton } from "@/components/ai";
import { AgentButton, AiBadge, AskCopilotLink, Avatar, COUNTRY_NAME, MultiMoney, RISK_LABEL, flag, plural } from "@/components/admin/shared";
import { fileUrl } from "@/components/documents/upload";
import { useCopilotContext, usePortalContext } from "@/components/portal";
import { ActorChip, DataTable, KV, Pill, Progress, Stat, StatusPill, Tabs, fdate, money, mult, pct, useTab } from "@/components/ops";
import { Button, Card, EmptyState, LinkButton, Markdown, Page, SectionTitle, Spinner, cn, relativeTime, useTool } from "@/components/ui";
import type { ActivityEntry, AuditEvent, Investor, InvestorNote } from "@/lib/portal/types";
import { DOCUMENT_CATEGORY_LABELS, TRANSACTION_TYPE_LABELS, type DocumentCategory, type TransactionType } from "@/lib/portal/types";

interface AccountRow {
  id: string;
  number: string;
  name: string;
  accountType: string;
  entityType?: string;
  workflowKey: string;
  currency: string;
  status: string;
  completedSteps: number;
  totalSteps: number;
  updatedAt?: string;
  submittedAt?: string;
  daysSinceUpdate: number | null;
  openChangeRequests: number;
  prefillStatus?: string;
  kycExpiresAt?: string;
}
type InvestorDetail = Omit<Investor, "activity"> & {
  advisorName: string;
  notesCount?: number;
  accounts: AccountRow[];
  portfolio: { currency: string; commitment: number; called: number; distributed: number; nav: number; unfunded: number }[];
  openSubscriptions: { id: string; opportunity: string; amount: number; currency: string; status: string }[];
  upcomingCapitalCalls: { id: string; opportunity: string; amount: number; currency: string; dueDate?: string; status: string }[];
  recentActivity: ActivityEntry[];
};
interface HoldingRow {
  id: string;
  opportunityId: string;
  opportunity: string;
  account: string;
  accountId: string;
  commitment: number;
  called: number;
  distributed: number;
  nav: number;
  unfunded: number;
  currency: string;
  status: string;
  inceptionDate: string;
  metrics: { tvpi: number | null; dpi: number | null; irr: number | null; totalReturn: number | null; calledPct: number | null };
}
interface TxnRow {
  id: string;
  holdingId: string;
  opportunity: string;
  type: TransactionType;
  date: string;
  dueDate?: string;
  amount: number;
  currency: string;
  status: string;
  description: string;
  noticeDocId?: string;
}
interface DocRow {
  id: string;
  title: string;
  category: DocumentCategory;
  accountId?: string;
  opportunity?: string;
  date?: string;
  uploadedAt: string;
  fileId: string;
  hasSummary: boolean;
  visibleToInvestor: boolean;
  kycType?: string;
}
interface ThreadRow {
  id: string;
  subject: string;
  status: string;
  unread: boolean;
  messages: number;
  hasDraft: boolean;
  lastMessage?: { from: string; fromRole: string; at: string; preview: string };
  triage?: { intent: string; priority: string };
  updatedAt: string;
}
interface ProposalRow {
  id: string;
  title: string;
  status: string;
  items: { opportunity: string; amount: number; currency: string }[];
  totals: { currency: string; amount: number }[];
  createdAt: string;
  sentAt?: string;
  aiGenerated: boolean;
  createdBy: AuditEvent["actor"];
}
interface SubRow {
  id: string;
  opportunity: string;
  account: string;
  amount: number;
  currency: string;
  status: string;
  createdAt: string;
  createdBy: AuditEvent["actor"];
}
interface InviteRow {
  id: string;
  name: string;
  email: string;
  investorId: string;
  status: string;
  sentAt?: string;
  acceptedAt?: string;
  expiresAt: string;
}

type TabKey = "overview" | "accounts" | "portfolio" | "onboarding" | "documents" | "messages" | "proposals" | "activity";

const toEur = (n: number, c: string) => n * ({ USD: 0.92, GBP: 1.17, CHF: 1.05, SEK: 0.088, DKK: 0.134, NOK: 0.086 }[c] ?? 1);

function InvestorPage({ id }: { id: string }) {
  const router = useRouter();
  const { viewAs } = usePortalContext();
  const [tab, setTab] = useTab<TabKey>("overview");
  const { data: inv, error, refresh } = useTool<InvestorDetail>("get_investor", { investorId: id }, { interval: 15000 });
  const { data: holdings } = useTool<HoldingRow[]>("list_holdings", { investorId: id }, { interval: 0 });
  const { data: threads, refresh: refreshThreads } = useTool<ThreadRow[]>("list_inbox_threads", { investorId: id }, { interval: 15000 });
  const { data: proposals } = useTool<ProposalRow[]>("list_proposals", { investorId: id }, { interval: 0 });
  const { data: docs } = useTool<DocRow[]>("list_documents", { investorId: id, excludeDataRoom: true, limit: 300 }, { interval: 0 });
  const [modal, setModal] = useState<"edit" | "message" | "member" | "reminder" | null>(null);
  const [entering, setEntering] = useState(false);
  useCopilotContext(inv ? { investorId: id, label: `Investor: ${inv.name} (${inv.clientNumber})` } : null);

  if (error && !inv) return <Page><EmptyState icon={Users} title="Investor not found">{error}</EmptyState></Page>;
  if (!inv) return <Spinner />;

  const navEur = inv.portfolio.reduce((a, p) => a + toEur(p.nav, p.currency), 0);
  const openOnboarding = inv.accounts.filter((a) => ["draft", "onboarding", "changes_requested", "submitted"].includes(a.status));
  const unreadThreads = (threads ?? []).filter((t) => t.unread).length;
  const initial: InvestorProfileFields = { id: inv.id, name: inv.name, type: inv.type, email: inv.email, phone: inv.phone, country: inv.country, language: inv.language, advisor: inv.advisor, status: inv.status, segment: inv.segment, riskProfile: inv.riskProfile, investmentObjectives: inv.investmentObjectives, liquidityNeeds: inv.liquidityNeeds, investableAssets: inv.investableAssets, notes: inv.notes, tags: inv.tags };

  return (
    <Page wide>
      <Link href="/admin/investors" className="text-[13px] text-muted hover:text-ink">
        ← Investors
      </Link>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-4">
          <Avatar name={inv.name} org={inv.type === "organization"} size="lg" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-gray-800">{inv.name}</h1>
              <StatusPill status={inv.status} />
              {inv.tags.map((t) => (
                <Pill key={t}>{t}</Pill>
              ))}
            </div>
            <p className="mt-1 text-sm text-gray-600">
              {inv.clientNumber} · {inv.type === "organization" ? "Organization" : "Person"} · {flag(inv.country)} {COUNTRY_NAME[inv.country] ?? inv.country} · {inv.segment} · advisor {inv.advisorName}
              {inv.lastLoginAt ? ` · last sign-in ${relativeTime(inv.lastLoginAt)}` : " · never signed in"}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => setModal("message")}>
            <MessageSquarePlus size={15} /> Message
          </Button>
          <Button onClick={() => setModal("reminder")}>
            <BellRing size={15} /> Reminder
          </Button>
          <Button onClick={() => setModal("member")}>
            <UserPlus size={15} /> Invite member
          </Button>
          <Button onClick={() => setModal("edit")}>
            <Pencil size={15} /> Edit profile
          </Button>
          <Button
            variant="primary"
            busy={entering}
            onClick={async () => {
              setEntering(true);
              const r = await viewAs(inv.id);
              if (r.error) {
                setEntering(false);
                alert(r.error);
              }
            }}
            title="Open the investor portal as this investor. Everything you do there is recorded as done by you on their behalf."
          >
            <LogIn size={15} /> Enter investor portal
          </Button>
        </div>
      </div>

      <Tabs
        className="mt-6"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "overview", label: "Overview" },
          { key: "accounts", label: "Accounts", count: inv.accounts.length },
          { key: "portfolio", label: "Portfolio", count: holdings?.filter((h) => h.status === "active").length },
          { key: "onboarding", label: "Onboarding", count: openOnboarding.length },
          { key: "documents", label: "Documents", count: docs?.length },
          { key: "messages", label: "Messages", count: unreadThreads || threads?.length },
          { key: "proposals", label: "Proposals", count: proposals?.length },
          { key: "activity", label: "Activity" },
        ]}
      />

      <div className="mt-6">
        {tab === "overview" && <Overview inv={inv} navEur={navEur} holdings={holdings} threads={threads} onTab={setTab} refresh={refresh} />}
        {tab === "accounts" && <AccountsTab inv={inv} />}
        {tab === "portfolio" && <PortfolioTab investorId={id} holdings={holdings} inv={inv} docs={docs} />}
        {tab === "onboarding" && <OnboardingTab inv={inv} onRemind={() => setModal("reminder")} />}
        {tab === "documents" && <DocumentsTab docs={docs} inv={inv} />}
        {tab === "messages" && <MessagesTab threads={threads} onNew={() => setModal("message")} />}
        {tab === "proposals" && <ProposalsTab proposals={proposals} inv={inv} />}
        {tab === "activity" && <ActivityTab investorId={id} />}
      </div>

      <InvestorFormModal
        open={modal === "edit"}
        onClose={() => setModal(null)}
        initial={initial}
        onSaved={() => {
          setModal(null);
          refresh();
        }}
      />
      <MessageModal open={modal === "message"} onClose={() => setModal(null)} investorId={inv.id} investorName={inv.name} onSent={(t) => (refreshThreads(), router.push(`/admin/messages?thread=${t}`))} />
      <InviteMemberModal open={modal === "member"} onClose={() => (setModal(null), refresh())} investorId={inv.id} investorName={inv.name} isOrganization={inv.type === "organization"} />
      <ReminderModal open={modal === "reminder"} onClose={() => setModal(null)} investorId={inv.id} investorName={inv.name} defaultKind={openOnboarding.length ? "onboarding_reminder" : inv.upcomingCapitalCalls.length ? "capital_call_reminder" : "other"} accountId={openOnboarding[0]?.id} />
    </Page>
  );
}

// ---------- Overview ----------

function Overview({ inv, navEur, holdings, threads, onTab, refresh }: { inv: InvestorDetail; navEur: number; holdings?: HoldingRow[]; threads?: ThreadRow[]; onTab: (t: TabKey) => void; refresh: () => void }) {
  const { data: notes } = useTool<InvestorNote[]>("list_investor_notes", { investorId: inv.id }, { interval: 0 });
  const { data: invites } = useTool<InviteRow[]>("list_invites", {}, { interval: 0 });
  const myInvites = (invites ?? []).filter((x) => x.investorId === inv.id);
  const alloc = inv.investableAssets > 0 ? navEur / inv.investableAssets : null;
  const totals = inv.portfolio;
  const pinned = (notes ?? []).filter((n) => n.pinned);
  const waiting = (threads ?? []).filter((t) => t.unread || t.status === "waiting_on_advisor");
  const summaryTask = `Write the AI summary card for investor ${inv.name} (${inv.id}) for their advisor: what changed recently (last 30 days of activity, messages, documents, transactions), what needs attention (onboarding gaps, capital calls due, unsigned subscriptions, unanswered messages, KYC expiry) and one or two suggested next steps. 4–7 short bullet points, facts only from tools. Save it with save_investor_ai_summary.`;
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <div className="space-y-5 lg:col-span-2">
        {/* AI summary card */}
        <Card className="border-accent-line bg-accent-soft/30 p-5">
          <SectionTitle
            actions={
              <span className="flex items-center gap-3">
                {inv.aiSummary && <span className="text-[12px] text-muted">updated {relativeTime(inv.aiSummary.at)}</span>}
                <AgentButton agentId="investor-snapshot" investorId={inv.id} label={inv.aiSummary ? "Refresh" : "Generate summary"} size="xs" task={summaryTask} onStarted={() => setTimeout(refresh, 15000)} />
              </span>
            }
          >
            <Sparkles size={15} className="text-accent" /> What changed · what needs attention
          </SectionTitle>
          {inv.aiSummary ? (
            <Markdown className="text-[13px]">{inv.aiSummary.text}</Markdown>
          ) : (
            <p className="text-[13px] text-muted">No AI summary yet. Generate one — the Investor Snapshot agent reads the profile, portfolio, messages and onboarding and writes a short briefing here.</p>
          )}
          <div className="mt-3 flex flex-wrap gap-4 border-t border-accent-line/60 pt-3">
            <AgentButton agentId="client-review" investorId={inv.id} label="Prepare review" size="xs" variant="primary" task={`Prepare a portfolio review / meeting prep brief for ${inv.name} (${inv.id}): allocation, performance, cash flows, upcoming capital calls, liquidity, onboarding gaps and suggested talking points. Save it as a review on the investor.`} />
            <AgentButton agentId="opportunity-matcher" investorId={inv.id} label="Suggest opportunities" size="xs" task={`Match the open opportunities to ${inv.name} (${inv.id}) — risk profile ${inv.riskProfile}, liquidity needs ${inv.liquidityNeeds}, investable assets EUR ${inv.investableAssets.toLocaleString("en-US")}, existing exposure — and create a proposal draft with rationale for the best fit (do not send it).`} />
            {inv.accounts.some((a) => ["draft", "onboarding", "changes_requested"].includes(a.status)) && (
              <DraftReminderButton investorId={inv.id} investorName={inv.name} accountId={inv.accounts.find((a) => ["draft", "onboarding", "changes_requested"].includes(a.status))?.id} accountNumber={inv.accounts.find((a) => ["draft", "onboarding", "changes_requested"].includes(a.status))?.number} size="xs" variant="ghost" onDone={refresh} />
            )}
            <AskCopilotLink prompt={`Tell me about ${inv.name} (${inv.id}): portfolio, recent activity and anything I should raise at our next call.`}>Ask Copilot</AskCopilotLink>
          </div>
        </Card>

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Stat label="NAV" value={<MultiMoney items={totals.map((t) => ({ currency: t.currency, amount: t.nav }))} />} sub={alloc !== null ? `${pct(alloc, 0)} of investable assets` : undefined} />
          <Stat label="Commitments" value={<MultiMoney items={totals.map((t) => ({ currency: t.currency, amount: t.commitment }))} />} sub={plural(holdings?.filter((h) => h.status === "active").length ?? 0, "holding")} />
          <Stat label="Unfunded" value={<MultiMoney items={totals.map((t) => ({ currency: t.currency, amount: t.unfunded }))} />} sub="Remaining capital to be called" />
          <Stat label="Distributions received" value={<MultiMoney items={totals.map((t) => ({ currency: t.currency, amount: t.distributed }))} />} sub="Since inception" />
        </div>

        <div className="grid gap-5 md:grid-cols-2">
          <Card className="p-5">
            <SectionTitle actions={<button onClick={() => onTab("portfolio")} className="text-[13px] text-muted hover:text-ink">Portfolio →</button>}>Upcoming capital calls</SectionTitle>
            {inv.upcomingCapitalCalls.length === 0 ? (
              <p className="text-[13px] text-muted">Nothing due in the next 30 days.</p>
            ) : (
              <ul className="divide-y divide-line">
                {inv.upcomingCapitalCalls.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-2 py-2 text-[13px]">
                    <span>
                      <span className="font-medium text-ink">{c.opportunity}</span>
                      <span className="block text-[12px] text-muted">due {fdate(c.dueDate)}</span>
                    </span>
                    <span className="text-right">
                      <span className="block tabular-nums text-ink">{money(c.amount, c.currency)}</span>
                      <StatusPill status={c.status} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card className="p-5">
            <SectionTitle actions={<LinkButton href={`/admin/subscriptions?investorId=${inv.id}`} variant="ghost" size="xs">All →</LinkButton>}>Open subscriptions</SectionTitle>
            {inv.openSubscriptions.length === 0 ? (
              <p className="text-[13px] text-muted">No open subscriptions.</p>
            ) : (
              <ul className="divide-y divide-line">
                {inv.openSubscriptions.map((s) => (
                  <li key={s.id}>
                    <Link href={`/admin/subscriptions/${s.id}`} className="flex items-center justify-between gap-2 py-2 text-[13px] hover:bg-subtle">
                      <span className="font-medium text-ink">{s.opportunity}</span>
                      <span className="flex items-center gap-2">
                        <span className="tabular-nums">{money(s.amount, s.currency)}</span>
                        <StatusPill status={s.status} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        {waiting.length > 0 && (
          <Card className="border-warn/30 p-5">
            <SectionTitle>Messages waiting for an advisor</SectionTitle>
            <ul className="divide-y divide-line">
              {waiting.map((t) => (
                <li key={t.id}>
                  <Link href={`/admin/messages?thread=${t.id}`} className="flex items-start justify-between gap-3 py-2 hover:bg-subtle">
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-medium text-ink">{t.subject}</span>
                      <span className="block truncate text-[12px] text-muted">{t.lastMessage?.preview}</span>
                    </span>
                    <span className="shrink-0 text-[12px] text-muted">{t.lastMessage && relativeTime(t.lastMessage.at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}

        <Card className="p-5">
          <SectionTitle actions={<button onClick={() => onTab("activity")} className="text-[13px] text-muted hover:text-ink">Full activity →</button>}>Recent activity</SectionTitle>
          <ActivityList items={inv.recentActivity.slice(0, 8)} />
        </Card>
      </div>

      <div className="space-y-5">
        <Card className="p-5">
          <SectionTitle>Profile</SectionTitle>
          <KV
            items={[
              ["Client number", inv.clientNumber],
              ["Email", <a key="e" href={`mailto:${inv.email}`} className="text-accent hover:underline">{inv.email}</a>],
              ["Phone", inv.phone ?? "—"],
              ["Country", `${flag(inv.country)} ${COUNTRY_NAME[inv.country] ?? inv.country}`],
              ["Language", inv.language.toUpperCase()],
              ["Segment", inv.segment],
              ["Advisor", inv.advisorName],
              ["Client since", fdate(inv.createdAt)],
            ]}
          />
        </Card>
        <Card className="p-5">
          <SectionTitle>Suitability</SectionTitle>
          <KV
            items={[
              ["Risk profile", <Pill key="r" tone={inv.riskProfile === "aggressive" ? "red" : inv.riskProfile === "growth" ? "amber" : inv.riskProfile === "balanced" ? "blue" : "green"}>{RISK_LABEL[inv.riskProfile]}</Pill>],
              ["Liquidity needs", inv.liquidityNeeds[0].toUpperCase() + inv.liquidityNeeds.slice(1)],
              ["Investable assets", inv.investableAssets ? money(inv.investableAssets, "EUR") : "—"],
              ["Private markets", alloc !== null ? `${pct(alloc, 1)} (${money(navEur, "EUR", { compact: true })} NAV, indicative)` : "—"],
            ]}
          />
          <p className="mt-3 text-[13px] leading-relaxed text-ink-soft">{inv.investmentObjectives}</p>
          {alloc !== null && <Progress value={Math.min(1, alloc / 0.3)} className="mt-3" tone={alloc > 0.3 ? "warn" : "accent"} />}
          {inv.notes && (
            <div className="mt-3 rounded-md bg-subtle px-3 py-2 text-[12px] text-ink-soft">
              <span className="font-medium">Internal note: </span>
              {inv.notes}
            </div>
          )}
        </Card>
        <Card className="p-5">
          <SectionTitle actions={<span className="text-[12px] text-muted">{plural(inv.members.length, "person", "people")}</span>}>Members & logins</SectionTitle>
          {inv.members.length === 0 && <p className="text-[13px] text-muted">No people linked yet.</p>}
          <ul className="space-y-2.5">
            {inv.members.map((m) => (
              <li key={m.id} className="flex items-center gap-3">
                <Avatar name={m.name} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium text-ink">{m.name}</span>
                  <span className="block truncate text-[12px] text-muted">
                    {m.email}
                    {m.username ? ` · login ${m.username}` : ""}
                  </span>
                </span>
                <span className="flex flex-col items-end gap-1">
                  <Pill>{m.role}</Pill>
                  {m.status === "pending" && <span className="text-[11px] text-warn">pending</span>}
                </span>
              </li>
            ))}
          </ul>
          {myInvites.length > 0 && (
            <div className="mt-4 border-t border-line pt-3">
              <p className="mb-1.5 text-[12px] font-medium text-muted">Invitations</p>
              <ul className="space-y-1">
                {myInvites.map((iv) => (
                  <li key={iv.id} className="flex items-center justify-between gap-2 text-[12px]">
                    <span className="truncate text-ink-soft">{iv.email}</span>
                    <span className="flex items-center gap-2">
                      <span className="text-faint">{iv.acceptedAt ? fdate(iv.acceptedAt) : iv.sentAt ? fdate(iv.sentAt) : ""}</span>
                      <StatusPill status={iv.status} />
                    </span>
                  </li>
                ))}
              </ul>
              <Link href="/admin/invites" className="mt-2 inline-block text-[12px] text-accent hover:underline">
                Manage invites →
              </Link>
            </div>
          )}
        </Card>
        <Card className="p-5">
          <SectionTitle actions={notes && <span className="text-[12px] text-muted">{plural(notes.length, "note")}</span>}>Notes & reviews</SectionTitle>
          {!notes && <p className="text-[13px] text-muted">Notes appear here once saved by advisors or the Client Review agent.</p>}
          {notes && notes.length === 0 && <p className="text-[13px] text-muted">No notes yet.</p>}
          <ul className="space-y-3">
            {[...pinned, ...(notes ?? []).filter((n) => !n.pinned).sort((a, b) => b.createdAt.localeCompare(a.createdAt))].slice(0, 4).map((n) => (
              <li key={n.id} className="rounded-md border border-line px-3 py-2">
                <div className="flex items-center gap-2">
                  {n.pinned && <Pin size={12} className="text-accent" />}
                  <span className="truncate text-[13px] font-medium text-ink">{n.title}</span>
                  <Pill className="ml-auto">{n.kind.replace(/_/g, " ")}</Pill>
                </div>
                <p className="mt-1 line-clamp-3 text-[12px] text-muted">{n.content.replace(/[#*_]/g, "")}</p>
                <p className="mt-1 text-[11px] text-faint">
                  {n.createdBy.name} · {fdate(n.createdAt)}
                </p>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}

function ActivityList({ items }: { items: ActivityEntry[] }) {
  if (!items.length) return <p className="text-[13px] text-muted">No activity yet.</p>;
  return (
    <ul className="space-y-3">
      {items.map((e) => (
        <li key={e.id} className="flex items-start gap-3 text-[13px]">
          <span className={cn("mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full", e.actor.type === "agent" ? "bg-accent" : e.onBehalfOfInvestor ? "bg-yellow-500" : "bg-gray-400")} />
          <span className="min-w-0 flex-1">
            <span className="text-ink">{e.text}</span>
            <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-muted">
              <ActorChip actor={e.actor} />
              {e.onBehalfOfInvestor && <span className="text-warn">on the investor&apos;s behalf</span>}
              <span>{relativeTime(e.at)}</span>
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

// ---------- Accounts ----------

function AccountsTab({ inv }: { inv: InvestorDetail }) {
  return (
    <>
      <div className="mb-3 flex items-center justify-between">
        <p className="text-[13px] text-muted">Investments are always made in an account. Open an account for onboarding review, KYC summary, bank accounts and access &amp; sharing.</p>
      </div>
      <DataTable
        rows={inv.accounts}
        rowKey={(r) => r.id}
        href={(r) => `/admin/accounts/${r.id}`}
        empty={<EmptyState icon={WalletCards} title="No investment accounts yet">The investor can add one in their portal (or enter their portal and add it for them).</EmptyState>}
        columns={[
          { key: "n", header: "Account", cell: (r) => <span><span className="block font-medium text-ink">{r.name}</span><span className="text-[12px] text-muted">{r.number}</span></span> },
          { key: "t", header: "Type", cell: (r) => <span className="capitalize text-ink-soft">{r.accountType}{r.entityType ? ` · ${r.entityType.replace(/_/g, " ")}` : ""}</span> },
          { key: "w", header: "Workflow", cell: (r) => <span className="font-mono text-[12px] text-muted">{r.workflowKey}</span> },
          { key: "c", header: "Currency", cell: (r) => r.currency },
          { key: "s", header: "Status", cell: (r) => <StatusPill status={r.status} /> },
          { key: "p", header: "Onboarding", cell: (r) => (r.status === "approved" ? <span className="text-[12px] text-muted">Complete</span> : <span className="flex w-36 items-center gap-2"><Progress value={r.totalSteps ? r.completedSteps / r.totalSteps : 0} className="flex-1" /><span className="text-[12px] tabular-nums text-muted">{r.completedSteps}/{r.totalSteps}</span></span>) },
          { key: "k", header: "KYC valid until", cell: (r) => (r.kycExpiresAt ? fdate(r.kycExpiresAt) : <span className="text-faint">—</span>) },
        ]}
      />
    </>
  );
}

// ---------- Portfolio ----------

function PortfolioTab({ investorId, holdings, inv, docs }: { investorId: string; holdings?: HoldingRow[]; inv: InvestorDetail; docs?: DocRow[] }) {
  const fileOf = (docId: string) => docs?.find((d) => d.id === docId)?.fileId;
  const { data: txns } = useTool<TxnRow[]>("list_transactions", { investorId, limit: 300 }, { interval: 0 });
  const { data: subs } = useTool<SubRow[]>("list_subscriptions", { investorId }, { interval: 0 });
  const active = (holdings ?? []).filter((h) => h.status === "active");
  const upcoming = (txns ?? []).filter((t) => ["due", "overdue", "scheduled"].includes(t.status)).sort((a, b) => (a.dueDate ?? a.date).localeCompare(b.dueDate ?? b.date));
  const recent = (txns ?? []).filter((t) => !["due", "overdue", "scheduled"].includes(t.status)).slice(0, 25);
  return (
    <div className="space-y-6">
      <div>
        <SectionTitle actions={<AskCopilotLink prompt={`Analyse the portfolio of ${inv.name} (${investorId}): allocation, performance by fund, cash flows over the last 12 months and upcoming calls versus distributions.`}>Analyse with Copilot</AskCopilotLink>}>Holdings</SectionTitle>
        <DataTable
          rows={holdings ? active : undefined}
          rowKey={(r) => r.id}
          empty={<EmptyState icon={Briefcase} title="No holdings yet">Holdings appear once the GP accepts a subscription.</EmptyState>}
          columns={[
            { key: "o", header: "Fund", cell: (r) => <span><Link href={`/admin/opportunities/${r.opportunityId}`} onClick={(e) => e.stopPropagation()} className="font-medium text-ink hover:underline">{r.opportunity}</Link><span className="block text-[12px] text-muted">{r.account} · since {fdate(r.inceptionDate)}</span></span> },
            { key: "c", header: "Commitment", align: "right", cell: (r) => money(r.commitment, r.currency) },
            { key: "cp", header: "Called", align: "right", cell: (r) => (r.metrics.calledPct !== null ? <span className="inline-flex items-center gap-2"><Progress value={r.metrics.calledPct} className="w-12" />{pct(r.metrics.calledPct, 0)}</span> : <span className="text-faint">evergreen</span>) },
            { key: "n", header: "NAV", align: "right", cell: (r) => money(r.nav, r.currency) },
            { key: "d", header: "Distributed", align: "right", cell: (r) => money(r.distributed, r.currency) },
            { key: "u", header: "Unfunded", align: "right", cell: (r) => (r.unfunded ? money(r.unfunded, r.currency) : <span className="text-faint">—</span>) },
            { key: "t", header: "TVPI", align: "right", cell: (r) => mult(r.metrics.tvpi) },
            { key: "i", header: "IRR / return", align: "right", cell: (r) => pct(r.metrics.irr ?? r.metrics.totalReturn) },
          ]}
          footer={
            active.length > 1 ? (
              <tr>
                <td className="px-4 py-2.5 text-[12px]">Total</td>
                <td className="px-4 py-2.5 text-right"><MultiMoney items={inv.portfolio.map((p) => ({ currency: p.currency, amount: p.commitment }))} compact={false} /></td>
                <td />
                <td className="px-4 py-2.5 text-right"><MultiMoney items={inv.portfolio.map((p) => ({ currency: p.currency, amount: p.nav }))} compact={false} /></td>
                <td className="px-4 py-2.5 text-right"><MultiMoney items={inv.portfolio.map((p) => ({ currency: p.currency, amount: p.distributed }))} compact={false} /></td>
                <td className="px-4 py-2.5 text-right"><MultiMoney items={inv.portfolio.map((p) => ({ currency: p.currency, amount: p.unfunded }))} compact={false} /></td>
                <td colSpan={2} />
              </tr>
            ) : undefined
          }
        />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <SectionTitle>Upcoming & open capital calls</SectionTitle>
          <DataTable
            dense
            rows={txns ? upcoming : undefined}
            rowKey={(r) => r.id}
            empty="No open capital calls."
            columns={[
              { key: "o", header: "Fund", cell: (r) => <span className="font-medium text-ink">{r.opportunity}</span> },
              { key: "d", header: "Due", cell: (r) => fdate(r.dueDate ?? r.date) },
              { key: "a", header: "Amount", align: "right", cell: (r) => money(r.amount, r.currency) },
              { key: "s", header: "Status", cell: (r) => <StatusPill status={r.status} /> },
              { key: "n", header: "", cell: (r) => (r.noticeDocId ? <NoticeLink fileId={fileOf(r.noticeDocId)} /> : null) },
            ]}
          />
        </div>
        <div>
          <SectionTitle>Subscriptions</SectionTitle>
          <DataTable
            dense
            rows={subs}
            rowKey={(r) => r.id}
            href={(r) => `/admin/subscriptions/${r.id}`}
            empty="No subscriptions."
            columns={[
              { key: "o", header: "Fund", cell: (r) => <span className="font-medium text-ink">{r.opportunity}</span> },
              { key: "a", header: "Amount", align: "right", cell: (r) => money(r.amount, r.currency) },
              { key: "s", header: "Status", cell: (r) => <StatusPill status={r.status} /> },
              { key: "b", header: "Prepared by", cell: (r) => <ActorChip actor={r.createdBy} /> },
            ]}
          />
        </div>
      </div>
      <div>
        <SectionTitle>Recent transactions</SectionTitle>
        <DataTable
          dense
          rows={txns ? recent : undefined}
          rowKey={(r) => r.id}
          empty="No transactions yet."
          columns={[
            { key: "d", header: "Date", cell: (r) => fdate(r.date) },
            { key: "t", header: "Type", cell: (r) => TRANSACTION_TYPE_LABELS[r.type] },
            { key: "o", header: "Fund", cell: (r) => r.opportunity },
            { key: "x", header: "Description", cell: (r) => <span className="text-[12px] text-muted">{r.description}</span> },
            { key: "a", header: "Amount", align: "right", cell: (r) => <span className={r.type === "distribution" || r.type === "redemption" ? "text-accent" : ""}>{money(r.type === "distribution" || r.type === "redemption" ? r.amount : -r.amount, r.currency, { sign: true })}</span> },
            { key: "s", header: "Status", cell: (r) => <StatusPill status={r.status} /> },
          ]}
        />
      </div>
    </div>
  );
}

function NoticeLink({ fileId }: { fileId?: string }) {
  if (!fileId) return null;
  return (
    <a href={fileUrl(fileId)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 text-[12px] text-accent hover:underline">
      Notice <ExternalLink size={11} />
    </a>
  );
}

// ---------- Onboarding ----------

function OnboardingTab({ inv, onRemind }: { inv: InvestorDetail; onRemind: () => void }) {
  const open = inv.accounts.filter((a) => a.status !== "approved" && a.status !== "inactive");
  if (!open.length)
    return (
      <EmptyState icon={WalletCards} title="No onboarding in progress">
        All of {inv.name}&apos;s accounts are approved. A new account started in the investor portal will show up here.
      </EmptyState>
    );
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {open.map((a) => (
        <Card key={a.id} className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-medium text-ink">{a.name}</p>
              <p className="text-[12px] text-muted">
                {a.number} · {a.accountType}
                {a.entityType ? ` (${a.entityType.replace(/_/g, " ")})` : ""} · workflow {a.workflowKey}
              </p>
            </div>
            <StatusPill status={a.status} />
          </div>
          <div className="mt-4 flex items-center gap-3">
            <Progress value={a.totalSteps ? a.completedSteps / a.totalSteps : 0} className="flex-1" tone={a.status === "changes_requested" ? "warn" : "accent"} />
            <span className="text-[12px] tabular-nums text-muted">
              {a.completedSteps}/{a.totalSteps} steps
            </span>
          </div>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted">
            {a.updatedAt && <span className={cn(a.daysSinceUpdate !== null && a.daysSinceUpdate >= 14 && "text-warn")}>Last update {relativeTime(a.updatedAt)}</span>}
            {a.submittedAt && <span>Submitted {fdate(a.submittedAt)}</span>}
            {a.openChangeRequests > 0 && <span className="text-warn">{plural(a.openChangeRequests, "open change request")}</span>}
            {a.prefillStatus && (
              <span className="inline-flex items-center gap-1">
                <Bot size={11} /> Prefill {a.prefillStatus}
              </span>
            )}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <LinkButton href={`/admin/accounts/${a.id}`} size="sm" variant="primary">
              Review onboarding <ArrowRight size={13} />
            </LinkButton>
            {a.status !== "submitted" && (
              <Button size="sm" onClick={onRemind}>
                <Mail size={13} /> Send reminder
              </Button>
            )}
          </div>
        </Card>
      ))}
    </div>
  );
}

// ---------- Documents ----------

function DocumentsTab({ docs, inv }: { docs?: DocRow[]; inv: InvestorDetail }) {
  const [cat, setCat] = useState("");
  const cats = [...new Set((docs ?? []).map((d) => d.category))];
  const rows = (docs ?? []).filter((d) => !cat || d.category === cat);
  const accName = (id?: string) => inv.accounts.find((a) => a.id === id)?.number;
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-1.5">
        <button onClick={() => setCat("")} className={cn("rounded-full border px-3 py-1 text-[12px]", !cat ? "border-primary-600 bg-primary-100 text-primary-700" : "border-line text-muted hover:bg-subtle")}>
          All {docs ? `(${docs.length})` : ""}
        </button>
        {cats.map((c) => (
          <button key={c} onClick={() => setCat(c)} className={cn("rounded-full border px-3 py-1 text-[12px]", cat === c ? "border-primary-600 bg-primary-100 text-primary-700" : "border-line text-muted hover:bg-subtle")}>
            {DOCUMENT_CATEGORY_LABELS[c] ?? c} ({(docs ?? []).filter((d) => d.category === c).length})
          </button>
        ))}
      </div>
      <DataTable
        rows={docs ? rows : undefined}
        rowKey={(r) => r.id}
        onRowClick={(r) => window.open(fileUrl(r.fileId), "_blank")}
        empty={<EmptyState icon={FileText} title="No documents">Notices, reports, statements and KYC documents appear here.</EmptyState>}
        columns={[
          { key: "t", header: "Document", cell: (r) => <span className="inline-flex items-center gap-2"><FileText size={14} className="shrink-0 text-faint" /><span className="font-medium text-ink">{r.title}</span>{r.hasSummary && <AiBadge title="Has an AI summary" />}{!r.visibleToInvestor && <Pill tone="gray">internal</Pill>}</span> },
          { key: "c", header: "Category", cell: (r) => <span className="whitespace-nowrap text-ink-soft">{DOCUMENT_CATEGORY_LABELS[r.category] ?? r.category}{r.kycType ? ` · ${r.kycType.replace(/_/g, " ")}` : ""}</span> },
          { key: "a", header: "Account", cell: (r) => accName(r.accountId) ?? <span className="text-faint">—</span> },
          { key: "d", header: "Date", cell: (r) => fdate(r.date ?? r.uploadedAt) },
        ]}
      />
    </>
  );
}

// ---------- Messages ----------

function MessagesTab({ threads, onNew }: { threads?: ThreadRow[]; onNew: () => void }) {
  return (
    <>
      <div className="mb-3 flex justify-end">
        <Button variant="primary" size="sm" onClick={onNew}>
          <MessageSquarePlus size={14} /> New message
        </Button>
      </div>
      <DataTable
        rows={threads}
        rowKey={(r) => r.id}
        href={(r) => `/admin/messages?thread=${r.id}`}
        empty="No conversations yet."
        columns={[
          { key: "s", header: "Subject", cell: (r) => <span className="min-w-0"><span className={cn("block", r.unread ? "font-semibold text-ink" : "text-ink")}>{r.subject}</span><span className="block max-w-xl truncate text-[12px] text-muted">{r.lastMessage?.from}: {r.lastMessage?.preview}</span></span> },
          { key: "st", header: "Status", cell: (r) => <span className="flex items-center gap-1.5"><StatusPill status={r.status} />{r.hasDraft && <AiBadge title="AI draft reply waiting" />}</span> },
          { key: "n", header: "Messages", align: "right", cell: (r) => r.messages },
          { key: "u", header: "Updated", align: "right", cell: (r) => <span className="text-[12px] text-muted">{relativeTime(r.updatedAt)}</span> },
        ]}
      />
    </>
  );
}

// ---------- Proposals ----------

function ProposalsTab({ proposals, inv }: { proposals?: ProposalRow[]; inv: InvestorDetail }) {
  return (
    <>
      <div className="mb-3 flex justify-end gap-2">
        <AgentButton agentId="opportunity-matcher" investorId={inv.id} label="Suggest with AI" task={`Match the open opportunities to ${inv.name} (${inv.id}) and create a proposal draft with rationale for the best fit (do not send it).`} />
        <LinkButton href={`/admin/proposals/new?investorId=${inv.id}`} variant="primary" size="sm">
          New proposal
        </LinkButton>
      </div>
      <DataTable
        rows={proposals}
        rowKey={(r) => r.id}
        href={(r) => `/admin/proposals/${r.id}`}
        empty="No proposals yet."
        columns={[
          { key: "t", header: "Proposal", cell: (r) => <span className="inline-flex items-center gap-2"><span className="font-medium text-ink">{r.title}</span>{r.aiGenerated && <AiBadge />}</span> },
          { key: "i", header: "Opportunities", cell: (r) => <span className="text-[12px] text-muted">{r.items.map((it) => it.opportunity).join(", ")}</span> },
          { key: "a", header: "Amount", align: "right", cell: (r) => <MultiMoney items={r.totals} compact={false} /> },
          { key: "s", header: "Status", cell: (r) => <StatusPill status={r.status} /> },
          { key: "d", header: "Sent", align: "right", cell: (r) => (r.sentAt ? fdate(r.sentAt) : <span className="text-faint">draft</span>) },
        ]}
      />
    </>
  );
}

// ---------- Activity (audit) ----------

function ActivityTab({ investorId }: { investorId: string }) {
  const [onBehalf, setOnBehalf] = useState(false);
  const { data } = useTool<AuditEvent[]>("get_audit_trail", { investorId, limit: 300, onBehalfOnly: onBehalf || undefined }, { interval: 15000 });
  const rows = useMemo(() => data ?? undefined, [data]);
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-[13px] text-muted">Everything that happened on this investor — by the investor, advisors (marked when on their behalf), AI agents and the GP. Hash-chained audit log.</p>
        <label className="flex items-center gap-2 text-[13px] text-ink-soft">
          <input type="checkbox" checked={onBehalf} onChange={(e) => setOnBehalf(e.target.checked)} /> Only actions on the investor&apos;s behalf
        </label>
      </div>
      <DataTable
        dense
        rows={rows}
        rowKey={(r) => r.id}
        empty="No activity recorded."
        columns={[
          { key: "at", header: "When", cell: (r) => <span className="whitespace-nowrap text-[12px] text-muted">{new Date(r.at).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</span>, sortValue: (r) => r.at },
          { key: "who", header: "Who", cell: (r) => <ActorChip actor={r.actor} approvedBy={r.approvedBy} /> },
          { key: "what", header: "What", cell: (r) => <span className="text-ink">{r.summary}{r.onBehalfOfInvestor && <Pill tone="amber" className="ml-2">on behalf</Pill>}</span> },
          { key: "a", header: "Action", cell: (r) => <span className="font-mono text-[11px] text-faint">{r.action}</span> },
        ]}
      />
    </>
  );
}

export default function Page_({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense fallback={<Spinner />}>
      <InvestorPage id={id} />
    </Suspense>
  );
}
