"use client";

import { Ban, ExternalLink, FilePen, Send } from "lucide-react";
import Link from "next/link";
import { use, useState } from "react";
import { InvestorLink, plural } from "@/components/admin/shared";
import { fileUrl } from "@/components/documents/upload";
import { useCopilotContext } from "@/components/portal";
import { ActorChip, Alert, Field, KV, Modal, Pill, StatusPill, Textarea, fdate, money } from "@/components/ops";
import { Button, Card, EmptyState, LinkButton, Page, SectionTitle, Spinner, callTool, relativeTime, useTool } from "@/components/ui";
import type { ActivityEntry, Actor, GpExchange, SubscriptionSteps } from "@/lib/portal/types";
import { SCREENING_INVESTOR_TYPES, SCREENING_JURISDICTIONS, WELL_INFORMED_OPTIONS, sourceOfFundsLabel, type ProfessionalScreeningAnswers } from "@/lib/portal/investor-shared";

interface SubDetail {
  id: string;
  investorId: string;
  investor: string;
  accountId: string;
  account: string;
  amount: number;
  currency: string;
  status: string;
  steps: SubscriptionSteps;
  currentStep?: string;
  signedAt?: string;
  signedBy?: string;
  submittedAt?: string;
  gpStatus?: string;
  gpReference?: string;
  createdBy: Actor;
  createdAt: string;
  updatedAt?: string;
  expiresAt?: string;
  cancelledReason?: string;
  opportunity: { id: string; name: string; shortName: string; structure: string; currency: string; workflowKey: string; status: string } | null;
  shareClass?: { id: string; name: string; currency: string; min?: number };
  gpExchanges: GpExchange[];
  holding?: { id: string; commitment: number; nav: number; currency: string; inceptionDate: string };
  proposal?: { id: string; title: string; status: string };
  documents: { id: string; title: string; fileId: string; category: string; uploadedAt: string }[];
  activity: ActivityEntry[];
}

const STEPS: [string, string][] = [
  ["draft", "Draft"],
  ["awaiting_signature", "Awaiting signature"],
  ["signed", "Signed"],
  ["submitted_to_gp", "Submitted to GP"],
  ["accepted", "Accepted"],
];

const label = (k: string) => k.replace(/([A-Z])/g, " $1").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const show = (v: unknown): string => (v === null || v === undefined || v === "" ? "—" : typeof v === "boolean" ? (v ? "Yes" : "No") : typeof v === "object" ? JSON.stringify(v) : String(v));

const DECLARATION_LABELS: Record<string, string> = {
  detailsConfirmed: "Confirmed the details are correct",
  riskWarningAccepted: "Accepted the risk warning",
  termsAccepted: "Accepted the subscription terms",
  notUsPerson: "Confirmed not a US person",
  documentsRead: "Confirmed reading the fund documents",
};

const maskIban = (iban?: string) => (iban ? `${iban.replace(/\s+/g, "").slice(0, 4)} ···· ${iban.replace(/\s+/g, "").slice(-4)}` : undefined);

/**
 * The wizard answers as labelled, formatted rows: what the Order card already shows (amount, share class, currency)
 * and internal ids are left out; money gets its currency, IBANs are masked, screening answers get their labels.
 */
function answerRows(s: SubDetail, sections: [string, unknown][]): [string, string][] {
  const rows: [string, string][] = [];
  const st = s.steps ?? {};
  const sof = st.sourceOfFunds;
  if (sof?.source) rows.push(["Source of funds", `${sourceOfFundsLabel(sof.source)}${sof.description ? ` — ${sof.description}` : ""}${sof.originCountry ? ` (${sof.originCountry})` : ""}`]);
  const bank = st.bankAccount;
  if (bank && (bank.bankName || bank.iban || bank.bankAccountId)) rows.push(["Paying bank account", [bank.bankName, maskIban(bank.iban), bank.holder].filter(Boolean).join(" · ") || "Selected from the account's bank accounts"]);
  if (st.investmentDetails?.dealingDate) rows.push(["Dealing date", fdate(st.investmentDetails.dealingDate)]);
  const scr = st.professionalScreening as ProfessionalScreeningAnswers | undefined;
  if (scr?.jurisdiction) {
    const type = SCREENING_INVESTOR_TYPES[scr.jurisdiction]?.find((t) => t.value === scr.investorType);
    rows.push(["Screening jurisdiction", SCREENING_JURISDICTIONS.find((j) => j.value === scr.jurisdiction)?.label.split(" (")[0] ?? scr.jurisdiction]);
    if (type) rows.push(["Investor type", type.label]);
    const crit = (scr.criteria ?? []).map((c) => type?.criteria.find((x) => x.value === c)?.label ?? c);
    if (crit.length) rows.push(["Criteria met", crit.join("; ")]);
    if (scr.income) rows.push(["Stated annual income", money(scr.income, "GBP")]);
    if (scr.wellInformed) rows.push(["Well-informed investor basis", WELL_INFORMED_OPTIONS.find((w) => w.value === scr.wellInformed)?.label ?? scr.wellInformed]);
    if (scr.acceptsLossOfProtections !== undefined) rows.push(["Accepts loss of retail protections", scr.acceptsLossOfProtections ? "Yes" : "No"]);
  }
  for (const [k, v] of Object.entries(st.declarations ?? {})) rows.push([DECLARATION_LABELS[k] ?? label(k), v ? "Yes" : "No"]);
  // Any other step data (future steps): humanised, without internal ids.
  const known = new Set(["investmentDetails", "sourceOfFunds", "bankAccount", "professionalScreening", "declarations", "signatories", "documentsAcknowledged"]);
  for (const [k, v] of sections) {
    if (known.has(k)) continue;
    for (const [f, x] of Object.entries(v as Record<string, unknown>)) if (!/Id$/.test(f)) rows.push([`${label(k)}: ${label(f).toLowerCase()}`, typeof x === "number" ? x.toLocaleString("en-US") : show(x)]);
  }
  return rows;
}

export default function SubscriptionDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: s, error, refresh } = useTool<SubDetail>("get_subscription_detail", { subscriptionId: id }, { interval: 15000 });
  const [cancel, setCancel] = useState(false);
  useCopilotContext(s ? { investorId: s.investorId, label: `Subscription: ${s.opportunity?.shortName} ${money(s.amount, s.currency)} for ${s.investor} (${s.id}, ${s.status})` } : null);
  if (error && !s) return <Page><EmptyState icon={FilePen} title="Subscription not found">{error}</EmptyState></Page>;
  if (!s) return <Spinner />;

  const idx = STEPS.findIndex(([k]) => k === s.status);
  const closed = ["cancelled", "rejected", "expired"].includes(s.status);
  const unsigned = s.status === "draft" || s.status === "awaiting_signature";
  const sections = Object.entries(s.steps ?? {}).filter(([, v]) => v && typeof v === "object" && !Array.isArray(v) && Object.keys(v as object).length);
  const signatories = s.steps?.signatories ?? [];
  const acks = s.steps?.documentsAcknowledged ?? [];

  return (
    <Page wide>
      <Link href="/admin/subscriptions" className="text-[13px] text-muted hover:text-ink">
        ← Subscriptions
      </Link>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-gray-800">
              {s.opportunity?.name ?? "Subscription"} · {money(s.amount, s.currency)}
            </h1>
            <StatusPill status={s.status} />
          </div>
          <p className="mt-1 text-sm text-gray-600">
            <InvestorLink id={s.investorId} name={s.investor} /> · {s.account} · started {fdate(s.createdAt)} by <ActorChip actor={s.createdBy} />
          </p>
        </div>
        <div className="flex gap-2">
          {s.opportunity && (
            <LinkButton href={`/admin/opportunities/${s.opportunity.id}`} size="sm">
              Opportunity
            </LinkButton>
          )}
          {s.status === "submitted_to_gp" && (
            <LinkButton href="/admin/settings?tab=gp" size="sm">
              <Send size={13} /> Respond as GP
            </LinkButton>
          )}
          {unsigned && (
            <Button size="sm" variant="danger" onClick={() => setCancel(true)}>
              <Ban size={13} /> Cancel subscription
            </Button>
          )}
        </div>
      </div>

      {closed ? (
        <Alert tone="amber" className="mt-5">
          This subscription was {s.status}
          {s.cancelledReason ? ` — ${s.cancelledReason.replace(/[.\s]+$/, "")}` : ""}.
        </Alert>
      ) : (
        <ol className="mt-6 flex flex-wrap gap-2">
          {STEPS.map(([k, l], n) => (
            <li key={k} className={`flex items-center gap-2 rounded-full border px-3 py-1 text-[12px] ${n < idx ? "border-accent-line bg-accent-soft text-accent" : n === idx ? "border-primary-600 bg-primary-100 font-medium text-primary-700" : "border-line text-muted"}`}>
              <span className="tabular-nums">{n + 1}</span> {l}
            </li>
          ))}
        </ol>
      )}

      <div className="mt-6 grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card className="p-5">
            <SectionTitle>Order</SectionTitle>
            <KV
              items={[
                ["Fund", s.opportunity?.name ?? "—"],
                ["Share class", s.shareClass?.name ?? "—"],
                ["Amount", money(s.amount, s.currency)],
                ["Structure", s.opportunity?.structure === "evergreen" ? "Evergreen (units at NAV)" : "Closed-end (commitment)"],
                ["Workflow", s.opportunity?.workflowKey ?? "—"],
                ["Current step", s.currentStep ? label(s.currentStep) : "—"],
                ["Signed", s.signedAt ? `${fdate(s.signedAt)}${s.signedBy ? ` by ${s.signedBy}` : ""}` : "—"],
                ["Submitted to GP", s.submittedAt ? fdate(s.submittedAt) : "—"],
                ["GP reference", s.gpReference ?? "—"],
                ["Offer expires", s.expiresAt ? fdate(s.expiresAt) : "—"],
              ]}
            />
          </Card>
          {answerRows(s, sections).length > 0 && (
            <Card className="p-5">
              <SectionTitle>Investor's answers</SectionTitle>
              <KV items={answerRows(s, sections)} />
            </Card>
          )}
          {(signatories.length > 0 || acks.length > 0) && (
            <Card className="p-5">
              <SectionTitle>Signatures & acknowledgements</SectionTitle>
              {signatories.length > 0 && (
                <ul className="mb-3 space-y-1.5">
                  {signatories.map((g) => (
                    <li key={g.email} className="flex items-center justify-between text-[13px]">
                      <span>
                        {g.name} <span className="text-muted">· {g.email}</span>
                      </span>
                      {g.signedAt ? <Pill tone="green">signed {fdate(g.signedAt)}</Pill> : <Pill tone="amber">waiting</Pill>}
                    </li>
                  ))}
                </ul>
              )}
              {acks.length > 0 && <p className="text-[13px] text-muted">{plural(acks.length, "document")} acknowledged (last {relativeTime(acks.at(-1)!.at)}).</p>}
            </Card>
          )}
        </div>

        <div className="space-y-5">
          {s.holding && (
            <Card className="border-accent-line p-5">
              <SectionTitle>Holding</SectionTitle>
              <KV
                items={[
                  ["Commitment", money(s.holding.commitment, s.holding.currency)],
                  ["NAV", money(s.holding.nav, s.holding.currency)],
                  ["Since", fdate(s.holding.inceptionDate)],
                ]}
              />
              <Link href={`/admin/investors/${s.investorId}?tab=portfolio`} className="mt-2 inline-block text-[13px] text-accent hover:underline">
                Investor portfolio →
              </Link>
            </Card>
          )}
          {s.proposal && (
            <Card className="p-5">
              <SectionTitle>From proposal</SectionTitle>
              <Link href={`/admin/proposals/${s.proposal.id}`} className="text-[13px] font-medium text-ink hover:underline">
                {s.proposal.title}
              </Link>
              <StatusPill status={s.proposal.status} className="ml-2" />
            </Card>
          )}
          <Card className="p-5">
            <SectionTitle>GP exchange</SectionTitle>
            {s.gpExchanges.length === 0 ? (
              <p className="text-[13px] text-muted">Not sent to the GP yet.</p>
            ) : (
              <ul className="space-y-3">
                {s.gpExchanges.map((g) => (
                  <li key={g.id} className="text-[13px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-ink">{g.payloadSummary}</span>
                      <StatusPill status={g.status} />
                    </div>
                    <p className="text-[12px] text-muted">
                      sent {fdate(g.sentAt)}
                      {g.respondedAt ? ` · answered ${fdate(g.respondedAt)}` : ""}
                      {g.gpReference ? ` · ${g.gpReference}` : ""}
                    </p>
                    {g.response && <p className="mt-1 text-[12px] text-ink-soft">{g.response}</p>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card className="p-5">
            <SectionTitle>Documents</SectionTitle>
            {s.documents.length === 0 ? (
              <p className="text-[13px] text-muted">No documents yet.</p>
            ) : (
              <ul className="space-y-1.5">
                {s.documents.map((d) => (
                  <li key={d.id}>
                    <a href={fileUrl(d.fileId)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[13px] text-accent hover:underline">
                      {d.title} <ExternalLink size={11} />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card className="p-5">
            <SectionTitle>Activity</SectionTitle>
            {s.activity.length === 0 && <p className="text-[13px] text-muted">No activity yet.</p>}
            <ul className="space-y-2.5">
              {[...s.activity].reverse().map((e) => (
                <li key={e.id} className="text-[13px]">
                  <span className="text-ink">{e.text}</span>
                  {e.note && <span className="block text-[12px] text-muted">{e.note}</span>}
                  <span className="mt-0.5 flex items-center gap-2 text-[12px] text-muted">
                    <ActorChip actor={e.actor} /> {relativeTime(e.at)}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
      <CancelModal open={cancel} onClose={() => setCancel(false)} sub={s} onDone={refresh} />
    </Page>
  );
}

function CancelModal({ open, onClose, sub, onDone }: { open: boolean; onClose: () => void; sub: SubDetail; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    const r = await callTool<{ pendingApproval?: boolean; message?: string }>("cancel_unsigned_subscription", { subscriptionId: sub.id, reason, notifyInvestor: notify });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    if (r.data.pendingApproval) return setNote(r.data.message ?? "Waiting for approval.");
    onDone();
    onClose();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Cancel unsigned subscription"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Keep it
          </Button>
          <Button variant="danger" onClick={go} busy={busy} disabled={reason.trim().length < 3 || Boolean(note)}>
            Cancel subscription
          </Button>
        </>
      }
    >
      <p className="mb-3 text-[13px] text-muted">
        {sub.investor}&apos;s {sub.opportunity?.shortName} subscription of {money(sub.amount, sub.currency)} has not been signed. Cancelling withdraws any pending signature request. The reason is shown to the investor.
      </p>
      {error && <Alert className="mb-3">{error}</Alert>}
      {note && <Alert tone="amber" className="mb-3">{note}</Alert>}
      <Field label="Reason">
        <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Replaced by a new subscription with the correct share class" />
      </Field>
      <label className="mt-3 flex items-center gap-2 text-[13px] text-ink-soft">
        <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Notify the investor (platform and email)
      </label>
    </Modal>
  );
}
