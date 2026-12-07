"use client";

import { ArrowLeft, CalendarClock, CheckCircle2, ChevronDown, FileText, Info, PenLine, Sparkles } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { FullPageSpinner, useCopilotContext, usePortalContext } from "@/components/portal";
import { Alert, DataTable, Field, Input, Modal, Pill, Segmented, Select, StatusPill, Tabs, fdate, pct, useTab } from "@/components/ops";
import { Button, Card, EmptyState, Markdown, Page, SectionTitle, callTool, cn, useTool } from "@/components/ui";
import { ChartLegend, LineChart } from "@/components/investor/charts";
import { AskAboutFundSlot, SuitabilitySlot } from "@/components/investor/ai-slots";
import { ExplainButton } from "@/components/ai";
import { AssetClassPill, DocumentViewer, FieldRow, RiskDots, StructurePill, ccy, docCategory, type AccountRowLite, type DocRow } from "@/components/investor/shared";
import type { Opportunity } from "@/lib/portal/types";

interface OppDetail extends Opportunity {
  dataRoom: DocRow[];
}
interface SubRow {
  id: string;
  accountId: string;
  account: string;
  opportunityId: string;
  amount: number;
  currency: string;
  status: string;
  createdBy: { name: string };
  createdAt: string;
  updatedAt?: string;
  gpReference?: string;
}
interface HoldingRow {
  id: string;
  accountId: string;
  account: string;
  commitment: number;
  nav: number;
  currency: string;
}

type Tab = "overview" | "terms" | "fees" | "performance" | "documents" | "faq";

const ELIGIBILITY: Record<string, string> = { all: "All eligible investors", professional: "Professional investors only", semi_professional: "Semi-professional and professional investors" };

export default function OpportunityPage() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <OpportunityDetail />
    </Suspense>
  );
}

function OpportunityDetail() {
  const { id } = useParams<{ id: string }>();
  const { investorId, investorName, isImpersonating } = usePortalContext();
  const { data: o, error } = useTool<OppDetail>("get_opportunity", { opportunityId: id }, { interval: 0 });
  const { data: subs } = useTool<SubRow[]>(investorId ? "list_subscriptions" : null, { investorId, opportunityId: id }, { interval: 20000 });
  const { data: holdings } = useTool<HoldingRow[]>(investorId ? "list_holdings" : null, { investorId, opportunityId: id }, { interval: 0 });
  const [tab, setTab] = useTab<Tab>("overview");
  const [doc, setDoc] = useState<DocRow | null>(null);
  const [invest, setInvest] = useState(false);
  useCopilotContext(o ? { investorId, opportunityId: o.id, label: `Fund: ${o.name}` } : null);

  if (error) return <Page><EmptyState icon={Info} title="Fund not found">This fund may no longer be offered. <Link href="/opportunities" className="text-primary-700 hover:underline">Back to opportunities</Link></EmptyState></Page>;
  if (!o) return <FullPageSpinner />;
  const evergreen = o.structure === "evergreen";
  const mySubs = (subs ?? []).filter((s) => s.opportunityId === o.id);
  const openSub = mySubs.find((s) => s.status === "draft" || s.status === "awaiting_signature");
  const submitted = mySubs.filter((s) => ["signed", "submitted_to_gp", "accepted"].includes(s.status));
  const myHoldings = holdings ?? [];
  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: "overview", label: "Overview" },
    { key: "terms", label: "Key terms" },
    { key: "fees", label: "Fees" },
    ...(evergreen && o.navHistory.length > 1 ? [{ key: "performance" as Tab, label: "Performance" }] : []),
    { key: "documents", label: "Documents", count: o.dataRoom.length },
    { key: "faq", label: "FAQ", count: o.faq.length },
  ];

  return (
    <Page wide>
      <Link href="/opportunities" className="inline-flex items-center gap-1 text-[13px] text-gray-600 hover:text-primary-700">
        <ArrowLeft size={14} /> Opportunities
      </Link>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 max-w-3xl">
          <div className="flex flex-wrap items-center gap-1.5">
            <AssetClassPill value={o.assetClass} />
            <StructurePill value={o.structure} />
            {o.status !== "open" && <StatusPill status={o.status === "upcoming" ? "scheduled" : "closed"} label={o.status === "upcoming" ? "Upcoming" : "Closed"} />}
            {o.eligibility !== "all" && <Pill tone="gray">{ELIGIBILITY[o.eligibility]}</Pill>}
            {o.sfdr && <Pill tone="green">SFDR {o.sfdr}</Pill>}
          </div>
          <h1 className="mt-2 text-gray-800">{o.name}</h1>
          <p className="mt-1 text-sm text-gray-600">{o.manager} · {o.tagline}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ExplainButton kind="opportunity" id={o.id} name={o.name} label="Explain this fund" />
          {openSub ? (
            <Link href={`/opportunities/${o.id}/invest?subscription=${openSub.id}`} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary-600 px-4 text-sm font-medium text-white hover:bg-primary-700">
              <PenLine size={15} /> {openSub.status === "awaiting_signature" ? "Review and sign" : "Continue subscription"}
            </Link>
          ) : (
            <Button variant="primary" onClick={() => setInvest(true)} disabled={o.status !== "open"} title={o.status !== "open" ? (o.status === "upcoming" ? "Not open for subscriptions yet" : "Closed for new subscriptions") : undefined}>
              {isImpersonating ? "Prepare subscription" : "Invest"}
            </Button>
          )}
        </div>
      </div>

      {(openSub || submitted.length > 0 || myHoldings.length > 0 || o.status === "upcoming") && (
        <div className="mt-4 space-y-2">
          {openSub && (
            <Alert tone="amber">
              {openSub.status === "awaiting_signature" ? "A subscription" : "A subscription draft"} of {openSub.amount ? ccy(openSub.amount, openSub.currency) : "an amount still to be chosen"} from {openSub.account} {openSub.status === "awaiting_signature" ? "is ready for your signature" : "is in progress"}
              {openSub.createdBy.name ? ` (prepared by ${openSub.createdBy.name})` : ""}.{" "}
              <Link href={`/opportunities/${o.id}/invest?subscription=${openSub.id}`} className="font-medium underline">Open it</Link>
            </Alert>
          )}
          {submitted.map((s) => (
            <Alert key={s.id} tone="green">
              <CheckCircle2 size={14} className="mr-1 inline" /> Your subscription of {ccy(s.amount, s.currency)} from {s.account} is {s.status === "accepted" ? "accepted by the fund" : "signed and submitted to the fund manager"}
              {s.gpReference ? ` (ref. ${s.gpReference})` : ""}. <Link href={`/opportunities/${o.id}/invest?subscription=${s.id}`} className="font-medium underline">View</Link>
            </Alert>
          ))}
          {myHoldings.map((h) => (
            <Alert key={h.id} tone="green">
              You hold this fund in {h.account}: {evergreen ? `value ${ccy(h.nav, h.currency)}` : `commitment ${ccy(h.commitment, h.currency)}, NAV ${ccy(h.nav, h.currency)}`}. <Link href={`/portfolio/${h.id}`} className="font-medium underline">Open investment</Link>
            </Alert>
          ))}
          {o.status === "upcoming" && (
            <Alert tone="amber"><CalendarClock size={14} className="mr-1 inline" /> This fund is not open for subscriptions yet. Message your advisor if you would like to be informed when it opens.</Alert>
          )}
        </div>
      )}

      <div className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 rounded-lg border border-gray-300 bg-white px-6 py-4 md:grid-cols-3 xl:grid-cols-6">
        <Fact label="Minimum investment" value={ccy(o.minimumInvestment, o.currency)} />
        <Fact label="Target return" value={o.targetReturn} />
        <Fact label={evergreen ? "Fund size" : "Target size"} value={o.targetSize} />
        <Fact label={evergreen ? "Dealing" : "Final close"} value={evergreen ? (o.dealingFrequency ?? "Monthly") : o.closingDate ? fdate(o.closingDate) : "—"} />
        <Fact label="Liquidity" value={o.liquidity} />
        <div>
          <p className="text-xs text-gray-500">Risk indicator (SRI)</p>
          <div className="mt-1 flex items-center gap-2"><RiskDots level={o.riskLevel} /><span className="text-sm text-gray-500">of 7</span></div>
        </div>
      </div>

      <Tabs className="mt-6" value={tab} onChange={setTab} tabs={tabs} />
      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1.8fr)_minmax(280px,1fr)]">
        <div className="min-w-0">
          {tab === "overview" && (
            <div className="space-y-6">
              <Card className="px-6 py-5">
                <Markdown className="text-[14px] leading-relaxed">{o.overview}</Markdown>
              </Card>
              {o.highlights.length > 0 && (
                <section>
                  <SectionTitle>Highlights</SectionTitle>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {o.highlights.map((h) => (
                      <div key={h} className="flex gap-2.5 rounded-lg border border-gray-300 bg-white px-4 py-3 text-[13px] leading-5 text-gray-700">
                        <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-primary-600" /> {h}
                      </div>
                    ))}
                  </div>
                </section>
              )}
              <section>
                <SectionTitle>Who is it for?</SectionTitle>
                <Card className="px-5 py-4 text-[13px] leading-relaxed text-gray-700">
                  <p>{o.suitability}</p>
                  <p className="mt-2 text-gray-500">Eligibility: {ELIGIBILITY[o.eligibility]}. Subscriptions are processed by {o.manager} via the {o.workflowKey === "royc" ? "ROYC" : "iSquared"} subscription workflow.</p>
                </Card>
              </section>
            </div>
          )}
          {tab === "terms" && (
            <div className="space-y-6">
              <Card className="px-5 py-2">
                {o.keyTerms.map((k) => (
                  <FieldRow key={k.label} label={k.label}>{k.value}</FieldRow>
                ))}
                {o.vintage && <FieldRow label="Vintage">{o.vintage}</FieldRow>}
                {o.geography && <FieldRow label="Geography">{o.geography}</FieldRow>}
                {o.noticePeriodDays !== undefined && <FieldRow label="Redemption notice">{o.noticePeriodDays} days</FieldRow>}
              </Card>
              <ShareClasses o={o} />
            </div>
          )}
          {tab === "fees" && (
            <div className="space-y-6">
              <Card className="px-6 py-5">
                <Markdown className="text-[14px] leading-relaxed">{o.fees}</Markdown>
              </Card>
              <ShareClasses o={o} />
              <p className="text-xs text-gray-500">Fees reduce the return on your investment. The fund documents (Documents tab) are authoritative.</p>
            </div>
          )}
          {tab === "performance" && <Performance o={o} />}
          {tab === "documents" &&
            (o.dataRoom.length === 0 ? (
              <EmptyState icon={FileText} title="No documents yet">The fund manager has not published documents for this fund yet.</EmptyState>
            ) : (
              <Card className="divide-y divide-gray-200">
                {o.dataRoom.map((d) => (
                  <button key={d.id} onClick={() => setDoc(d)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-gray-100">
                    <FileText size={16} className="shrink-0 text-gray-500" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-gray-800">{d.title}</span>
                      <span className="block text-xs text-gray-500">{docCategory(d.category)} · {fdate(d.date ?? d.uploadedAt)}</span>
                    </span>
                    {d.hasSummary && <Sparkles size={14} className="text-primary-600" />}
                    <span className="text-[13px] font-medium text-primary-700">Open</span>
                  </button>
                ))}
              </Card>
            ))}
          {tab === "faq" &&
            (o.faq.length === 0 ? (
              <EmptyState icon={Info} title="No questions yet">Ask Nordhavn AI or your advisor anything about this fund.</EmptyState>
            ) : (
              <Card className="divide-y divide-gray-200">
                {o.faq.map((f) => (
                  <details key={f.q} className="group px-5 py-3.5">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium text-gray-800">
                      {f.q}
                      <ChevronDown size={16} className="shrink-0 text-gray-500 transition-transform group-open:rotate-180" />
                    </summary>
                    <Markdown className="mt-2 text-[13px] leading-relaxed text-gray-700">{f.a}</Markdown>
                  </details>
                ))}
              </Card>
            ))}
        </div>
        <aside className="space-y-4">
          <SuitabilitySlot opportunityId={o.id} name={o.name} investorId={investorId} investorName={investorName ?? undefined} />
          <AskAboutFundSlot opportunityId={o.id} name={o.name} />
          <Card className="px-4 py-3.5 text-[12px] leading-5 text-gray-500">
            Investing in private markets involves risk, including the possible loss of the capital invested, limited liquidity and long holding periods. Past performance is not a reliable indicator of future results. This page is information, not investment advice.
          </Card>
        </aside>
      </div>

      <DocumentViewer doc={doc} onClose={() => setDoc(null)} />
      {invest && <InvestModal o={o} onClose={() => setInvest(false)} />}
    </Page>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-gray-500">{label}</p>
      <p className="mt-0.5 truncate text-sm font-medium text-gray-800" title={value}>{value}</p>
    </div>
  );
}

function ShareClasses({ o }: { o: Opportunity }) {
  return (
    <section>
      <SectionTitle>Share classes</SectionTitle>
      <DataTable
        rows={o.shareClasses}
        rowKey={(c) => c.id}
        dense
        columns={[
          { key: "n", header: "Share class", cell: (c) => <span className="font-medium text-gray-800">{c.name}</span> },
          { key: "c", header: "Currency", cell: (c) => c.currency },
          { key: "m", header: "Minimum", align: "right", cell: (c) => ccy(Math.max(c.min, o.minimumInvestment), c.currency) },
          { key: "f", header: "Mgmt fee", align: "right", cell: (c) => `${(c.managementFee * 100).toFixed(2)}% p.a.` },
          { key: "s", header: "Subscription fee", align: "right", cell: (c) => (c.subscriptionFee ? pct(c.subscriptionFee, 2) : "—") },
          { key: "d", header: "Distribution fee", align: "right", cell: (c) => (c.distributionFee ? pct(c.distributionFee, 2) : "—") },
          { key: "e", header: "Eligibility", cell: (c) => <span className="text-gray-600">{c.eligibility ?? "All eligible investors"}</span> },
        ]}
      />
    </section>
  );
}

function Performance({ o }: { o: Opportunity }) {
  const [range, setRange] = useState<"1y" | "3y" | "all">("all");
  const hist = useMemo(() => {
    const all = [...o.navHistory].sort((a, b) => a.date.localeCompare(b.date));
    if (range === "all") return all;
    const last = all.at(-1)?.date ?? "";
    const from = `${Number(last.slice(0, 4)) - (range === "1y" ? 1 : 3)}${last.slice(4)}`;
    return all.filter((p) => p.date >= from);
  }, [o.navHistory, range]);
  const first = hist[0];
  const last = hist.at(-1);
  const all = [...o.navHistory].sort((a, b) => a.date.localeCompare(b.date));
  const ret = (from?: { nav: number }) => (from && last ? last.nav / from.nav - 1 : null);
  const yearAgo = last ? [...all].reverse().find((p) => p.date <= `${Number(last.date.slice(0, 4)) - 1}${last.date.slice(4)}`) : undefined;
  const ytdBase = last ? [...all].reverse().find((p) => p.date < `${last.date.slice(0, 4)}-01-01`) : undefined;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Card className="px-4 py-3"><p className="text-xs text-gray-500">Latest NAV / unit</p><p className="mt-0.5 text-lg font-bold tabular-nums text-gray-800">{last ? `${o.currency} ${last.nav.toFixed(2)}` : "—"}</p><p className="text-xs text-gray-500">{last ? fdate(last.date) : ""}</p></Card>
        <Card className="px-4 py-3"><p className="text-xs text-gray-500">Year to date</p><p className="mt-0.5 text-lg font-bold tabular-nums text-gray-800">{pct(ret(ytdBase))}</p></Card>
        <Card className="px-4 py-3"><p className="text-xs text-gray-500">Last 12 months</p><p className="mt-0.5 text-lg font-bold tabular-nums text-gray-800">{pct(ret(yearAgo))}</p></Card>
        <Card className="px-4 py-3"><p className="text-xs text-gray-500">Since {fdate(all[0]?.date)}</p><p className="mt-0.5 text-lg font-bold tabular-nums text-gray-800">{pct(ret(all[0]))}</p></Card>
      </div>
      <Card className="px-5 py-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <ChartLegend items={[{ label: "NAV per unit", color: "#2a7b61" }]} />
          <Segmented value={range} onChange={setRange} options={[{ value: "1y", label: "1Y" }, { value: "3y", label: "3Y" }, { value: "all", label: "All" }]} />
        </div>
        <LineChart dates={hist.map((p) => p.date)} series={[{ key: "nav", label: "NAV / unit", color: "#2a7b61", values: hist.map((p) => p.nav), area: true }]} height={260} format={(n) => n.toFixed(2)} />
        {first && last && <p className="mt-2 text-xs text-gray-500">{fdate(first.date)} – {fdate(last.date)}: {pct(last.nav / first.nav - 1)} total return (net of fees, distributions reinvested). Past performance is not a reliable indicator of future results.</p>}
      </Card>
    </div>
  );
}

function InvestModal({ o, onClose }: { o: Opportunity; onClose: () => void }) {
  const router = useRouter();
  const { investorId, accountId: ctxAccount, isImpersonating, investorName } = usePortalContext();
  const { data: accounts } = useTool<AccountRowLite[]>(investorId ? "list_accounts" : null, { investorId }, { interval: 0 });
  const [accountId, setAccountId] = useState("");
  const [shareClassId, setShareClassId] = useState(o.shareClasses[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const usable = (accounts ?? []).filter((a) => a.status !== "rejected" && a.status !== "inactive");
  useEffect(() => {
    if (accountId || !usable.length) return;
    setAccountId((usable.find((a) => a.id === ctxAccount) ?? usable.find((a) => a.status === "approved") ?? usable[0]).id);
  }, [usable, accountId, ctxAccount]);
  const sc = o.shareClasses.find((c) => c.id === shareClassId);
  const min = Math.max(o.minimumInvestment, sc?.min ?? 0);
  const acc = usable.find((a) => a.id === accountId);
  const start = async () => {
    setBusy(true);
    setErr(null);
    const n = Number(amount.replace(/[\s,]/g, ""));
    const r = await callTool<{ href: string }>("create_subscription_draft", { accountId, opportunityId: o.id, shareClassId, amount: n > 0 ? n : undefined });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    router.push(r.data.href);
  };
  return (
    <Modal open onClose={onClose} title={`${isImpersonating ? "Prepare a subscription" : "Invest"} in ${o.shortName}`}
      footer={
        <>
          <Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button size="sm" variant="primary" onClick={start} busy={busy} disabled={!accountId || !shareClassId}>Start subscription</Button>
        </>
      }
    >
      <div className="space-y-4">
        {accounts && usable.length === 0 ? (
          <Alert tone="amber">
            You need an investment account to invest. <Link href="/accounts/new" className="font-medium underline">Open an investment account</Link>
          </Alert>
        ) : (
          <>
            <Field label="Invest from account">
              <Select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                {usable.map((a) => (
                  <option key={a.id} value={a.id}>{a.name} ({a.number}){a.status !== "approved" ? ` — ${a.status.replace(/_/g, " ")}` : ""}</option>
                ))}
              </Select>
            </Field>
            {acc && acc.status !== "approved" && <Alert tone="amber">This account is not approved yet. You can prepare the subscription now and sign it once the account setup is approved.</Alert>}
            <Field label="Share class">
              <div className="space-y-2">
                {o.shareClasses.map((c) => (
                  <label key={c.id} className={cn("flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2.5 text-[13px]", shareClassId === c.id ? "border-primary-600 bg-primary-100/50" : "border-gray-300 hover:bg-gray-100")}>
                    <input type="radio" name="sc" checked={shareClassId === c.id} onChange={() => setShareClassId(c.id)} className="accent-primary-600" />
                    <span className="flex-1">
                      <span className="block font-medium text-gray-800">{c.name}</span>
                      <span className="block text-xs text-gray-500">{c.currency} · min {ccy(Math.max(c.min, o.minimumInvestment), c.currency)} · {(c.managementFee * 100).toFixed(2)}% p.a.{c.eligibility ? ` · ${c.eligibility}` : ""}</span>
                    </span>
                  </label>
                ))}
              </div>
            </Field>
            <Field label={`Amount (${sc?.currency ?? o.currency})`} hint={`Minimum ${ccy(min, sc?.currency ?? o.currency)}. You can change it in the next step.`}>
              <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={String(min)} />
            </Field>
            <p className="text-xs text-gray-500">
              {isImpersonating ? `You prepare the subscription on behalf of ${investorName}; they review and sign it.` : "Nothing is binding until you sign. You can save and come back at any time."}
            </p>
          </>
        )}
        {err && <Alert>{err}</Alert>}
      </div>
    </Modal>
  );
}
