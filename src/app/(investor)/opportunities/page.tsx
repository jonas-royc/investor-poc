"use client";

import { Briefcase, CheckCircle2, Search, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { FullPageSpinner, useCopilotContext, usePortalContext } from "@/components/portal";
import { Alert, DataTable, Field, Input, Modal, Pill, Segmented, Select, StatusPill, Tabs, Textarea, fdate, useParam, useTab } from "@/components/ops";
import { Button, Card, EmptyState, Markdown, Page, PageHeader, callTool, cn, useTool } from "@/components/ui";
import { AssetClassPill, RiskDots, StructurePill, ccy, type AccountRowLite, type NextActions, type ProposalView } from "@/components/investor/shared";

interface OppRow {
  id: string;
  name: string;
  shortName: string;
  manager: string;
  assetClass: string;
  structure: "closed_end" | "evergreen";
  currency: string;
  minimumInvestment: number;
  status: "open" | "upcoming" | "closed";
  riskLevel: number;
  eligibility: string;
  targetReturn: string;
  closingDate?: string;
  tagline: string;
  latestNav?: { date: string; nav: number };
}

interface SubRow {
  id: string;
  accountId: string;
  account: string;
  opportunityId: string;
  opportunity: string;
  amount: number;
  currency: string;
  status: string;
  createdBy: { name: string; type: string; id: string };
  createdAt: string;
  updatedAt?: string;
  submittedAt?: string;
  gpReference?: string;
}

type Tab = "all" | "proposals" | "subscriptions";

export default function OpportunitiesPage() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <Opportunities />
    </Suspense>
  );
}

function Opportunities() {
  const { investorId } = usePortalContext();
  const [tab, setTab] = useTab<Tab>("all");
  const search = useSearchParams();
  const router = useRouter();
  const proposalId = search.get("proposal");
  const { data: opps } = useTool<OppRow[]>("list_opportunities", {}, { interval: 0 });
  const { data: next, refresh: refreshNext } = useTool<NextActions>(investorId ? "get_next_actions" : null, { investorId }, { interval: 20000 });
  const { data: subs, refresh: refreshSubs } = useTool<SubRow[]>(investorId ? "list_subscriptions" : null, { investorId }, { interval: 20000 });
  const { data: holdings } = useTool<{ opportunityId: string }[]>(investorId ? "list_holdings" : null, { investorId }, { interval: 0 });
  useCopilotContext({ investorId, label: "Opportunities (fund catalogue)" });
  const proposals = next?.proposals ?? [];
  const openProposals = proposals.filter((p) => p.status === "sent" || p.status === "viewed").length;
  const openSubs = (subs ?? []).filter((x) => ["draft", "awaiting_signature"].includes(x.status)).length;
  const proposal = proposalId ? proposals.find((p) => p.id === proposalId) : undefined;
  const closeProposal = () => {
    const p = new URLSearchParams(search.toString());
    p.delete("proposal");
    router.replace(`/opportunities${p.toString() ? `?${p}` : ""}`, { scroll: false });
  };

  return (
    <Page wide>
      <PageHeader title="Opportunities" subtitle="Private markets funds available through Nordhavn Private Bank" />
      <Tabs
        className="mt-5"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "all", label: "Funds", count: opps?.filter((o) => o.status !== "closed").length },
          { key: "proposals", label: "Proposals", count: openProposals },
          { key: "subscriptions", label: "My subscriptions", count: openSubs },
        ]}
      />
      <div className="mt-6">
        {tab === "all" && <Catalogue opps={opps} subs={subs ?? []} holdings={holdings ?? []} proposals={proposals} />}
        {tab === "proposals" && <Proposals proposals={proposals} loading={!next} />}
        {tab === "subscriptions" && <Subscriptions subs={subs} onChange={refreshSubs} />}
      </div>
      {proposalId && (proposal ? <ProposalModal p={proposal} onClose={closeProposal} onChange={() => (refreshNext(), refreshSubs())} /> : next ? <Modal open onClose={closeProposal} title="Proposal"><p className="text-sm text-gray-600">This proposal is not available.</p></Modal> : null)}
    </Page>
  );
}

function Catalogue({ opps, subs, holdings, proposals }: { opps?: OppRow[]; subs: SubRow[]; holdings: { opportunityId: string }[]; proposals: ProposalView[] }) {
  const [q, setQ] = useState("");
  const [asset, setAsset] = useParam("asset", "");
  const [structure, setStructure] = useParam("structure", "all");
  const [status, setStatus] = useParam("status", "available");
  const assetClasses = useMemo(() => [...new Set((opps ?? []).map((o) => o.assetClass))].sort(), [opps]);
  if (!opps) return <FullPageSpinner />;
  const rows = opps.filter(
    (o) =>
      (!q || `${o.name} ${o.manager} ${o.assetClass} ${o.tagline}`.toLowerCase().includes(q.toLowerCase())) &&
      (!asset || o.assetClass === asset) &&
      (structure === "all" || o.structure === structure) &&
      (status === "all" ? true : status === "available" ? o.status !== "closed" : o.status === status),
  );
  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search funds" className="w-64 pl-9" />
        </div>
        <Select value={asset} onChange={(e) => setAsset(e.target.value)} className="w-auto">
          <option value="">All asset classes</option>
          {assetClasses.map((a) => (
            <option key={a}>{a}</option>
          ))}
        </Select>
        <Segmented value={structure} onChange={setStructure} options={[{ value: "all", label: "All structures" }, { value: "closed_end", label: "Closed-end" }, { value: "evergreen", label: "Evergreen" }]} />
        <Segmented value={status} onChange={setStatus} options={[{ value: "available", label: "Open & upcoming" }, { value: "open", label: "Open" }, { value: "all", label: "All" }]} />
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={Briefcase} title="No funds match">Try another asset class or clear the search.</EmptyState>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((o) => {
            const held = holdings.some((h) => h.opportunityId === o.id);
            const sub = subs.find((x) => x.opportunityId === o.id && ["draft", "awaiting_signature", "signed", "submitted_to_gp"].includes(x.status));
            const proposed = proposals.some((p) => (p.status === "sent" || p.status === "viewed") && p.items.some((i) => i.opportunityId === o.id));
            return (
              <Link key={o.id} href={`/opportunities/${o.id}`} className="flex flex-col rounded-lg border border-gray-300 bg-white px-5 py-4 transition-colors hover:border-primary-300 hover:bg-primary-100/30">
                <div className="flex flex-wrap items-center gap-1.5">
                  <AssetClassPill value={o.assetClass} />
                  <StructurePill value={o.structure} />
                  {o.status !== "open" && <StatusPill status={o.status === "upcoming" ? "scheduled" : "closed"} label={o.status === "upcoming" ? "Upcoming" : "Closed"} />}
                  {o.eligibility === "professional" && <Pill tone="gray">Professional investors</Pill>}
                </div>
                <p className="mt-3 text-[16px] leading-6 font-bold text-gray-800">{o.name}</p>
                <p className="text-xs text-gray-500">{o.manager}</p>
                <p className="mt-2 line-clamp-2 text-[13px] leading-5 text-gray-600">{o.tagline}</p>
                <div className="mt-4 grid grid-cols-3 gap-2 border-t border-gray-200 pt-3 text-[12px]">
                  <div>
                    <p className="text-gray-500">Minimum</p>
                    <p className="font-medium tabular-nums text-gray-800">{ccy(o.minimumInvestment, o.currency, { compact: true })}</p>
                  </div>
                  <div>
                    <p className="text-gray-500">Target</p>
                    <p className="truncate font-medium text-gray-800" title={o.targetReturn}>{o.targetReturn}</p>
                  </div>
                  <div>
                    <p className="text-gray-500">Risk (SRI)</p>
                    <RiskDots level={o.riskLevel} />
                  </div>
                </div>
                {(held || sub || proposed || o.closingDate) && (
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
                    {held && <Pill tone="green"><CheckCircle2 size={11} /> You hold this fund</Pill>}
                    {sub && <Pill tone="amber">Subscription {sub.status.replace(/_/g, " ")}</Pill>}
                    {proposed && <Pill tone="blue"><Sparkles size={11} /> In your proposal</Pill>}
                    {o.closingDate && o.status === "open" && <span className="text-gray-500">Closes {fdate(o.closingDate)}</span>}
                  </div>
                )}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Proposals({ proposals, loading }: { proposals: ProposalView[]; loading: boolean }) {
  if (loading) return <FullPageSpinner />;
  if (!proposals.length) return <EmptyState icon={Sparkles} title="No proposals yet">When your advisor prepares an investment proposal for you, it appears here.</EmptyState>;
  return (
    <div className="space-y-3">
      {proposals.map((p) => (
        <Link key={p.id} href={`/opportunities?tab=proposals&proposal=${p.id}`} scroll={false} className="block rounded-lg border border-gray-300 bg-white px-5 py-4 hover:border-primary-300 hover:bg-primary-100/30">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-bold text-gray-800">{p.title}</p>
            <StatusPill status={p.status} label={p.status === "sent" ? "New" : undefined} />
          </div>
          <p className="mt-1 text-[13px] text-gray-600">
            {p.items.map((i) => `${i.opportunity} — ${ccy(i.amount, i.currency)}`).join(" · ")}
          </p>
          <p className="mt-1.5 text-xs text-gray-500">
            From {p.createdByName} · {fdate(p.sentAt ?? p.createdAt)}
            {p.decidedAt ? ` · ${p.status} ${fdate(p.decidedAt)}` : ""}
          </p>
        </Link>
      ))}
    </div>
  );
}

function ProposalModal({ p, onClose, onChange }: { p: ProposalView; onClose: () => void; onChange: () => void }) {
  const { investorId, isImpersonating } = usePortalContext();
  const { data: accounts } = useTool<AccountRowLite[]>(investorId ? "list_accounts" : null, { investorId }, { interval: 0 });
  const [accountId, setAccountId] = useState(p.accountId ?? "");
  const [comment, setComment] = useState("");
  const [mode, setMode] = useState<null | "decline" | "comment">(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<{ created: { subscriptionId: string; opportunityId: string; href: string; existing: boolean }[]; skipped: { opportunity: string; reason: string }[] } | null>(null);
  useEffect(() => {
    if (p.status === "sent" && !isImpersonating) void callTool("respond_to_proposal", { proposalId: p.id, decision: "viewed" }).then(onChange);
  }, [p.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!accountId && accounts?.length) setAccountId(accounts.find((a) => a.status === "approved")?.id ?? accounts[0].id);
  }, [accounts, accountId]);
  const act = async (decision: "accept" | "decline" | "comment") => {
    setBusy(decision);
    setErr(null);
    const r = await callTool<{ created?: { subscriptionId: string; opportunityId: string; href: string; existing: boolean }[]; skipped?: { opportunity: string; reason: string }[] }>("respond_to_proposal", { proposalId: p.id, decision, comment: comment || undefined, accountId: decision === "accept" ? accountId : undefined });
    setBusy(null);
    if (!r.ok) return setErr(r.error);
    if (decision === "accept") setResult({ created: r.data.created ?? [], skipped: r.data.skipped ?? [] });
    else {
      setMode(null);
      setComment("");
    }
    onChange();
  };
  const open = p.status === "sent" || p.status === "viewed";
  return (
    <Modal open onClose={onClose} width="max-w-3xl" title={p.title}
      footer={
        result ? (
          <Button size="sm" variant="primary" onClick={onClose}>Close</Button>
        ) : open ? (
          mode ? (
            <>
              <Button size="sm" variant="ghost" onClick={() => setMode(null)}>Back</Button>
              <Button size="sm" variant={mode === "decline" ? "danger" : "primary"} onClick={() => act(mode)} busy={Boolean(busy)} disabled={mode === "comment" && !comment.trim()}>
                {mode === "decline" ? "Decline proposal" : "Send to advisor"}
              </Button>
            </>
          ) : (
            <>
              <Button size="sm" variant="ghost" onClick={() => setMode("comment")}>Ask a question</Button>
              <Button size="sm" variant="danger" onClick={() => setMode("decline")}>Decline</Button>
              <Button size="sm" variant="primary" onClick={() => act("accept")} busy={busy === "accept"} disabled={!accountId}>Accept and start subscriptions</Button>
            </>
          )
        ) : (
          <Button size="sm" onClick={onClose}>Close</Button>
        )
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-[13px] text-gray-600">
          <StatusPill status={p.status} />
          <span>From {p.createdByName}</span>
          <span>· {fdate(p.sentAt ?? p.createdAt)}</span>
          {p.aiGenerated && <Pill tone="blue"><Sparkles size={11} /> Prepared with AI, reviewed by your advisor</Pill>}
        </div>
        <DataTable
          rows={p.items}
          rowKey={(i) => i.opportunityId}
          dense
          columns={[
            { key: "fund", header: "Fund", cell: (i) => <Link href={`/opportunities/${i.opportunityId}`} className="font-medium text-primary-700 hover:underline">{i.opportunity}</Link> },
            { key: "type", header: "Type", cell: (i) => <span className="text-gray-600">{i.assetClass} · {i.structure === "evergreen" ? "Evergreen" : "Closed-end"}</span> },
            { key: "status", header: "", cell: (i) => (i.status !== "open" ? <Pill tone="gray">{i.status === "upcoming" ? "Opens later" : "Closed"}</Pill> : null) },
            { key: "amt", header: "Suggested amount", align: "right", cell: (i) => <span className="font-medium">{ccy(i.amount, i.currency)}</span> },
          ]}
        />
        {p.items.some((i) => i.note) && (
          <ul className="space-y-1 text-[13px] text-gray-600">
            {p.items.filter((i) => i.note).map((i) => (
              <li key={i.opportunityId}><b className="text-gray-700">{i.shortName ?? i.opportunity}:</b> {i.note}</li>
            ))}
          </ul>
        )}
        <Card className="bg-gray-100/60 px-4 py-3">
          <Markdown className="text-[14px]">{p.rationale}</Markdown>
        </Card>
        {p.investorComment && <Alert tone="amber"><b>Your comment:</b> {p.investorComment}</Alert>}
        {result ? (
          <Alert tone="green">
            <p className="font-medium">Thank you — subscriptions started.</p>
            <ul className="mt-1.5 space-y-1">
              {result.created.map((c) => (
                <li key={c.subscriptionId}>
                  <Link href={c.href} className="underline">Continue the {p.items.find((i) => i.opportunityId === c.opportunityId)?.opportunity} subscription</Link>
                  {c.existing && " (already in progress)"}
                </li>
              ))}
              {result.skipped.map((s) => (
                <li key={s.opportunity} className="text-gray-700">{s.opportunity}: {s.reason}</li>
              ))}
            </ul>
          </Alert>
        ) : open && mode ? (
          <Field label={mode === "decline" ? "Reason (optional)" : "Your question or comment"}>
            <Textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} autoFocus />
          </Field>
        ) : open ? (
          <Field label="Invest from account" hint="Accepting starts a subscription draft for each fund that is open. Nothing is signed yet — you review and sign each one.">
            <Select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {(accounts ?? []).map((a) => (
                <option key={a.id} value={a.id} disabled={a.status === "rejected" || a.status === "inactive"}>
                  {a.name} ({a.number}){a.status !== "approved" ? ` — ${a.status.replace(/_/g, " ")}` : ""}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <p className="text-xs text-gray-500">This proposal is based on the information you gave Nordhavn about your situation and objectives. Investing in private markets involves risk, including the loss of capital and long holding periods.</p>
        {err && <Alert>{err}</Alert>}
      </div>
    </Modal>
  );
}

function Subscriptions({ subs, onChange }: { subs?: SubRow[]; onChange: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const cancel = async (id: string) => {
    if (!confirm("Cancel this subscription?")) return;
    setBusy(id);
    const r = await callTool("cancel_subscription", { subscriptionId: id, reason: "Cancelled by the investor" });
    setBusy(null);
    if (!r.ok) return setErr(r.error);
    onChange();
  };
  if (subs && !subs.length) return <EmptyState icon={Briefcase} title="No subscriptions yet">Open a fund and choose <b>Invest</b> to start one.</EmptyState>;
  return (
    <div>
      {err && <Alert className="mb-3">{err}</Alert>}
      <DataTable
        rows={subs ? [...subs].sort((a, b) => (b.updatedAt ?? b.createdAt).localeCompare(a.updatedAt ?? a.createdAt)) : undefined}
        rowKey={(r) => r.id}
        href={(r) => `/opportunities/${r.opportunityId}/invest?subscription=${r.id}`}
        columns={[
          { key: "fund", header: "Fund", cell: (r) => <span className="font-medium text-gray-800">{r.opportunity}</span> },
          { key: "acc", header: "Account", cell: (r) => r.account },
          { key: "by", header: "Prepared by", cell: (r) => <span className="text-gray-600">{r.createdBy.name}</span> },
          { key: "status", header: "Status", cell: (r) => <StatusPill status={r.status} /> },
          { key: "upd", header: "Updated", cell: (r) => fdate(r.updatedAt ?? r.createdAt) },
          { key: "amt", header: "Amount", align: "right", cell: (r) => <span className="font-medium">{r.amount ? ccy(r.amount, r.currency) : "—"}</span> },
          {
            key: "act",
            header: "",
            cell: (r) =>
              r.status === "draft" || r.status === "awaiting_signature" ? (
                <span className="flex justify-end gap-2" onClick={(e) => e.stopPropagation()}>
                  <Link href={`/opportunities/${r.opportunityId}/invest?subscription=${r.id}`} className="text-[13px] font-medium text-primary-700 hover:underline">{r.status === "awaiting_signature" ? "Sign" : "Continue"}</Link>
                  <button onClick={() => cancel(r.id)} disabled={busy === r.id} className="text-[13px] text-gray-500 hover:text-red-600">Cancel</button>
                </span>
              ) : null,
          },
        ]}
      />
    </div>
  );
}
