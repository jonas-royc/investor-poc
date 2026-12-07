"use client";

import { FilePen, LogIn } from "lucide-react";
import { Suspense, useMemo, useState } from "react";
import { ADVISORS, FilterBar, InvestorLink, MultiMoney, SearchBox, byCurrency } from "@/components/admin/shared";
import { ActorChip, Alert, DataTable, Field, Modal, useInvestors, Select, Stat, StatusPill, Tabs, fdate, money, useParam, useTab, type OpportunityLite } from "@/components/ops";
import { BASE } from "@/lib/base";
import { Button, EmptyState, Page, PageHeader, Spinner, relativeTime, useTool } from "@/components/ui";
import type { Actor } from "@/lib/portal/types";

interface SubRow {
  id: string;
  investorId: string;
  investor: string;
  accountId: string;
  account: string;
  opportunityId: string;
  opportunity: string;
  amount: number;
  currency: string;
  status: string;
  createdBy: Actor;
  createdAt: string;
  updatedAt?: string;
  signedAt?: string;
  submittedAt?: string;
  expiresAt?: string;
  cancelledReason?: string;
  proposalId?: string;
}

const OPEN = ["draft", "awaiting_signature", "signed", "submitted_to_gp"];
type TabKey = "open" | "draft" | "awaiting_signature" | "signed" | "submitted_to_gp" | "accepted" | "closed" | "all";

function SubscriptionsPage() {
  const [tab, setTab] = useTab<TabKey>("open");
  const [q, setQ] = useState("");
  const [fund, setFund] = useParam("fund", "");
  const [investorId] = useParam("investorId", "");
  const [prep, setPrep] = useState(false);
  const { data } = useTool<SubRow[]>("list_subscriptions", { limit: 500, investorId: investorId || undefined }, { interval: 15000 });
  const { data: opps } = useTool<OpportunityLite[]>("list_opportunities", {}, { interval: 0 });

  const all = data ?? [];
  const count = (k: TabKey) => all.filter((s) => match(s, k)).length;
  const rows = all
    .filter((s) => match(s, tab) && (!fund || s.opportunityId === fund) && (!q || `${s.investor} ${s.opportunity} ${s.account}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (b.updatedAt ?? b.createdAt).localeCompare(a.updatedAt ?? a.createdAt));
  const open = all.filter((s) => OPEN.includes(s.status));
  const onBehalf = open.filter((s) => s.createdBy.type === "agent" || ADVISORS.some((a) => a.username === s.createdBy.id)).length;
  const stats = useMemo(() => ({ unsigned: all.filter((s) => s.status === "draft" || s.status === "awaiting_signature").length, atGp: all.filter((s) => s.status === "submitted_to_gp").length }), [all]);

  return (
    <Page wide>
      <PageHeader
        title="Subscriptions"
        subtitle="Orders into opportunities — prepared by investors, by advisors on their behalf, or by agents. Signing always happens in the investor's portal."
        actions={
          <Button variant="primary" onClick={() => setPrep(true)}>
            <FilePen size={15} /> Prepare on behalf
          </Button>
        }
      />
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Open subscriptions" value={open.length} sub={<MultiMoney items={byCurrency(open, (s) => s.currency, (s) => s.amount)} />} />
        <Stat label="Unsigned" value={stats.unsigned} sub="Draft or awaiting the investor's signature" />
        <Stat label="With the GP" value={stats.atGp} sub="Submitted, waiting for acceptance" />
        <Stat label="Prepared on behalf" value={onBehalf} sub="Open orders started by an advisor or agent" />
      </div>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "open", label: "Open", count: count("open") },
          { key: "draft", label: "Draft", count: count("draft") },
          { key: "awaiting_signature", label: "Awaiting signature", count: count("awaiting_signature") },
          { key: "signed", label: "Signed", count: count("signed") },
          { key: "submitted_to_gp", label: "Submitted to GP", count: count("submitted_to_gp") },
          { key: "accepted", label: "Accepted", count: count("accepted") },
          { key: "closed", label: "Cancelled / rejected", count: count("closed") },
          { key: "all", label: "All", count: all.length },
        ]}
      />
      <FilterBar active={Boolean(q || fund)} onClear={() => (setQ(""), setFund(""))}>
        <SearchBox value={q} onChange={setQ} placeholder="Search investor, fund or account" />
        <Select value={fund} onChange={(e) => setFund(e.target.value)} className="w-60" aria-label="Fund">
          <option value="">All funds</option>
          {(opps ?? []).map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </Select>
        {investorId && <span className="text-[13px] text-muted">Showing one investor · <a className="text-accent hover:underline" href={`${BASE}/admin/subscriptions`}>show all</a></span>}
      </FilterBar>
      <DataTable
        className="mt-4"
        rows={data ? rows : undefined}
        rowKey={(r) => r.id}
        href={(r) => `/admin/subscriptions/${r.id}`}
        empty={<EmptyState icon={FilePen} title="No subscriptions here">Subscriptions appear when an investor (or an advisor on their behalf) starts one from an opportunity.</EmptyState>}
        columns={[
          { key: "i", header: "Investor", sortValue: (r) => r.investor, cell: (r) => <InvestorLink id={r.investorId} name={r.investor} sub={r.account} /> },
          { key: "o", header: "Fund", sortValue: (r) => r.opportunity, cell: (r) => <span className="font-medium text-ink">{r.opportunity}</span> },
          { key: "a", header: "Amount", align: "right", sortValue: (r) => r.amount, cell: (r) => money(r.amount, r.currency) },
          { key: "s", header: "Status", cell: (r) => <span><StatusPill status={r.status} />{r.cancelledReason && <span className="mt-0.5 block max-w-[220px] truncate text-[11px] text-muted" title={r.cancelledReason}>{r.cancelledReason}</span>}</span> },
          { key: "b", header: "Prepared by", cell: (r) => <ActorChip actor={r.createdBy} /> },
          { key: "c", header: "Started", sortValue: (r) => r.createdAt, cell: (r) => <span className="text-[12px] text-muted">{fdate(r.createdAt)}</span> },
          { key: "u", header: "Last update", sortValue: (r) => r.updatedAt ?? r.createdAt, cell: (r) => <span className="text-[12px] text-muted">{relativeTime(r.updatedAt ?? r.createdAt)}</span> },
        ]}
      />
      <PrepareModal open={prep} onClose={() => setPrep(false)} />
    </Page>
  );
}

function match(s: SubRow, k: TabKey) {
  if (k === "all") return true;
  if (k === "open") return OPEN.includes(s.status);
  if (k === "closed") return ["cancelled", "rejected", "expired"].includes(s.status);
  return s.status === k;
}

/** Advisor prepares a subscription in the investor's portal (view-as), recorded as on their behalf. */
function PrepareModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [investor, setInvestor] = useState("");
  const [fund, setFund] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data: opps } = useTool<OpportunityLite[]>(open ? "list_opportunities" : null, { status: "open" }, { interval: 0 });
  const investors = useInvestors();
  const go = async () => {
    setBusy(true);
    setError(null);
    const r = await fetch(`${BASE}/api/view-as`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ investorId: investor }) });
    if (!r.ok) {
      setBusy(false);
      return setError(((await r.json().catch(() => ({}))) as { error?: string }).error ?? r.statusText);
    }
    window.location.href = `${BASE}/opportunities${fund ? `/${fund}` : ""}`;
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Prepare a subscription on an investor's behalf"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={go} busy={busy} disabled={!investor}>
            <LogIn size={14} /> Continue in investor portal
          </Button>
        </>
      }
    >
      <p className="mb-4 text-[13px] text-muted">You will enter the investor&apos;s portal and fill in the subscription for them. Every step is recorded as done by you on their behalf; the investor signs it themselves.</p>
      {error && <Alert className="mb-3">{error}</Alert>}
      <div className="space-y-3">
        <Field label="Investor">
          <Select value={investor} onChange={(e) => setInvestor(e.target.value)}>
            <option value="">Choose an investor…</option>
            {(investors ?? []).map((i) => (
              <option key={i.id} value={i.id}>
                {i.name} ({i.clientNumber})
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Opportunity" hint="Optional — opens straight on the fund page">
          <Select value={fund} onChange={(e) => setFund(e.target.value)}>
            <option value="">Choose in the portal</option>
            {(opps ?? []).map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </Select>
        </Field>
      </div>
    </Modal>
  );
}

export default function Page_() {
  return (
    <Suspense fallback={<Spinner />}>
      <SubscriptionsPage />
    </Suspense>
  );
}

