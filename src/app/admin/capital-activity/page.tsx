"use client";

import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Banknote, Landmark } from "lucide-react";
import { Suspense, useState } from "react";
import { ReminderModal } from "@/components/admin/InvestorActions";
import { AgentButton, FilterBar, InvestorLink, MultiMoney, SearchBox, byCurrency, plural } from "@/components/admin/shared";
import { Alert, DataTable, Select, Stat, StatusPill, Tabs, fdate, money, useParam, useTab, type OpportunityLite } from "@/components/ops";
import { Button, EmptyState, LinkButton, Page, PageHeader, Spinner, callTool, cn, useTool } from "@/components/ui";

interface Txn {
  id: string;
  holdingId: string;
  accountId: string;
  investorId: string;
  investor: string;
  opportunityId: string;
  opportunity: string;
  type: "capital_call" | "distribution" | "subscription" | "redemption" | "fee" | "equalization";
  date: string;
  dueDate?: string;
  amount: number;
  currency: string;
  status: "scheduled" | "due" | "paid" | "overdue" | "settled";
  description: string;
  number?: number;
  eventId?: string;
}
type TabKey = "upcoming" | "overdue" | "distributions" | "events";

const todayIso = () => new Date().toISOString().slice(0, 10);
const daysTo = (d?: string) => (d ? Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${todayIso()}T00:00:00Z`)) / 86400000) : null);

function CapitalActivity() {
  const [tab, setTab] = useTab<TabKey>("upcoming");
  const [fund, setFund] = useParam("fund", "");
  const [q, setQ] = useState("");
  const [window_, setWindow] = useState("90");
  const { data: calls, refresh: refreshCalls } = useTool<Txn[]>("list_transactions", { type: "capital_call", limit: 500 }, { interval: 20000 });
  const { data: dists } = useTool<Txn[]>("list_transactions", { type: "distribution", limit: 500 }, { interval: 20000 });
  const { data: opps } = useTool<OpportunityLite[]>("list_opportunities", {}, { interval: 0 });
  const [remind, setRemind] = useState<Txn | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ tone: "green" | "red" | "amber"; text: string } | null>(null);

  const filt = (t: Txn) => (!fund || t.opportunityId === fund) && (!q || `${t.investor} ${t.opportunity}`.toLowerCase().includes(q.toLowerCase()));
  const upcoming = (calls ?? []).filter((t) => (t.status === "due" || t.status === "scheduled") && (daysTo(t.dueDate ?? t.date) ?? 0) <= Number(window_) && filt(t)).sort((a, b) => (a.dueDate ?? a.date).localeCompare(b.dueDate ?? b.date));
  const overdue = (calls ?? []).filter((t) => t.status === "overdue" && filt(t)).sort((a, b) => (a.dueDate ?? a.date).localeCompare(b.dueDate ?? b.date));
  const distRows = (dists ?? []).filter(filt).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 400);
  const due30 = (calls ?? []).filter((t) => (t.status === "due" || t.status === "scheduled") && (daysTo(t.dueDate ?? t.date) ?? 99) <= 30);
  const distYtd = (dists ?? []).filter((t) => t.date.slice(0, 4) === todayIso().slice(0, 4) && t.date <= todayIso());
  const distNext = (dists ?? []).filter((t) => t.date > todayIso());

  // Fund-level events: group lines by eventId.
  const events = [...(calls ?? []), ...(dists ?? [])]
    .filter((t) => t.eventId && filt(t))
    .reduce<Map<string, Txn[]>>((m, t) => m.set(t.eventId!, [...(m.get(t.eventId!) ?? []), t]), new Map());
  const eventRows = [...events.entries()]
    .map(([id, lines]) => ({
      id,
      type: lines[0]!.type,
      opportunity: lines[0]!.opportunity,
      opportunityId: lines[0]!.opportunityId,
      number: lines[0]!.number,
      date: lines[0]!.dueDate ?? lines[0]!.date,
      lines: lines.length,
      paid: lines.filter((l) => l.status === "paid" || l.status === "settled").length,
      overdue: lines.filter((l) => l.status === "overdue").length,
      totals: byCurrency(lines, (l) => l.currency, (l) => l.amount),
    }))
    .sort((a, b) => b.date.localeCompare(a.date));

  const markPaid = async (t: Txn) => {
    setBusy(t.id);
    setFlash(null);
    const r = await callTool("simulate_gp_response", { kind: "payment", refId: t.id, decision: "mark_paid" });
    setBusy(null);
    if (!r.ok) return setFlash({ tone: "red", text: r.error });
    setFlash({ tone: "green", text: `${t.investor}'s ${t.opportunity} call of ${money(t.amount, t.currency)} marked as received.` });
    refreshCalls();
  };

  const callCols = (showDays: boolean) => [
    { key: "i", header: "Investor", sortValue: (r: Txn) => r.investor, cell: (r: Txn) => <InvestorLink id={r.investorId} name={r.investor} sub={r.description} /> },
    { key: "o", header: "Fund", sortValue: (r: Txn) => r.opportunity, cell: (r: Txn) => <span className="font-medium text-ink">{r.opportunity}</span> },
    { key: "a", header: "Amount", align: "right" as const, sortValue: (r: Txn) => r.amount, cell: (r: Txn) => money(r.amount, r.currency) },
    {
      key: "d",
      header: "Due",
      sortValue: (r: Txn) => r.dueDate ?? r.date,
      cell: (r: Txn) => {
        const d = daysTo(r.dueDate ?? r.date);
        return (
          <span>
            {fdate(r.dueDate ?? r.date)}
            {showDays && d !== null && <span className={cn("block text-[12px]", d < 0 ? "text-danger" : d <= 7 ? "text-warn" : "text-muted")}>{d < 0 ? `${-d} days overdue` : d === 0 ? "today" : `in ${d} days`}</span>}
          </span>
        );
      },
    },
    { key: "s", header: "Status", cell: (r: Txn) => <StatusPill status={r.status} /> },
    {
      key: "x",
      header: "",
      sortable: false,
      align: "right" as const,
      cell: (r: Txn) => (
        <span className="inline-flex gap-1" onClick={(e) => e.stopPropagation()}>
          <Button size="xs" onClick={() => setRemind(r)}>
            Remind
          </Button>
          <Button size="xs" variant="ghost" busy={busy === r.id} onClick={() => markPaid(r)} title="GP simulator: the fund confirms the payment was received">
            Mark paid
          </Button>
        </span>
      ),
    },
  ];

  return (
    <Page wide>
      <PageHeader
        title="Capital activity"
        subtitle="Capital calls and distributions across all clients. Calls are issued by the GP (Settings → GP simulator); here you follow up on payments."
        actions={
          <>
            <AgentButton agentId="liquidity-watch" label="Run liquidity check" task="Check upcoming capital calls (next 60 days) and overdue calls across all investors. For each investor at risk (large calls vs. liquidity needs, repeated late payments, overdue now) explain why, and draft (do not send) a friendly reminder or advisor note. Summarise the totals by currency." />
            <LinkButton href="/admin/settings?tab=gp" variant="primary">
              <Landmark size={15} /> Issue call / distribution
            </LinkButton>
          </>
        }
      />
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Calls due in 30 days" value={due30.length} sub={<MultiMoney items={byCurrency(due30, (t) => t.currency, (t) => t.amount)} />} />
        <Stat label="Overdue calls" value={(calls ?? []).filter((t) => t.status === "overdue").length} sub={<MultiMoney items={byCurrency((calls ?? []).filter((t) => t.status === "overdue"), (t) => t.currency, (t) => t.amount)} />} tone={(calls ?? []).some((t) => t.status === "overdue") ? "danger" : undefined} />
        <Stat label="Distributions this year" value={<MultiMoney items={byCurrency(distYtd, (t) => t.currency, (t) => t.amount)} />} sub={plural(distYtd.length, "payment")} tone="accent" />
        <Stat label="Scheduled distributions" value={distNext.length} sub={<MultiMoney items={byCurrency(distNext, (t) => t.currency, (t) => t.amount)} />} />
      </div>

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "upcoming", label: "Upcoming calls", count: upcoming.length },
          { key: "overdue", label: "Overdue", count: overdue.length },
          { key: "distributions", label: "Distributions", count: distRows.length },
          { key: "events", label: "Fund events", count: eventRows.length },
        ]}
      />
      <FilterBar active={Boolean(fund || q)} onClear={() => (setFund(""), setQ(""))}>
        <SearchBox value={q} onChange={setQ} placeholder="Search investor or fund" />
        <Select value={fund} onChange={(e) => setFund(e.target.value)} className="w-60" aria-label="Fund">
          <option value="">All funds</option>
          {(opps ?? []).map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </Select>
        {tab === "upcoming" && (
          <Select value={window_} onChange={(e) => setWindow(e.target.value)} className="w-40" aria-label="Window">
            <option value="30">Next 30 days</option>
            <option value="90">Next 90 days</option>
            <option value="365">Next 12 months</option>
          </Select>
        )}
      </FilterBar>
      {flash && (
        <Alert tone={flash.tone} className="mt-3">
          {flash.text}
        </Alert>
      )}

      <div className="mt-4">
        {tab === "upcoming" && (
          <DataTable
            rows={calls ? upcoming : undefined}
            rowKey={(r) => r.id}
            empty={<EmptyState icon={ArrowUpRight} title="No capital calls due">Nothing due in this window. Issue a call from the GP simulator to see the flow end to end.</EmptyState>}
            columns={callCols(true)}
            footer={
              upcoming.length > 1 ? (
                <tr>
                  <td className="px-4 py-2.5 text-[12px]" colSpan={2}>
                    Total · {plural(upcoming.length, "call")}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <MultiMoney items={byCurrency(upcoming, (t) => t.currency, (t) => t.amount)} compact={false} />
                  </td>
                  <td colSpan={3} />
                </tr>
              ) : undefined
            }
          />
        )}
        {tab === "overdue" && (
          <>
            {overdue.length > 0 && (
              <Alert tone="amber" className="mb-3">
                <AlertTriangle size={14} className="mr-1 inline" />
                {plural(overdue.length, "capital call")} past the due date. Send a reminder, or mark it paid when the fund confirms receipt.
              </Alert>
            )}
            <DataTable rows={calls ? overdue : undefined} rowKey={(r) => r.id} empty={<EmptyState icon={Banknote} title="No overdue calls">Every capital call has been paid on time.</EmptyState>} columns={callCols(true)} />
          </>
        )}
        {tab === "distributions" && (
          <DataTable
            rows={dists ? distRows : undefined}
            rowKey={(r) => r.id}
            empty={<EmptyState icon={ArrowDownLeft} title="No distributions">Distributions appear when the GP pays out (GP simulator → Issue distribution).</EmptyState>}
            columns={[
              { key: "d", header: "Date", sortValue: (r) => r.date, cell: (r) => <span>{fdate(r.date)}{r.date > todayIso() && <span className="block text-[12px] text-muted">scheduled</span>}</span> },
              { key: "i", header: "Investor", sortValue: (r) => r.investor, cell: (r) => <InvestorLink id={r.investorId} name={r.investor} /> },
              { key: "o", header: "Fund", cell: (r) => <span className="font-medium text-ink">{r.opportunity}</span> },
              { key: "x", header: "Description", cell: (r) => <span className="text-[12px] text-muted">{r.description}</span> },
              { key: "a", header: "Amount", align: "right", sortValue: (r) => r.amount, cell: (r) => <span className="text-accent">{money(r.amount, r.currency)}</span> },
              { key: "s", header: "Status", cell: (r) => <StatusPill status={r.status} /> },
            ]}
          />
        )}
        {tab === "events" && (
          <DataTable
            rows={calls && dists ? eventRows : undefined}
            rowKey={(r) => r.id}
            href={(r) => `/admin/opportunities/${r.opportunityId}`}
            empty="No fund-level events yet."
            columns={[
              { key: "d", header: "Date", sortValue: (r) => r.date, cell: (r) => fdate(r.date) },
              { key: "o", header: "Fund", cell: (r) => <span className="font-medium text-ink">{r.opportunity}</span> },
              { key: "t", header: "Event", cell: (r) => `${r.type === "capital_call" ? "Capital call" : "Distribution"}${r.number ? ` ${r.number}` : ""}` },
              { key: "l", header: "Investors", align: "right", cell: (r) => r.lines },
              { key: "a", header: "Total", align: "right", cell: (r) => <MultiMoney items={r.totals} compact={false} /> },
              { key: "p", header: "Settled", cell: (r) => <span className="text-[12px]">{r.paid}/{r.lines}{r.overdue ? <span className="ml-2 text-danger">{r.overdue} overdue</span> : null}</span> },
            ]}
          />
        )}
      </div>

      {remind && (
        <ReminderModal
          open
          onClose={() => setRemind(null)}
          investorId={remind.investorId}
          investorName={remind.investor}
          defaultKind="capital_call_reminder"
          transactionId={remind.id}
        />
      )}
    </Page>
  );
}

export default function Page_() {
  return (
    <Suspense fallback={<Spinner />}>
      <CapitalActivity />
    </Suspense>
  );
}
