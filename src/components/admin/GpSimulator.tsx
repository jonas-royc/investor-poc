"use client";

import { ArrowDownLeft, ArrowUpRight, FileBarChart2, Landmark, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { MultiMoney, plural } from "@/components/admin/shared";
import { Alert, DataTable, Field, Input, Modal, Pill, Select, StatusPill, Textarea, fdate, money, pct } from "@/components/ops";
import { Button, Card, SectionTitle, Spinner, callTool, relativeTime, useTool } from "@/components/ui";

interface Queue {
  kyc: { id: string; number: string; name: string; investorId: string; investor: string; status: string; submittedAt?: string; gpStatus?: string; precheckAttention?: number; openChangeRequests: number }[];
  subscriptions: { id: string; investorId: string; investor: string; account: string; accountApproved: boolean; opportunityId: string; opportunity: string; amount: number; currency: string; status: string; gpStatus?: string; signedAt?: string; submittedAt?: string }[];
  redemptions: { id: string; investor: string; opportunity: string; units: number; amount?: number; currency: string; status: string; dealingDate?: string }[];
  openCalls: { id: string; investorId: string; investor: string; opportunity: string; amount: number; currency: string; dueDate?: string; status: string }[];
  funds: { id: string; name: string; shortName: string; structure: "closed_end" | "evergreen"; currency: string; status: string; holders: number; commitment: number; unfunded: number; nav: number; lastCall?: { date: string; number?: number }; lastReport?: string; latestNavPerUnit?: { date: string; nav: number } }[];
  reviewerName: string;
}
interface Exchange {
  id: string;
  kind: string;
  refId: string;
  investorId?: string;
  payloadSummary: string;
  status: string;
  sentAt: string;
  respondedAt?: string;
  response?: string;
  direction: "outbound" | "inbound";
}
type FundAction = { kind: "call" | "distribution" | "report"; fundId: string } | null;

const addDaysIso = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

export function GpSimulator() {
  const { data: q, refresh } = useTool<Queue>("get_gp_simulator_queue", {}, { interval: 10000 });
  const { data: log, refresh: refreshLog } = useTool<Exchange[]>("list_gp_exchanges", { limit: 25 }, { interval: 10000 });
  const [busy, setBusy] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ tone: "green" | "red" | "amber"; text: string } | null>(null);
  const [changes, setChanges] = useState<Queue["kyc"][number] | null>(null);
  const [fundAction, setFundAction] = useState<FundAction>(null);

  const respond = async (key: string, input: Record<string, unknown>, ok: (d: Record<string, unknown>) => string) => {
    setBusy(key);
    setFlash(null);
    const r = await callTool<Record<string, unknown>>("simulate_gp_response", input);
    setBusy(null);
    if (!r.ok) return setFlash({ tone: "red", text: r.error });
    setFlash({ tone: "green", text: ok(r.data) });
    refresh();
    refreshLog();
  };

  if (!q) return <Spinner />;
  return (
    <div className="space-y-6">
      <Alert tone="amber">
        <Landmark size={14} className="mr-1 inline" />
        You are playing the GP ({q.reviewerName}, ROYC fund operations). In production these responses come from the GP over the ROYC exchange; here they let you demo the whole lifecycle — KYC decisions, accepted subscriptions, capital calls, distributions and reports.
      </Alert>
      {flash && <Alert tone={flash.tone}>{flash.text}</Alert>}

      <div className="grid gap-5 xl:grid-cols-2">
        <Card className="p-5">
          <SectionTitle actions={<Pill>{q.kyc.length}</Pill>}>
            <ShieldCheck size={15} className="text-faint" /> KYC packages
          </SectionTitle>
          {q.kyc.length === 0 ? (
            <p className="text-[13px] text-muted">No submitted onboardings waiting for the GP.</p>
          ) : (
            <ul className="divide-y divide-line">
              {q.kyc.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0">
                    <Link href={`/admin/accounts/${a.id}`} className="text-[13px] font-medium text-ink hover:underline">
                      {a.investor}
                    </Link>
                    <p className="text-[12px] text-muted">
                      {a.number} · {a.name} · <StatusPill status={a.status} />
                      {a.precheckAttention ? <span className="ml-1 text-warn">{plural(a.precheckAttention, "pre-check finding")}</span> : null}
                      {a.openChangeRequests ? <span className="ml-1 text-warn">{plural(a.openChangeRequests, "open request")}</span> : null}
                    </p>
                  </div>
                  <div className="flex gap-1">
                    <Button size="xs" variant="primary" disabled={a.status !== "submitted"} busy={busy === `kyc-a-${a.id}`} onClick={() => respond(`kyc-a-${a.id}`, { kind: "kyc", refId: a.id, decision: "approve" }, () => `${a.investor} — ${a.number} approved. The investor is notified and can now invest.`)}>
                      Approve
                    </Button>
                    <Button size="xs" disabled={a.status !== "submitted"} onClick={() => setChanges(a)}>
                      Request changes
                    </Button>
                    <Button size="xs" variant="ghost" disabled={a.status !== "submitted"} busy={busy === `kyc-r-${a.id}`} onClick={() => confirm(`Reject the KYC package of ${a.investor}?`) && respond(`kyc-r-${a.id}`, { kind: "kyc", refId: a.id, decision: "reject", message: "The GP could not accept the KYC package." }, () => `${a.number} rejected.`)}>
                      Reject
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-5">
          <SectionTitle actions={<Pill>{q.subscriptions.length}</Pill>}>
            <ArrowUpRight size={15} className="text-faint" /> Subscriptions
          </SectionTitle>
          {q.subscriptions.length === 0 ? (
            <p className="text-[13px] text-muted">No signed subscriptions waiting. Sign one in the investor portal to see it here.</p>
          ) : (
            <ul className="divide-y divide-line">
              {q.subscriptions.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0">
                    <Link href={`/admin/subscriptions/${s.id}`} className="text-[13px] font-medium text-ink hover:underline">
                      {s.investor} · {s.opportunity} {money(s.amount, s.currency)}
                    </Link>
                    <p className="text-[12px] text-muted">
                      {s.account} · <StatusPill status={s.status} />
                      {!s.accountApproved && <span className="ml-1 text-warn">account not approved yet</span>}
                    </p>
                  </div>
                  <div className="flex gap-1">
                    <Button
                      size="xs"
                      variant="primary"
                      disabled={!s.accountApproved}
                      title={s.accountApproved ? "Accept: creates the holding (and the initial capital call for closed-end funds)" : "Approve the account's KYC first"}
                      busy={busy === `sub-a-${s.id}`}
                      onClick={() =>
                        respond(`sub-a-${s.id}`, { kind: "subscription", refId: s.id, decision: "approve" }, (d) => {
                          const call = d.initialCall as { amount: number; currency: string; dueDate: string } | undefined;
                          return `Accepted — holding created for ${s.investor}${call ? `, initial capital call ${money(call.amount, call.currency)} due ${fdate(call.dueDate)} with a notice` : ""}.`;
                        })
                      }
                    >
                      Accept
                    </Button>
                    <Button size="xs" variant="ghost" busy={busy === `sub-r-${s.id}`} onClick={() => confirm(`Reject ${s.investor}'s subscription?`) && respond(`sub-r-${s.id}`, { kind: "subscription", refId: s.id, decision: "reject", message: "The subscription could not be accepted at this closing." }, () => "Subscription rejected; the investor is notified.")}>
                      Reject
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {q.redemptions.length > 0 && (
          <Card className="p-5">
            <SectionTitle actions={<Pill>{q.redemptions.length}</Pill>}>
              <ArrowDownLeft size={15} className="text-faint" /> Redemptions
            </SectionTitle>
            <ul className="divide-y divide-line">
              {q.redemptions.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div>
                    <p className="text-[13px] font-medium text-ink">
                      {r.investor} · {r.opportunity} · {r.units.toLocaleString("en-US")} units
                    </p>
                    <p className="text-[12px] text-muted">
                      <StatusPill status={r.status} /> {r.dealingDate ? `dealing ${fdate(r.dealingDate)}` : ""}
                    </p>
                  </div>
                  {r.status === "submitted" ? (
                    <Button size="xs" variant="primary" busy={busy === `red-${r.id}`} onClick={() => respond(`red-${r.id}`, { kind: "redemption", refId: r.id, decision: "approve" }, () => "Redemption accepted.")}>
                      Accept
                    </Button>
                  ) : (
                    <Button size="xs" variant="primary" busy={busy === `red-${r.id}`} onClick={() => respond(`red-${r.id}`, { kind: "redemption", refId: r.id, decision: "mark_paid" }, () => "Redemption paid; units reduced.")}>
                      Mark paid
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        )}

        <Card className="p-5">
          <SectionTitle actions={<Pill>{q.openCalls.length}</Pill>}>
            <Landmark size={15} className="text-faint" /> Payments to confirm
          </SectionTitle>
          {q.openCalls.length === 0 ? (
            <p className="text-[13px] text-muted">No open capital calls.</p>
          ) : (
            <ul className="max-h-72 divide-y divide-line overflow-y-auto">
              {q.openCalls.slice(0, 30).map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2 py-2">
                  <span className="min-w-0 text-[13px]">
                    <span className="text-ink">{c.investor}</span> <span className="text-muted">· {c.opportunity} · due {fdate(c.dueDate)}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="tabular-nums text-[13px]">{money(c.amount, c.currency)}</span>
                    <StatusPill status={c.status} />
                    <Button size="xs" busy={busy === `pay-${c.id}`} onClick={() => respond(`pay-${c.id}`, { kind: "payment", refId: c.id, decision: "mark_paid" }, () => `Payment from ${c.investor} received.`)}>
                      Received
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div>
        <SectionTitle>Fund events</SectionTitle>
        <DataTable
          rows={q.funds}
          rowKey={(r) => r.id}
          columns={[
            { key: "n", header: "Fund", cell: (r) => <span><Link href={`/admin/opportunities/${r.id}`} className="font-medium text-ink hover:underline">{r.name}</Link><span className="block text-[12px] text-muted">{r.structure === "evergreen" ? "Evergreen" : "Closed-end"} · {r.currency}</span></span> },
            { key: "h", header: "Holders", align: "right", cell: (r) => r.holders || <span className="text-faint">—</span> },
            { key: "c", header: "Commitment / NAV", align: "right", cell: (r) => (r.holders ? <span>{money(r.structure === "evergreen" ? r.nav : r.commitment, r.currency, { compact: true })}{r.structure === "closed_end" && <span className="block text-[11px] text-muted">{money(r.unfunded, r.currency, { compact: true })} unfunded</span>}</span> : <span className="text-faint">—</span>) },
            { key: "l", header: "Last call", cell: (r) => (r.lastCall ? <span className="text-[12px]">{r.lastCall.number ? `#${r.lastCall.number} · ` : ""}{fdate(r.lastCall.date)}</span> : <span className="text-faint">—</span>) },
            { key: "r", header: "Last report", cell: (r) => <span className="text-[12px]">{r.lastReport ?? "—"}</span> },
            {
              key: "a",
              header: "",
              sortable: false,
              align: "right",
              cell: (r) => (
                <span className="inline-flex gap-1">
                  {r.structure === "closed_end" && (
                    <Button size="xs" disabled={!r.unfunded} onClick={() => setFundAction({ kind: "call", fundId: r.id })}>
                      Capital call
                    </Button>
                  )}
                  <Button size="xs" disabled={!r.holders} onClick={() => setFundAction({ kind: "distribution", fundId: r.id })}>
                    Distribution
                  </Button>
                  <Button size="xs" disabled={!r.holders} onClick={() => setFundAction({ kind: "report", fundId: r.id })}>
                    Report
                  </Button>
                </span>
              ),
            },
          ]}
        />
      </div>

      <Card className="p-5">
        <SectionTitle>GP exchange log</SectionTitle>
        {!log?.length ? (
          <p className="text-[13px] text-muted">Nothing exchanged with the GP yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {log.map((g) => (
              <li key={g.id} className="flex items-start justify-between gap-3 py-2 text-[13px]">
                <span className="min-w-0">
                  <span className="mr-2 text-[11px] font-medium text-muted uppercase">{g.direction === "inbound" ? "from GP" : "to GP"}</span>
                  <span className="text-ink">{g.payloadSummary}</span>
                  {g.response && <span className="block text-[12px] text-muted">{g.response}</span>}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <StatusPill status={g.status} />
                  <span className="text-[11px] text-faint">{relativeTime(g.respondedAt ?? g.sentAt)}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {changes && <ChangesModal acc={changes} onClose={() => setChanges(null)} onDone={(t) => (setFlash({ tone: "green", text: t }), refresh(), refreshLog())} />}
      {fundAction && <FundEventModal action={fundAction} fund={q.funds.find((f) => f.id === fundAction.fundId)!} onClose={() => setFundAction(null)} onDone={(t) => (setFlash({ tone: "green", text: t }), refresh(), refreshLog())} />}
    </div>
  );
}

function ChangesModal({ acc, onClose, onDone }: { acc: Queue["kyc"][number]; onClose: () => void; onDone: (t: string) => void }) {
  const [message, setMessage] = useState("Please upload a proof of address dated within the last three months, and confirm the source of wealth.");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    const r = await callTool("simulate_gp_response", { kind: "kyc", refId: acc.id, decision: "request_changes", message });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    onDone(`Changes requested on ${acc.number}. The investor is asked to update their onboarding.`);
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={`Request changes — ${acc.investor}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" busy={busy} onClick={go} disabled={message.trim().length < 5}>
            Send request
          </Button>
        </>
      }
    >
      {error && <Alert className="mb-3">{error}</Alert>}
      <Field label="What the GP needs">
        <Textarea rows={4} value={message} onChange={(e) => setMessage(e.target.value)} />
      </Field>
    </Modal>
  );
}

function FundEventModal({ action, fund, onClose, onDone }: { action: NonNullable<FundAction>; fund: Queue["funds"][number]; onClose: () => void; onDone: (t: string) => void }) {
  const [pctVal, setPctVal] = useState(action.kind === "call" ? "5" : action.kind === "distribution" ? (fund.structure === "evergreen" ? "1.2" : "4") : "2.0");
  const [date, setDate] = useState(action.kind === "call" ? addDaysIso(14) : addDaysIso(0));
  const [text, setText] = useState("");
  const [period, setPeriod] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const p = Number(pctVal) / 100;
  const estimate = action.kind === "call" ? Math.min(fund.unfunded, fund.commitment * p) : action.kind === "distribution" ? (fund.structure === "evergreen" ? fund.nav : fund.commitment) * p : fund.nav * p;
  const title = action.kind === "call" ? "Issue a capital call" : action.kind === "distribution" ? "Issue a distribution" : "Publish a quarterly report";
  const go = async () => {
    setBusy(true);
    setError(null);
    const r =
      action.kind === "call"
        ? await callTool<{ holders: number; total: number; currency: string; callNumber: number }>("issue_capital_call", { opportunityId: fund.id, pctOfCommitment: p, dueDate: date, purpose: text || undefined })
        : action.kind === "distribution"
          ? await callTool<{ holders: number; total: number; currency: string }>("issue_distribution", { opportunityId: fund.id, pct: p, paymentDate: date, note: text || undefined })
          : await callTool<{ holders: number; period: string }>("publish_quarterly_report", { opportunityId: fund.id, navChangePct: p, period: period || undefined, commentary: text || undefined });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    const d = r.data as { holders: number; total?: number; currency?: string; period?: string; callNumber?: number };
    onDone(
      action.kind === "report"
        ? `${fund.shortName} ${d.period} report published to ${plural(d.holders, "holder")}; NAVs revalued. The Document Explainer summarises the reports for investors.`
        : `${action.kind === "call" ? `Capital call ${d.callNumber ?? ""}` : "Distribution"} for ${fund.shortName}: ${plural(d.holders, "holder")}, ${money(d.total ?? 0, d.currency ?? fund.currency)}. Notices, notifications and emails sent; the Document Explainer explains the notices.`,
    );
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={`${title} — ${fund.name}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" busy={busy} onClick={go} disabled={!(p > 0) && action.kind !== "report"}>
            {action.kind === "report" ? (
              <>
                <FileBarChart2 size={14} /> Publish
              </>
            ) : (
              "Issue"
            )}
          </Button>
        </>
      }
    >
      {error && <Alert className="mb-3">{error}</Alert>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={action.kind === "call" ? "% of commitment" : action.kind === "distribution" ? (fund.structure === "evergreen" ? "% of NAV" : "% of commitment") : "NAV change over the quarter (%)"}>
          <Input type="number" step="0.1" value={pctVal} onChange={(e) => setPctVal(e.target.value)} />
        </Field>
        {action.kind === "report" ? (
          <Field label="Period" hint="Default: last completed quarter">
            <Input value={period} onChange={(e) => setPeriod(e.target.value)} placeholder="2026-Q3" />
          </Field>
        ) : (
          <Field label={action.kind === "call" ? "Due date" : "Payment date"}>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        )}
        <Field label={action.kind === "call" ? "Purpose" : action.kind === "distribution" ? "What is distributed" : "Manager commentary"} className="sm:col-span-2">
          <Textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder={action.kind === "call" ? "To fund the acquisition of Arctic Analytics AS and fund expenses" : action.kind === "distribution" ? "Proceeds from the sale of Baltic Freight Systems" : "Portfolio companies continued to grow revenue…"} />
        </Field>
      </div>
      <p className="mt-3 text-[13px] text-muted">
        {plural(fund.holders, "Nordhavn holder")} ·{" "}
        {action.kind === "report" ? (
          <>NAV {money(fund.nav, fund.currency, { compact: true })} → about {money(fund.nav + estimate, fund.currency, { compact: true })} ({pct(p)})</>
        ) : (
          <>
            about <MultiMoney items={[{ currency: fund.currency, amount: estimate }]} compact={false} /> in total
          </>
        )}
        . Each holder gets a personal PDF{action.kind === "report" ? " report" : " notice"}, a portal notification and an email.
      </p>
    </Modal>
  );
}
