"use client";

import { ArrowLeft, Banknote, FileText, Info, LogOut, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { FullPageSpinner, useCopilotContext, usePortalContext } from "@/components/portal";
import { Alert, DataTable, Field, Input, Modal, Progress, Segmented, StatusPill, Textarea, fdate, mult, pct } from "@/components/ops";
import { Button, Card, EmptyState, Page, SectionTitle, callTool, cn, useTool } from "@/components/ui";
import { CashFlowBars, ChartLegend, LineChart } from "@/components/investor/charts";
import { ExplainButton } from "@/components/ai";
import { AssetClassPill, DocumentViewer, FieldRow, GainValue, Kpi, StructurePill, TxnTypePill, ccy, docCategory, fileHref, type DocRow, type HoldingCardData } from "@/components/investor/shared";
import type { Holding, RedemptionRequest, ShareClass, Transaction } from "@/lib/portal/types";

interface HoldingDetail extends Holding {
  gain: number;
  card: HoldingCardData;
  opportunity: { id: string; name: string; shortName: string; structure: string; assetClass: string; manager: string; currency: string; vintage?: number; geography?: string; liquidity: string; dealingFrequency?: string; noticePeriodDays?: number; riskLevel: number; targetReturn: string; navHistory?: { date: string; nav: number }[]; tagline: string } | null;
  shareClass: ShareClass | null;
  account: string;
  valueHistory: { date: string; value: number; paidIn: number; distributed: number }[];
  transactions: Transaction[];
  documents: DocRow[];
  redemptions: (RedemptionRequest & { estimatedValue?: number | null })[];
  subscription: { id: string; amount: number; currency: string; signedAt?: string; submittedAt?: string; gpReference?: string; documents: { id: string; title: string; fileId: string }[] } | null;
}

export default function HoldingPage() {
  const { holdingId } = useParams<{ holdingId: string }>();
  const { investorId } = usePortalContext();
  const { data: h, error, refresh } = useTool<HoldingDetail>("get_holding", { holdingId }, { interval: 30000 });
  const [chart, setChart] = useState<"value" | "flows">("value");
  const [doc, setDoc] = useState<DocRow | null>(null);
  const [redeem, setRedeem] = useState(false);
  useCopilotContext(h ? { investorId, holdingId: h.id, accountId: h.accountId, opportunityId: h.opportunityId, label: `Holding: ${h.opportunity?.name ?? h.opportunityId} (${h.account})` } : null);

  if (error) return <Page><EmptyState icon={Info} title="Investment not found">It may belong to another account or no longer exist. <Link href="/portfolio" className="text-primary-700 hover:underline">Back to portfolio</Link></EmptyState></Page>;
  if (!h) return <FullPageSpinner />;
  const o = h.opportunity;
  const evergreen = o?.structure === "evergreen";
  const c = h.currency;
  const nextCall = h.transactions.filter((t) => t.type === "capital_call" && ["due", "scheduled", "overdue"].includes(t.status)).sort((a, b) => (a.dueDate ?? a.date).localeCompare(b.dueDate ?? b.date))[0];
  const years = new Map<string, { year: string; paidIn: number; received: number }>();
  for (const t of h.transactions.filter((x) => x.status === "paid" || x.status === "settled")) {
    const y = years.get(t.date.slice(0, 4)) ?? { year: t.date.slice(0, 4), paidIn: 0, received: 0 };
    if (t.type === "distribution" || t.type === "redemption") y.received += t.amount;
    else y.paidIn += t.amount;
    years.set(y.year, y);
  }
  const openRedemptions = h.redemptions.filter((r) => r.status === "draft" || r.status === "submitted" || r.status === "accepted");

  return (
    <Page wide>
      <Link href="/portfolio" className="inline-flex items-center gap-1 text-[13px] text-gray-600 hover:text-primary-700">
        <ArrowLeft size={14} /> Portfolio
      </Link>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-gray-800">{o?.name ?? h.opportunityId}</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[13px] text-gray-600">
            {o && <AssetClassPill value={o.assetClass} />}
            {o && <StructurePill value={o.structure} />}
            <span>{h.shareClass?.name}</span>
            <span>· {h.account}</span>
            <span>· since {fdate(h.inceptionDate)}</span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <ExplainButton kind="holding" id={h.id} name={o?.name} label="Explain this investment" context={{ investorId, holdingId: h.id, accountId: h.accountId, label: `Holding: ${o?.name ?? h.opportunityId}` }} />
          {evergreen && (
            <Button size="sm" variant="primary" onClick={() => setRedeem(true)}>
              <LogOut size={14} /> Request redemption
            </Button>
          )}
          {o && (
            <Link href={`/opportunities/${o.id}`} className="inline-flex h-8 items-center rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-primary-600 hover:bg-primary-100">
              Fund details
            </Link>
          )}
        </div>
      </div>

      {nextCall && (
        <Alert tone={nextCall.status === "overdue" ? "red" : "amber"} className="mt-5 flex flex-wrap items-center gap-3">
          <Banknote size={16} className="shrink-0" />
          <span className="flex-1">
            <b>{nextCall.status === "overdue" ? "Overdue capital call" : "Capital call due"}:</b> {ccy(nextCall.amount, nextCall.currency)} {nextCall.status === "overdue" ? "was due" : "due"} {fdate(nextCall.dueDate ?? nextCall.date)} — {nextCall.description}
          </span>
          {nextCall.noticeDocId && (
            <button onClick={() => setDoc(h.documents.find((d) => d.id === nextCall.noticeDocId) ?? null)} className="text-[13px] font-medium underline">
              View notice
            </button>
          )}
          <ExplainButton kind="capital_call" id={nextCall.id} name={`${o?.shortName ?? ""} ${ccy(nextCall.amount, nextCall.currency)} due ${fdate(nextCall.dueDate ?? nextCall.date)}`} label="Explain the call" size="xs" context={{ investorId, holdingId: h.id, transactionId: nextCall.id }} />
        </Alert>
      )}

      <Card className="mt-5 grid grid-cols-2 gap-x-6 gap-y-5 px-6 py-5 md:grid-cols-4 xl:grid-cols-7">
        {evergreen ? (
          <>
            <Kpi label="Invested" value={ccy(h.called, c)} />
            <Kpi label="Units" value={h.units.toLocaleString("en-US", { maximumFractionDigits: 2 })} />
            <Kpi label="NAV / unit" value={h.card.navPerUnit ? `${c} ${h.card.navPerUnit.toFixed(2)}` : "—"} sub={h.card.navPerUnit ? `${h.card.navPerUnit.toFixed(4)} as of ${fdate(h.valuationDate)}` : undefined} />
            <Kpi label="NAV" value={ccy(h.nav, c)} />
            <Kpi label="Income / redemptions" value={ccy(h.distributed, c)} tone="accent" />
            <Kpi label="Gain / (Loss)" value={<GainValue value={h.gain} currency={c} />} />
            <Kpi label="Total return · IRR" value={pct(h.metrics.totalReturn)} sub={`IRR ${pct(h.metrics.irr)}`} />
          </>
        ) : (
          <>
            <Kpi label="Commitment" value={ccy(h.commitment, c)} />
            <div className="min-w-0">
              <Kpi label="Paid-in" value={ccy(h.called, c)} sub={`${pct(h.metrics.calledPct, 0)} called`} />
              <Progress value={h.metrics.calledPct ?? 0} className="mt-1.5" />
            </div>
            <Kpi label="Unfunded" value={ccy(h.unfunded, c)} />
            <Kpi label="Distributions" value={ccy(h.distributed, c)} tone="accent" />
            <Kpi label="NAV" value={ccy(h.nav, c)} sub={`as of ${fdate(h.valuationDate)}`} />
            <Kpi label="Gain / (Loss)" value={<GainValue value={h.gain} currency={c} />} />
            <Kpi label="TVPI · DPI · IRR" value={mult(h.metrics.tvpi)} sub={`DPI ${mult(h.metrics.dpi)} · RVPI ${mult(h.metrics.rvpi)} · IRR ${pct(h.metrics.irr)}`} />
          </>
        )}
      </Card>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <Card className="px-5 py-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <Segmented value={chart} onChange={setChart} options={[{ value: "value", label: "Value" }, { value: "flows", label: "Cash flows" }]} />
              {chart === "value" ? (
                <ChartLegend items={[{ label: "NAV", color: "#2a7b61" }, { label: "Paid-in", color: "#7a8294", dashed: true }, { label: "Distributions", color: "#1f62c0" }]} />
              ) : (
                <ChartLegend items={[{ label: "Received", color: "#2a7b61" }, { label: "Paid in", color: "#7a8294" }]} />
              )}
            </div>
            {chart === "value" ? (
              <LineChart
                dates={h.valueHistory.map((v) => v.date)}
                series={[
                  { key: "v", label: "NAV", color: "#2a7b61", values: h.valueHistory.map((v) => v.value), area: true },
                  { key: "p", label: "Paid-in", color: "#7a8294", values: h.valueHistory.map((v) => v.paidIn), dashed: true },
                  { key: "d", label: "Distributions", color: "#1f62c0", values: h.valueHistory.map((v) => v.distributed) },
                ]}
                height={250}
                format={(n) => ccy(n, c, { compact: true })}
              />
            ) : (
              <CashFlowBars rows={[...years.values()].sort((a, b) => a.year.localeCompare(b.year))} format={(n) => ccy(n, c, { compact: true })} height={250} />
            )}
          </Card>

          {evergreen && o?.navHistory && o.navHistory.length > 1 && (
            <Card className="px-5 py-4">
              <SectionTitle>NAV per unit</SectionTitle>
              <LineChart dates={o.navHistory.map((p) => p.date)} series={[{ key: "nav", label: "NAV / unit", color: "#1f62c0", values: o.navHistory.map((p) => p.nav) }]} height={180} format={(n) => n.toFixed(2)} />
            </Card>
          )}

          <section>
            <SectionTitle>Transactions</SectionTitle>
            <DataTable
              rows={[...h.transactions].reverse()}
              rowKey={(t) => t.id}
              dense
              empty="No transactions yet."
              rowClassName={(t) => (t.status === "overdue" ? "bg-red-100/40" : t.status === "due" || t.status === "scheduled" ? "bg-yellow-50" : undefined)}
              columns={[
                { key: "date", header: "Date", cell: (t) => fdate(t.status === "paid" || t.status === "settled" ? t.date : (t.dueDate ?? t.date)), sortValue: (t) => t.dueDate ?? t.date },
                { key: "type", header: "Type", cell: (t) => <TxnTypePill type={t.type} /> },
                { key: "desc", header: "Description", cell: (t) => <span className="text-gray-600">{t.description}</span>, sortable: false },
                { key: "status", header: "Status", cell: (t) => <StatusPill status={t.status} /> },
                {
                  key: "explain",
                  header: "",
                  sortable: false,
                  cell: (t) => <ExplainButton kind={t.type === "capital_call" ? "capital_call" : t.type === "distribution" ? "distribution" : "transaction"} id={t.id} name={`${o?.shortName ?? ""} ${t.type.replace(/_/g, " ")} ${ccy(t.amount, t.currency)} ${fdate(t.dueDate ?? t.date)}`} size="xs" variant="ghost" context={{ investorId, holdingId: h.id, transactionId: t.id }} />,
                },
                {
                  key: "doc",
                  header: "",
                  cell: (t) => {
                    const d = t.noticeDocId ? h.documents.find((x) => x.id === t.noticeDocId) : undefined;
                    return d ? (
                      <button onClick={() => setDoc(d)} className="inline-flex items-center gap-1 text-xs text-primary-700 hover:underline">
                        <FileText size={12} /> Notice
                      </button>
                    ) : null;
                  },
                },
                { key: "amt", header: "Amount", align: "right", cell: (t) => <span className={cn("font-medium", t.type === "distribution" || t.type === "redemption" ? "text-primary-700" : "text-gray-800")}>{ccy(t.type === "distribution" || t.type === "redemption" ? t.amount : -t.amount, t.currency, { sign: true })}</span> },
              ]}
            />
          </section>
        </div>

        <aside className="space-y-6">
          {evergreen && (
            <Card className="px-5 py-4">
              <SectionTitle actions={<Button size="xs" onClick={() => setRedeem(true)}>New request</Button>}>Redemptions</SectionTitle>
              <p className="mb-3 text-[13px] text-gray-600">
                {o?.liquidity || `${o?.dealingFrequency ?? "Quarterly"} redemptions with ${o?.noticePeriodDays ?? 30} days' notice.`}
              </p>
              {h.redemptions.length === 0 ? (
                <p className="text-[13px] text-gray-500">No redemption requests.</p>
              ) : (
                <ul className="divide-y divide-gray-200">
                  {h.redemptions.map((r) => (
                    <RedemptionRow key={r.id} r={r} currency={c} onChange={refresh} />
                  ))}
                </ul>
              )}
            </Card>
          )}

          <Card className="px-5 py-4">
            <SectionTitle>Documents</SectionTitle>
            {h.documents.length === 0 && !h.subscription?.documents.length ? (
              <p className="text-[13px] text-gray-500">No documents for this investment yet.</p>
            ) : (
              <ul className="-mx-2">
                {h.documents.slice(0, 12).map((d) => (
                  <li key={d.id}>
                    <button onClick={() => setDoc(d)} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left hover:bg-gray-100">
                      <span className={cn("size-1.5 shrink-0 rounded-full", d.read ? "bg-transparent" : "bg-primary-600")} />
                      <span className="min-w-0 flex-1">
                        <span className={cn("block truncate text-[13px]", d.read ? "text-gray-700" : "font-medium text-gray-800")}>{d.title}</span>
                        <span className="block text-xs text-gray-500">{docCategory(d.category)} · {fdate(d.date ?? d.uploadedAt)}</span>
                      </span>
                      {d.hasSummary && <Sparkles size={13} className="shrink-0 text-primary-600" />}
                    </button>
                  </li>
                ))}
                {h.subscription?.documents.map((d) => (
                  <li key={d.id}>
                    <a href={fileHref(d.fileId)} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-md px-2 py-2 text-[13px] text-gray-700 hover:bg-gray-100">
                      <FileText size={13} className="text-gray-500" /> {d.title}
                    </a>
                  </li>
                ))}
              </ul>
            )}
            {h.documents.length > 12 && (
              <Link href={`/documents?fund=${h.opportunityId}`} className="mt-2 inline-block text-[13px] font-medium text-primary-700 hover:underline">
                All {h.documents.length} documents →
              </Link>
            )}
          </Card>

          <Card className="px-5 py-4">
            <SectionTitle>Details</SectionTitle>
            <FieldRow label="Account">{h.account}</FieldRow>
            <FieldRow label="Share class">{h.shareClass?.name ?? h.shareClassId}</FieldRow>
            {h.shareClass && <FieldRow label="Management fee">{(h.shareClass.managementFee * 100).toFixed(2)}% p.a.</FieldRow>}
            <FieldRow label="Manager">{o?.manager}</FieldRow>
            {o?.vintage && <FieldRow label="Vintage">{o.vintage}</FieldRow>}
            {o?.geography && <FieldRow label="Geography">{o.geography}</FieldRow>}
            <FieldRow label="Currency">{c}</FieldRow>
            <FieldRow label="Inception">{fdate(h.inceptionDate)}</FieldRow>
            <FieldRow label="Latest valuation">{fdate(h.valuationDate)}</FieldRow>
            <FieldRow label="Cost basis">{ccy(h.costBasis, c)}</FieldRow>
            {h.subscription && <FieldRow label="Subscription agreement">{h.subscription.signedAt ? `Signed ${fdate(h.subscription.signedAt)}` : "—"}{h.subscription.gpReference ? ` · ${h.subscription.gpReference}` : ""}</FieldRow>}
          </Card>
        </aside>
      </div>

      <DocumentViewer doc={doc} onClose={() => setDoc(null)} onRead={() => refresh()} />
      {redeem && <RedemptionModal h={h} onClose={() => setRedeem(false)} onDone={() => (setRedeem(false), refresh())} pendingUnits={openRedemptions.reduce((a, r) => a + (r.units ?? 0), 0)} />}
    </Page>
  );
}

function RedemptionRow({ r, currency, onChange }: { r: RedemptionRequest & { estimatedValue?: number | null }; currency: string; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const cancel = async () => {
    setBusy(true);
    const res = await callTool("cancel_redemption", { redemptionId: r.id });
    setBusy(false);
    if (!res.ok) return setErr(res.error);
    onChange();
  };
  const submit = async () => {
    setBusy(true);
    const res = await callTool("submit_redemption", { redemptionId: r.id });
    setBusy(false);
    if (!res.ok) return setErr(res.error);
    onChange();
  };
  return (
    <li className="py-2.5 text-[13px]">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-gray-800">{r.units?.toLocaleString("en-US")} units</span>
        <StatusPill status={r.status} />
      </div>
      <p className="text-xs text-gray-500">
        ≈ {ccy(r.estimatedValue ?? r.amount ?? 0, currency)} · dealing {fdate(r.dealingDate)}
        {r.gpReference ? ` · ${r.gpReference}` : ""}
      </p>
      {(r.status === "draft" || r.status === "submitted") && (
        <div className="mt-1.5 flex gap-2">
          {r.status === "draft" && (
            <Button size="xs" variant="primary" onClick={submit} busy={busy}>
              Submit
            </Button>
          )}
          <Button size="xs" variant="ghost" onClick={cancel} busy={busy}>
            <X size={12} /> Cancel request
          </Button>
        </div>
      )}
      {err && <Alert className="mt-1.5">{err}</Alert>}
    </li>
  );
}

function RedemptionModal({ h, onClose, onDone, pendingUnits }: { h: HoldingDetail; onClose: () => void; onDone: () => void; pendingUnits: number }) {
  const nav = h.card.navPerUnit ?? 0;
  const [mode, setMode] = useState<"units" | "amount">("units");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [draft, setDraft] = useState<(RedemptionRequest & { estimatedValue?: number | null }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const available = Math.max(0, h.units - pendingUnits);
  const n = Number(value.replace(/,/g, ""));
  const units = mode === "units" ? n : nav ? n / nav : 0;
  const est = mode === "units" ? n * nav : n;
  const prepare = async () => {
    setErr(null);
    setBusy(true);
    const r = await callTool<RedemptionRequest & { estimatedValue?: number | null }>("create_redemption_draft", { holdingId: h.id, ...(mode === "units" ? { units: n } : { amount: n }), reason: reason || undefined });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    setDraft(r.data);
  };
  const submit = async () => {
    if (!draft) return;
    setBusy(true);
    const r = await callTool<{ pendingApproval?: boolean; message?: string; gpReference?: string }>("submit_redemption", { redemptionId: draft.id });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    setDone(r.data.pendingApproval ? (r.data.message ?? "Waiting for approval.") : `Your request was sent to the fund (reference ${r.data.gpReference}).`);
  };
  return (
    <Modal
      open
      onClose={done ? onDone : onClose}
      title={`Redeem from ${h.opportunity?.shortName ?? "fund"}`}
      footer={
        done ? (
          <Button variant="primary" size="sm" onClick={onDone}>Close</Button>
        ) : draft ? (
          <>
            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>Back</Button>
            <Button size="sm" variant="primary" onClick={submit} busy={busy}>Submit request</Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button size="sm" variant="primary" onClick={prepare} busy={busy} disabled={!(n > 0) || units > available + 0.001}>Review request</Button>
          </>
        )
      }
    >
      {done ? (
        <Alert tone="green">{done}</Alert>
      ) : draft ? (
        <div className="space-y-3 text-sm">
          <p className="text-gray-700">Please review your redemption request:</p>
          <Card className="px-4 py-2">
            <FieldRow label="Units">{draft.units?.toLocaleString("en-US")}</FieldRow>
            <FieldRow label="Estimated value">≈ {ccy(draft.estimatedValue ?? 0, h.currency)}</FieldRow>
            <FieldRow label="Dealing date">{fdate(draft.dealingDate)}</FieldRow>
            <FieldRow label="Paid to">{h.account}</FieldRow>
            {draft.reason && <FieldRow label="Reason">{draft.reason}</FieldRow>}
          </Card>
          <p className="text-xs text-gray-500">The final amount is based on the NAV per unit on the dealing date. The fund may apply a gate if redemption requests exceed its limits.</p>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-gray-600">
            You hold <b>{h.units.toLocaleString("en-US", { maximumFractionDigits: 2 })}</b> units (≈ {ccy(h.nav, h.currency)}). NAV per unit {nav.toFixed(4)}.
            {pendingUnits > 0 && ` ${pendingUnits.toLocaleString("en-US")} units are already in pending requests.`}
          </p>
          <Segmented value={mode} onChange={setMode} options={[{ value: "units", label: "Units" }, { value: "amount", label: `Amount (${h.currency})` }]} />
          <Field label={mode === "units" ? "Units to redeem" : `Amount to redeem (${h.currency})`} hint={n > 0 ? (mode === "units" ? `≈ ${ccy(est, h.currency)}` : `≈ ${units.toLocaleString("en-US", { maximumFractionDigits: 2 })} units`) : `Up to ${available.toLocaleString("en-US", { maximumFractionDigits: 2 })} units`}>
            <Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder={mode === "units" ? "e.g. 500" : "e.g. 25,000"} autoFocus />
          </Field>
          <div className="flex gap-2">
            {[0.25, 0.5, 1].map((f) => (
              <button key={f} onClick={() => (setMode("units"), setValue(String(Math.floor(available * f * 100) / 100)))} className="rounded-full border border-gray-300 px-2.5 py-0.5 text-xs text-gray-700 hover:bg-gray-100">
                {f === 1 ? "All" : `${f * 100}%`}
              </button>
            ))}
          </div>
          <Field label="Reason (optional)">
            <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Liquidity for a property purchase" />
          </Field>
          {units > available + 0.001 && <Alert>That is more than the units available to redeem.</Alert>}
        </div>
      )}
      {err && <Alert className="mt-3">{err}</Alert>}
    </Modal>
  );
}
