"use client";

import { ArrowLeft, Check, CheckCircle2, Clock, ExternalLink, FileSignature, FileText, Info, Landmark, Lock, PenLine, Send, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { FullPageSpinner, useCopilotContext, usePortalContext } from "@/components/portal";
import { Alert, Field, Input, Pill, Select, StatusPill, Textarea, fdate } from "@/components/ops";
import { Button, Card, EmptyState, Page, callTool, cn, relativeTime, useTool } from "@/components/ui";
import { ExplainButton } from "@/components/ai";
import { SuitabilitySlot } from "@/components/investor/ai-slots";
import { FieldRow, RiskDots, ccy, fileHref, type AccountRowLite } from "@/components/investor/shared";
import {
  SCREENING_INVESTOR_TYPES,
  SCREENING_JURISDICTIONS,
  SOURCE_OF_FUNDS_OPTIONS,
  WELL_INFORMED_OPTIONS,
  screeningProblems,
  sourceOfFundsLabel,
  type ProfessionalScreeningAnswers,
  type ScreeningJurisdiction,
  type SubscriptionStepId,
} from "@/lib/portal/investor-shared";
import type { BankAccount, ShareClass, Subscription } from "@/lib/portal/types";

interface SubView extends Omit<Subscription, "currentStep" | "activity"> {
  currentStep: SubscriptionStepId;
  createdByLabel: string;
  preparedOnBehalf: boolean;
  opportunity: { id: string; name: string; shortName: string; manager: string; assetClass: string; structure: string; currency: string; minimumInvestment: number; status: string; workflowKey: "royc" | "isquared-aut"; eligibility: string; riskLevel: number; closingDate?: string; shareClasses: ShareClass[]; liquidity: string; fees: string; dealingFrequency?: string };
  account: { id: string; number: string; name: string; accountType: string; status: string; currency: string; bankAccounts: BankAccount[]; holderNames: string[]; investorCategory?: string; professionalStatus?: string; sourceOfWealth?: string };
  fundDocuments: { id: string; title: string; fileId: string }[];
  signedDocuments: { id: string; title: string; fileId: string; category: string }[];
  sequence: { id: SubscriptionStepId; label: string; complete: boolean; problems: string[] }[];
  readyForSignature: boolean;
  missing: string[];
  warnings: string[];
  canEdit: boolean;
  canSign: boolean;
  gpExchange: { id: string; status: string; gpReference?: string; sentAt?: string; respondedAt?: string; response?: string } | null;
  activity: { id: string; at: string; actor: { name: string; type: string }; text: string; note?: string }[];
}

type Steps = Subscription["steps"];

export default function InvestPage() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <Invest />
    </Suspense>
  );
}

function Invest() {
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const subscriptionId = search.get("subscription");
  if (!subscriptionId) return <StartSubscription opportunityId={id} preselect={search.get("account")} />;
  return <Wizard opportunityId={id} subscriptionId={subscriptionId} />;
}

// ---------------------------------------------------------------------------------------------------------------------
// Start: choose the account (when opened without ?subscription=)
// ---------------------------------------------------------------------------------------------------------------------

function StartSubscription({ opportunityId, preselect }: { opportunityId: string; preselect: string | null }) {
  const router = useRouter();
  const { investorId, accountId: ctxAccount, isImpersonating } = usePortalContext();
  const { data: o, error } = useTool<{ id: string; name: string; shortName: string; status: string; currency: string; minimumInvestment: number; shareClasses: ShareClass[] }>("get_opportunity", { opportunityId }, { interval: 0 });
  const { data: accounts } = useTool<AccountRowLite[]>(investorId ? "list_accounts" : null, { investorId }, { interval: 0 });
  const [accountId, setAccountId] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const usable = (accounts ?? []).filter((a) => a.status !== "rejected" && a.status !== "inactive");
  useEffect(() => {
    if (!accountId && usable.length) setAccountId((usable.find((a) => a.id === preselect || a.number === preselect) ?? usable.find((a) => a.id === ctxAccount) ?? usable.find((a) => a.status === "approved") ?? usable[0]).id);
  }, [usable, accountId, preselect, ctxAccount]);
  if (error) return <Page><EmptyState icon={Info} title="Fund not found"><Link href="/opportunities" className="text-primary-700 hover:underline">Back to opportunities</Link></EmptyState></Page>;
  if (!o || !accounts) return <FullPageSpinner />;
  const start = async () => {
    setBusy(true);
    setErr(null);
    const r = await callTool<{ id: string }>("create_subscription_draft", { accountId, opportunityId: o.id });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    router.replace(`/opportunities/${o.id}/invest?subscription=${r.data.id}`);
  };
  return (
    <Page>
      <BackLink href={`/opportunities/${o.id}`} label={o.name} />
      <h1 className="mt-2 text-gray-800">{isImpersonating ? "Prepare a subscription" : "Invest"} in {o.name}</h1>
      <Card className="mt-6 max-w-xl space-y-4 px-6 py-5">
        {o.status !== "open" ? (
          <Alert tone="amber">{o.status === "upcoming" ? "This fund is not open for subscriptions yet." : "This fund is closed for new subscriptions."}</Alert>
        ) : usable.length === 0 ? (
          <Alert tone="amber">You need an investment account to invest. <Link href="/accounts/new" className="font-medium underline">Open an investment account</Link></Alert>
        ) : (
          <>
            <Field label="Invest from account">
              <Select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                {usable.map((a) => (
                  <option key={a.id} value={a.id}>{a.name} ({a.number}){a.status !== "approved" ? ` — ${a.status.replace(/_/g, " ")}` : ""}</option>
                ))}
              </Select>
            </Field>
            <p className="text-xs text-gray-500">Minimum investment {ccy(o.minimumInvestment, o.currency)}. Nothing is binding until you sign.</p>
            <Button variant="primary" onClick={start} busy={busy} disabled={!accountId}>Start subscription</Button>
          </>
        )}
        {err && <Alert>{err}</Alert>}
      </Card>
    </Page>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Wizard
// ---------------------------------------------------------------------------------------------------------------------

function Wizard({ opportunityId, subscriptionId }: { opportunityId: string; subscriptionId: string }) {
  const { investorId, isImpersonating, investorName } = usePortalContext();
  const { data: sub, error, refresh } = useTool<SubView>("get_subscription", { subscriptionId }, { interval: 0 });
  const [step, setStep] = useState<SubscriptionStepId | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [draft, setDraft] = useState<Steps>({});
  useCopilotContext(sub ? { investorId, subscriptionId: sub.id, opportunityId: sub.opportunityId, accountId: sub.accountId, label: `Subscription to ${sub.opportunity.name} (${sub.status.replace(/_/g, " ")})` } : null);
  useEffect(() => {
    if (sub && !step) setStep(sub.currentStep);
  }, [sub, step]);
  const version = sub ? `${sub.id}:${sub.updatedAt ?? sub.createdAt}:${sub.status}` : "";
  const [draftVersion, setDraftVersion] = useState("");
  useEffect(() => {
    if (!sub) return;
    setDraft(structuredClone(sub.steps));
    setDraftVersion(version);
  }, [version]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <Page><EmptyState icon={Info} title="Subscription not found">It may have been cancelled or belong to another account. <Link href="/opportunities?tab=subscriptions" className="text-primary-700 hover:underline">My subscriptions</Link></EmptyState></Page>;
  if (!sub || !step || !draftVersion) return <FullPageSpinner />;
  if (sub.opportunityId !== opportunityId) return <Page><EmptyState icon={Info} title="Subscription not found">This subscription belongs to another fund. <Link href={`/opportunities/${sub.opportunityId}/invest?subscription=${sub.id}`} className="text-primary-700 hover:underline">Open it</Link></EmptyState></Page>;

  const o = sub.opportunity;
  const done = !sub.canEdit;
  const seq = sub.sequence;
  const idx = seq.findIndex((s) => s.id === step);
  const cur = seq[idx] ?? seq[0];
  const nextStep = seq[idx + 1]?.id;
  const prevStep = seq[idx - 1]?.id;
  const patch = (p: Partial<Steps>) => setDraft((d) => ({ ...d, ...p }));

  /** Saves the answers of the current step; moves to `to` on success. */
  const save = async (to?: SubscriptionStepId, extra: Record<string, unknown> = {}) => {
    setBusy(true);
    setErr(null);
    const steps = stepPayload(cur.id, draft, o.workflowKey);
    const r = await callTool("update_subscription", { subscriptionId: sub.id, steps, currentStep: to ?? cur.id, ...extra });
    setBusy(false);
    if (!r.ok) {
      setErr(r.error);
      return false;
    }
    await refresh();
    if (to) {
      setStep(to);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
    return true;
  };

  if (done) return <Completed sub={sub} />;

  return (
    <Page wide>
      <BackLink href={`/opportunities/${o.id}`} label={o.name} />
      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-gray-800">Subscription · {o.name}</h1>
          <p className="mt-1 text-sm text-gray-600">
            {sub.account.name} ({sub.account.number}) · <StatusPill status={sub.status} /> · {sub.preparedOnBehalf ? `Prepared by ${sub.createdByLabel}` : `Started ${fdate(sub.createdAt)}`}
          </p>
        </div>
        <ExplainButton kind="subscription" id={sub.id} name={o.name} label="Explain this step" context={{ investorId, subscriptionId: sub.id, label: `Subscription wizard, step: ${cur.label}` }} />
      </div>

      <div className="mt-4 space-y-2">
        {sub.preparedOnBehalf && !isImpersonating && <Alert tone="green">Your advisor {sub.createdBy.name} prepared this subscription for you. Please review every step and sign when you are happy with it.</Alert>}
        {isImpersonating && <Alert tone="amber">You are preparing this subscription on behalf of {investorName}. When it is complete, send it to them for signature (or sign on their behalf if they have instructed you to).</Alert>}
        {sub.warnings.map((w) => (
          <Alert key={w} tone="amber">{w}</Alert>
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)] xl:grid-cols-[220px_minmax(0,1fr)_300px]">
        <nav className="lg:sticky lg:top-4 lg:self-start">
          <ol className="space-y-1">
            {seq.map((s, k) => {
              const active = s.id === step;
              return (
                <li key={s.id}>
                  <button
                    onClick={() => setStep(s.id)}
                    className={cn("flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px]", active ? "bg-primary-100 font-medium text-primary-700" : "text-gray-700 hover:bg-gray-100")}
                  >
                    <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold", s.complete && s.id !== "signature" ? "border-primary-600 bg-primary-600 text-white" : active ? "border-primary-600 text-primary-700" : "border-gray-300 text-gray-500")}>
                      {s.complete && s.id !== "signature" ? <Check size={13} /> : k + 1}
                    </span>
                    {s.label}
                  </button>
                </li>
              );
            })}
          </ol>
          <p className="mt-3 px-2.5 text-[11px] leading-4 text-gray-500">Your answers are saved as you go. You can leave and continue later from Opportunities → My subscriptions.</p>
        </nav>

        <Card className="min-w-0 px-6 py-5">
          <h2 className="text-lg font-bold text-gray-800">{cur.label}</h2>
          <div className="mt-4" key={draftVersion}>
            {cur.id === "professional-screening" && <ScreeningStep value={(draft.professionalScreening ?? {}) as ProfessionalScreeningAnswers} onChange={(v) => patch({ professionalScreening: v as Record<string, unknown> })} professionalOnly={o.eligibility === "professional"} />}
            {cur.id === "investment-details" && <DetailsStep sub={sub} draft={draft} patch={patch} />}
            {cur.id === "source-of-funds" && <SourceOfFunds draft={draft} patch={patch} royc={false} />}
            {cur.id === "bank-account" && <BankStep sub={sub} draft={draft} patch={patch} />}
            {cur.id === "fund-documents" && <DocumentsStep sub={sub} draft={draft} patch={patch} />}
            {cur.id === "subscription-summary" && <SummaryStep sub={sub} draft={draft} patch={patch} goTo={setStep} />}
            {cur.id === "signature" && <SignatureStep sub={sub} onSigned={refresh} goTo={setStep} />}
          </div>

          {cur.id !== "signature" && (
            <>
              {liveProblems(cur.id, sub, draft).length > 0 && (
                <ul className="mt-5 space-y-1 rounded-md bg-gray-100 px-4 py-3 text-[13px] text-gray-600">
                  {liveProblems(cur.id, sub, draft).map((p) => (
                    <li key={p} className="flex gap-2"><span className="text-amber-600">•</span>{p}</li>
                  ))}
                </ul>
              )}
              {err && <Alert className="mt-4">{err}</Alert>}
              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 pt-4">
                <div>{prevStep && <Button variant="ghost" onClick={() => save(prevStep)} disabled={busy}>Back</Button>}</div>
                <div className="flex flex-wrap gap-2">
                  <Button onClick={() => save()} busy={busy}>Save</Button>
                  {cur.id === "subscription-summary" && isImpersonating && sub.status === "draft" && (
                    <Button onClick={() => save(undefined, { submitForSignature: true })} disabled={busy} title="Validates all steps and asks the investor to sign">
                      <Send size={14} /> Send to investor for signature
                    </Button>
                  )}
                  {nextStep && (
                    <Button variant="primary" onClick={() => save(nextStep)} disabled={busy}>
                      {nextStep === "signature" ? "Continue to signature" : "Save and continue"}
                    </Button>
                  )}
                </div>
              </div>
            </>
          )}
        </Card>

        <aside className="space-y-4 lg:col-span-2 xl:col-span-1">
          <OrderSummary sub={sub} />
          <SuitabilitySlot opportunityId={o.id} name={o.name} investorId={investorId} investorName={investorName ?? undefined} compact />
        </aside>
      </div>
    </Page>
  );
}

function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1 text-[13px] text-gray-600 hover:text-primary-700">
      <ArrowLeft size={14} /> {label}
    </Link>
  );
}

/** The part of the local draft that belongs to a step (what update_subscription receives). */
function stepPayload(id: SubscriptionStepId, d: Steps, wf: "royc" | "isquared-aut"): Record<string, unknown> {
  const sof = d.sourceOfFunds ? { source: d.sourceOfFunds.source, description: d.sourceOfFunds.description, originCountry: d.sourceOfFunds.originCountry } : undefined;
  const bank = d.bankAccount?.bankAccountId ? { bankAccountId: d.bankAccount.bankAccountId } : undefined;
  const details = d.investmentDetails ? { amount: d.investmentDetails.amount, shareClassId: d.investmentDetails.shareClassId } : undefined;
  switch (id) {
    case "professional-screening":
      return { professionalScreening: d.professionalScreening ?? {} };
    case "investment-details":
      return wf === "royc" ? { investmentDetails: details, sourceOfFunds: sof, bankAccount: bank } : { investmentDetails: details };
    case "source-of-funds":
      return { sourceOfFunds: sof };
    case "bank-account":
      return { bankAccount: bank };
    case "fund-documents":
      return { acknowledgeDocumentIds: (d.documentsAcknowledged ?? []).map((a) => a.documentId) };
    case "subscription-summary":
      return { declarations: d.declarations ?? {}, ...(wf === "royc" && d.documentsAcknowledged?.length ? { acknowledgeDocumentIds: d.documentsAcknowledged.map((a) => a.documentId) } : {}) };
    default:
      return {};
  }
}

/** Problems of the current step from the local (unsaved) answers, mirroring the server's checks. */
function liveProblems(id: SubscriptionStepId, sub: SubView, d: Steps): string[] {
  const o = sub.opportunity;
  const royc = o.workflowKey === "royc";
  const out: string[] = [];
  const sofProblems = () => {
    const p: string[] = [];
    if (!d.sourceOfFunds?.source) p.push("Choose the source of the funds");
    else if (d.sourceOfFunds.source === "other" && !d.sourceOfFunds.description?.trim()) p.push("Describe the source of the funds");
    else if (royc && (d.sourceOfFunds.description ?? "").trim().length < 10) p.push("Explain the source of funds in a sentence (at least 10 characters)");
    return p;
  };
  const bankProblems = () => (sub.account.bankAccounts.some((b) => b.id === d.bankAccount?.bankAccountId) ? [] : [sub.account.bankAccounts.length ? "Choose the bank account" : "Add a bank account under Settings → Bank accounts first"]);
  if (id === "professional-screening") return screeningProblems(d.professionalScreening as ProfessionalScreeningAnswers, o.eligibility === "professional");
  if (id === "investment-details") {
    const sc = o.shareClasses.find((c) => c.id === d.investmentDetails?.shareClassId);
    const amount = d.investmentDetails?.amount ?? 0;
    const min = Math.max(o.minimumInvestment, sc?.min ?? 0);
    if (!sc) out.push("Choose a share class");
    if (!(amount > 0)) out.push("Enter the amount you want to invest");
    else if (amount < min) out.push(`The minimum investment is ${ccy(min, sc?.currency ?? o.currency)}`);
    if (!royc && amount > 0 && !Number.isInteger(amount)) out.push("Enter a whole amount");
    if (royc) out.push(...sofProblems(), ...bankProblems());
    return out;
  }
  if (id === "source-of-funds") return sofProblems();
  if (id === "bank-account") return bankProblems();
  if (id === "fund-documents") {
    const missing = sub.fundDocuments.filter((f) => !(d.documentsAcknowledged ?? []).some((a) => a.documentId === f.id)).length;
    return missing ? [`Confirm you have read all fund documents (${missing} not yet acknowledged)`] : [];
  }
  if (id === "subscription-summary") {
    const decl = d.declarations ?? {};
    if (royc && sub.fundDocuments.some((f) => !(d.documentsAcknowledged ?? []).some((a) => a.documentId === f.id))) out.push("Confirm that you have read and understood all fund documentation");
    if (!decl.detailsConfirmed) out.push("Confirm that the details above are correct");
    if (!decl.riskWarningAccepted) out.push("Accept the risk warning");
    return out;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------------------------------------------------

function Choice({ checked, onChange, type = "radio", children, sub }: { checked: boolean; onChange: () => void; type?: "radio" | "checkbox"; children: ReactNode; sub?: ReactNode }) {
  return (
    <label className={cn("flex cursor-pointer items-start gap-3 rounded-md border px-3.5 py-2.5 text-[13px] leading-5", checked ? "border-primary-600 bg-primary-100/50" : "border-gray-300 hover:bg-gray-100")}>
      <input type={type} checked={checked} onChange={onChange} className="mt-0.5 accent-primary-600" />
      <span className="flex-1">
        <span className="block text-gray-800">{children}</span>
        {sub && <span className="block text-xs text-gray-500">{sub}</span>}
      </span>
    </label>
  );
}

function ScreeningStep({ value, onChange, professionalOnly }: { value: ProfessionalScreeningAnswers; onChange: (v: ProfessionalScreeningAnswers) => void; professionalOnly: boolean }) {
  const types = value.jurisdiction ? SCREENING_INVESTOR_TYPES[value.jurisdiction] : [];
  const type = types.find((t) => t.value === value.investorType);
  const set = (p: Partial<ProfessionalScreeningAnswers>) => onChange({ ...value, ...p });
  return (
    <div className="space-y-5">
      <p className="text-[13px] leading-5 text-gray-600">
        The fund manager must confirm that you may invest in this fund. {professionalOnly ? "This fund is offered to professional investors only. " : ""}Answer the questions below truthfully — they become part of your subscription agreement.
      </p>
      <Field label="Where are you resident (or incorporated)?">
        <div className="space-y-2">
          {SCREENING_JURISDICTIONS.map((j) => (
            <Choice key={j.value} checked={value.jurisdiction === j.value} onChange={() => set({ jurisdiction: j.value as ScreeningJurisdiction, investorType: SCREENING_INVESTOR_TYPES[j.value].length === 1 ? SCREENING_INVESTOR_TYPES[j.value][0].value : undefined, criteria: [] })}>
              {j.label}
            </Choice>
          ))}
        </div>
      </Field>
      {value.jurisdiction && (
        <Field label="Country">
          <Input value={value.country ?? ""} onChange={(e) => set({ country: e.target.value })} placeholder="e.g. Sweden" className="max-w-xs" />
        </Field>
      )}
      {types.length > 1 && (
        <Field label="Investor type">
          <div className="space-y-2">
            {types.map((t) => (
              <Choice key={t.value} checked={value.investorType === t.value} onChange={() => set({ investorType: t.value, criteria: [] })}>{t.label}</Choice>
            ))}
          </div>
        </Field>
      )}
      {type && (
        <Field label={`${type.label}: ${type.minCriteria > 1 ? `choose at least ${type.minCriteria}` : "choose at least one"}`}>
          <div className="space-y-2">
            {type.criteria.map((c) => {
              const on = (value.criteria ?? []).includes(c.value);
              return (
                <Choice key={c.value} type="checkbox" checked={on} onChange={() => set({ criteria: on ? (value.criteria ?? []).filter((x) => x !== c.value) : [...(value.criteria ?? []), c.value] })}>
                  {c.label}
                </Choice>
              );
            })}
          </div>
        </Field>
      )}
      {type?.value === "uk-hnw" && (value.criteria ?? []).includes("uk-income") && (
        <Field label="Annual income last financial year (GBP)">
          <Input inputMode="numeric" value={value.income ?? ""} onChange={(e) => set({ income: Number(e.target.value.replace(/\D/g, "")) || undefined })} className="max-w-xs" />
        </Field>
      )}
      {value.jurisdiction === "other" && <Alert tone="amber">Investors from other countries cannot qualify as professional investors through this screening.{professionalOnly ? " This fund is for professional investors only — please contact your advisor." : ""}</Alert>}
      {value.jurisdiction && (
        <Field label="Well-informed investor (Luxembourg RAIF / SIF)">
          <div className="space-y-2">
            {WELL_INFORMED_OPTIONS.map((w) => (
              <Choice key={w.value} checked={value.wellInformed === w.value} onChange={() => set({ wellInformed: w.value })}>{w.label}</Choice>
            ))}
          </div>
        </Field>
      )}
      {value.jurisdiction && (
        <Choice type="checkbox" checked={Boolean(value.acceptsLossOfProtections)} onChange={() => set({ acceptsLossOfProtections: !value.acceptsLossOfProtections })}>
          I understand that as a professional investor I may lose some of the protections that apply to retail investors (for example information requirements and suitability assessments).
        </Choice>
      )}
    </div>
  );
}

function DetailsStep({ sub, draft, patch }: { sub: SubView; draft: Steps; patch: (p: Partial<Steps>) => void }) {
  const o = sub.opportunity;
  const d = draft.investmentDetails ?? {};
  const sc = o.shareClasses.find((c) => c.id === d.shareClassId);
  const [text, setText] = useState(d.amount ? String(d.amount) : "");
  const min = Math.max(o.minimumInvestment, sc?.min ?? 0);
  const royc = o.workflowKey === "royc";
  return (
    <div className="space-y-5">
      <Field label="Share class">
        <div className="space-y-2">
          {o.shareClasses.map((c) => (
            <Choice key={c.id} checked={d.shareClassId === c.id} onChange={() => patch({ investmentDetails: { ...d, shareClassId: c.id, currency: c.currency } })} sub={`${c.currency} · minimum ${ccy(Math.max(c.min, o.minimumInvestment), c.currency)} · management fee ${(c.managementFee * 100).toFixed(2)}% p.a.${c.subscriptionFee ? ` · subscription fee ${(c.subscriptionFee * 100).toFixed(2)}%` : ""}${c.eligibility ? ` · ${c.eligibility}` : ""}`}>
              <b>{c.name}</b>
            </Choice>
          ))}
        </div>
      </Field>
      <Field label={`Subscription amount (${sc?.currency ?? o.currency})`} hint={`Minimum ${ccy(min, sc?.currency ?? o.currency)}${o.structure === "evergreen" ? `. Units are issued at the NAV of the next dealing date (${o.dealingFrequency ?? "monthly"}).` : ". Closed-end: this is your commitment; the fund calls it in instalments over the investment period."}`}>
        <div className="relative max-w-xs">
          <Input
            inputMode="decimal"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              const n = Number(e.target.value.replace(/[\s,]/g, ""));
              patch({ investmentDetails: { ...d, amount: Number.isFinite(n) && n > 0 ? n : undefined } });
            }}
            placeholder={String(min)}
            className="pr-14"
          />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-500">{sc?.currency ?? o.currency}</span>
        </div>
      </Field>
      {d.amount && sc ? (
        <p className="text-[13px] text-gray-600">
          {ccy(d.amount, sc.currency)}
          {sc.subscriptionFee ? ` + subscription fee ${ccy(d.amount * sc.subscriptionFee, sc.currency)}` : ""} · annual management fee ≈ {ccy(d.amount * sc.managementFee, sc.currency)}
        </p>
      ) : null}
      {royc && (
        <>
          <div className="border-t border-gray-200 pt-5"><SourceOfFunds draft={draft} patch={patch} royc /></div>
          <div className="border-t border-gray-200 pt-5"><BankStep sub={sub} draft={draft} patch={patch} /></div>
        </>
      )}
    </div>
  );
}

function SourceOfFunds({ draft, patch, royc }: { draft: Steps; patch: (p: Partial<Steps>) => void; royc: boolean }) {
  const s = draft.sourceOfFunds ?? {};
  const set = (p: Partial<NonNullable<Steps["sourceOfFunds"]>>) => patch({ sourceOfFunds: { ...s, ...p } });
  return (
    <div className="space-y-4">
      {royc && <p className="text-sm font-bold text-gray-800">Source of funds</p>}
      <p className="text-[13px] text-gray-600">Where does the money for this investment come from? Anti-money-laundering rules require the fund manager to know.</p>
      <Field label="Source of funds">
        <Select value={s.source ?? ""} onChange={(e) => set({ source: e.target.value || undefined })} className="max-w-sm">
          <option value="">Choose…</option>
          {s.source && !SOURCE_OF_FUNDS_OPTIONS.some((x) => x.value === s.source) && <option value={s.source}>{s.source}</option>}
          {SOURCE_OF_FUNDS_OPTIONS.map((x) => (
            <option key={x.value} value={x.value}>{x.label}</option>
          ))}
        </Select>
      </Field>
      <Field label={royc || s.source === "other" ? "Explanation" : "Explanation (optional)"} hint={royc ? "A sentence, e.g. “Savings from salary held at Nordhavn Private Bank”." : undefined}>
        <Textarea rows={2} value={s.description ?? ""} onChange={(e) => set({ description: e.target.value })} />
      </Field>
      <Field label="Country the funds originate from">
        <Input value={s.originCountry ?? ""} onChange={(e) => set({ originCountry: e.target.value })} className="max-w-xs" />
      </Field>
    </div>
  );
}

function BankStep({ sub, draft, patch }: { sub: SubView; draft: Steps; patch: (p: Partial<Steps>) => void }) {
  const banks = sub.account.bankAccounts;
  return (
    <div className="space-y-3">
      {sub.opportunity.workflowKey === "royc" && <p className="text-sm font-bold text-gray-800">Bank account</p>}
      <p className="text-[13px] text-gray-600">The investment is paid from this account, and distributions and redemptions are paid back to it. It must be in the name of the account holder.</p>
      {banks.length === 0 ? (
        <Alert tone="amber">There is no bank account on {sub.account.number}. <Link href={`/settings/accounts/${sub.account.id}?tab=bank`} className="font-medium underline">Add a bank account</Link> and come back.</Alert>
      ) : (
        <div className="space-y-2">
          {banks.map((b) => (
            <Choice key={b.id} checked={draft.bankAccount?.bankAccountId === b.id} onChange={() => patch({ bankAccount: { bankAccountId: b.id, iban: b.iban, bankName: b.bankName, holder: b.holder } })} sub={`${b.iban}${b.bic ? ` · ${b.bic}` : ""} · ${b.holder}`}>
              <span className="flex items-center gap-2"><Landmark size={14} className="text-gray-500" /><b>{b.bankName}</b> · {b.currency}{b.primary && <Pill tone="green">Primary</Pill>}</span>
            </Choice>
          ))}
          <Link href={`/settings/accounts/${sub.account.id}?tab=bank`} className="inline-block text-[13px] font-medium text-primary-700 hover:underline">Manage bank accounts</Link>
        </div>
      )}
    </div>
  );
}

function DocList({ sub, draft, patch }: { sub: SubView; draft: Steps; patch: (p: Partial<Steps>) => void }) {
  const acked = (id: string) => (draft.documentsAcknowledged ?? []).some((a) => a.documentId === id);
  const toggle = (id: string) =>
    patch({ documentsAcknowledged: acked(id) ? (draft.documentsAcknowledged ?? []).filter((a) => a.documentId !== id) : [...(draft.documentsAcknowledged ?? []), { documentId: id, at: new Date().toISOString() }] });
  return (
    <div className="space-y-2">
      {sub.fundDocuments.map((d) => (
        <div key={d.id} className={cn("flex items-center gap-3 rounded-md border px-3.5 py-2.5 text-[13px]", acked(d.id) ? "border-primary-300 bg-primary-100/40" : "border-gray-300")}>
          <input type="checkbox" checked={acked(d.id)} onChange={() => toggle(d.id)} className="accent-primary-600" aria-label={`I have read ${d.title}`} />
          <FileText size={15} className="shrink-0 text-gray-500" />
          <span className="flex-1 text-gray-800">{d.title}</span>
          <a href={fileHref(d.fileId)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-primary-700 hover:underline">Read <ExternalLink size={12} /></a>
        </div>
      ))}
    </div>
  );
}

function DocumentsStep({ sub, draft, patch }: { sub: SubView; draft: Steps; patch: (p: Partial<Steps>) => void }) {
  if (!sub.fundDocuments.length) return <p className="text-[13px] text-gray-600">This fund has no documents to acknowledge.</p>;
  return (
    <div className="space-y-4">
      <p className="text-[13px] text-gray-600">Please read the fund documents and confirm each one. They describe the fund's strategy, risks, fees and your rights as an investor.</p>
      <DocList sub={sub} draft={draft} patch={patch} />
      <button onClick={() => patch({ documentsAcknowledged: sub.fundDocuments.map((d) => ({ documentId: d.id, at: new Date().toISOString() })) })} className="text-[13px] font-medium text-primary-700 hover:underline">
        I have read all documents
      </button>
    </div>
  );
}

function SummaryStep({ sub, draft, patch, goTo }: { sub: SubView; draft: Steps; patch: (p: Partial<Steps>) => void; goTo: (s: SubscriptionStepId) => void }) {
  const o = sub.opportunity;
  const royc = o.workflowKey === "royc";
  const sc = o.shareClasses.find((c) => c.id === (draft.investmentDetails?.shareClassId ?? sub.shareClassId));
  const amount = draft.investmentDetails?.amount ?? sub.amount;
  const bank = sub.account.bankAccounts.find((b) => b.id === draft.bankAccount?.bankAccountId);
  const decl = draft.declarations ?? {};
  const setDecl = (k: string) => patch({ declarations: { ...decl, [k]: !decl[k] } });
  const scr = draft.professionalScreening as ProfessionalScreeningAnswers | undefined;
  const Edit = ({ to }: { to: SubscriptionStepId }) => <button onClick={() => goTo(to)} className="ml-2 text-xs font-medium text-primary-700 hover:underline">Edit</button>;
  return (
    <div className="space-y-5">
      <div className="rounded-md border border-gray-300 px-4 py-1">
        <FieldRow label="Fund">{o.name}</FieldRow>
        <FieldRow label="Subscriber">{sub.account.name} ({sub.account.number})</FieldRow>
        <FieldRow label="Share class">{sc?.name ?? "—"}<Edit to="investment-details" /></FieldRow>
        <FieldRow label="Amount"><b>{amount ? ccy(amount, sc?.currency ?? sub.currency) : "—"}</b><Edit to="investment-details" /></FieldRow>
        <FieldRow label="Management fee">{sc ? `${(sc.managementFee * 100).toFixed(2)}% p.a.` : "—"}</FieldRow>
        <FieldRow label="Source of funds">{sourceOfFundsLabel(draft.sourceOfFunds?.source)}{draft.sourceOfFunds?.description ? ` — ${draft.sourceOfFunds.description}` : ""}<Edit to={royc ? "investment-details" : "source-of-funds"} /></FieldRow>
        <FieldRow label="Bank account">{bank ? `${bank.bankName} · ${bank.iban}` : "—"}<Edit to={royc ? "investment-details" : "bank-account"} /></FieldRow>
        {!royc && <FieldRow label="Professional screening">{scr?.jurisdiction ? `${SCREENING_JURISDICTIONS.find((j) => j.value === scr.jurisdiction)?.label.split(" (")[0]} · ${SCREENING_INVESTOR_TYPES[scr.jurisdiction].find((t) => t.value === scr.investorType)?.label ?? "—"}` : "—"}<Edit to="professional-screening" /></FieldRow>}
        {!royc && <FieldRow label="Fund documents">{(draft.documentsAcknowledged ?? []).length} of {sub.fundDocuments.length} acknowledged<Edit to="fund-documents" /></FieldRow>}
        <FieldRow label="Signatories">{(draft.signatories ?? []).map((s) => s.name).join(", ") || "—"}</FieldRow>
      </div>
      {royc && sub.fundDocuments.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-bold text-gray-800">Fund documentation</p>
          <DocList sub={sub} draft={draft} patch={patch} />
        </div>
      )}
      <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-[13px] leading-5 text-gray-700">
        <p className="font-medium text-gray-800">Risk warning</p>
        <p className="mt-1">This is an investment in an unlisted fund. You may lose all or part of the capital invested. {o.structure === "evergreen" ? `Redemptions are limited (${o.liquidity.toLowerCase()}) and may be gated or suspended.` : "Your capital is committed for the life of the fund (typically 10+ years) and cannot normally be withdrawn; capital calls must be paid when due."} Risk indicator {o.riskLevel} of 7.</p>
      </div>
      <div className="space-y-2">
        <Choice type="checkbox" checked={Boolean(decl.detailsConfirmed)} onChange={() => setDecl("detailsConfirmed")}>I confirm that the details above are correct and complete.</Choice>
        <Choice type="checkbox" checked={Boolean(decl.riskWarningAccepted)} onChange={() => setDecl("riskWarningAccepted")}>I have read and understood the risk warning and the fees of this investment.</Choice>
      </div>
    </div>
  );
}

function SignatureStep({ sub, onSigned, goTo }: { sub: SubView; onSigned: () => void; goTo: (s: SubscriptionStepId) => void }) {
  const { isImpersonating, investorName, me } = usePortalContext();
  const [name, setName] = useState("");
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const expected = sub.steps.signatories?.[0]?.name;
  const firstOpen = sub.sequence.find((s) => !s.complete && s.id !== "signature");
  if (!sub.readyForSignature)
    return (
      <div className="space-y-3">
        <p className="text-[13px] text-gray-600">Complete these steps before signing:</p>
        <ul className="space-y-1 text-[13px] text-gray-700">
          {sub.missing.map((m) => (
            <li key={m} className="flex gap-2"><span className="text-amber-600">•</span>{m}</li>
          ))}
        </ul>
        {firstOpen && <Button variant="primary" onClick={() => goTo(firstOpen.id)}>Go to {firstOpen.label}</Button>}
      </div>
    );
  if (!sub.canSign)
    return (
      <div className="flex gap-3 rounded-md bg-gray-100 px-4 py-4 text-[13px] text-gray-700">
        <Lock size={18} className="shrink-0 text-gray-500" />
        <div>
          <p className="font-medium text-gray-800">Ready — signing opens soon</p>
          <p className="mt-1">{sub.account.status !== "approved" ? `The account ${sub.account.number} must be approved before you can sign (it is ${sub.account.status.replace(/_/g, " ")}). We will notify you.` : `${sub.opportunity.name} is not open for subscriptions.`}</p>
          {sub.account.status !== "approved" && <Link href={`/settings/accounts/${sub.account.id}`} className="mt-2 inline-block font-medium text-primary-700 hover:underline">View account status</Link>}
        </div>
      </div>
    );
  const sign = async () => {
    setBusy(true);
    setErr(null);
    const r = await callTool("sign_subscription", { subscriptionId: sub.id, signatureName: name.trim(), acceptTerms: true });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    if (r.pendingApproval) return setPending(true);
    onSigned();
  };
  if (pending) return <Alert tone="green">The signature waits for confirmation under <Link href="/confirmations" className="font-medium underline">Confirmations</Link>.</Alert>;
  return (
    <div className="space-y-5">
      <p className="text-[13px] leading-5 text-gray-600">
        Sign the subscription agreement electronically by typing your full name. By signing you subscribe for {ccy(sub.amount, sub.currency)} in {sub.opportunity.name}. The signed agreement is sent to {sub.opportunity.manager} and a copy is stored under Documents.
      </p>
      {isImpersonating && <Alert tone="amber">You are signing on behalf of {investorName}. This is recorded as an advisor signature on the investor's behalf — only do this with the investor's explicit instruction. Otherwise use “Send to investor for signature” on the summary step.</Alert>}
      <Field label="Full name" hint={expected ? `Signatory: ${expected}` : undefined}>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={expected ?? me?.name ?? "Your full name"} className="max-w-sm" autoComplete="name" />
      </Field>
      <div className="max-w-md rounded-md border border-dashed border-gray-400 bg-gray-100/60 px-5 pt-6 pb-3">
        <p className={cn("min-h-[44px] text-[30px] leading-[44px] text-gray-800", !name && "text-gray-400")} style={{ fontFamily: "'Brush Script MT', 'Segoe Script', 'Snell Roundhand', cursive" }}>
          {name || "Signature"}
        </p>
        <div className="mt-1 flex justify-between border-t border-gray-400 pt-1 text-[11px] text-gray-500">
          <span>Signature</span>
          <span>{new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</span>
        </div>
      </div>
      <Choice type="checkbox" checked={accept} onChange={() => setAccept(!accept)}>
        I agree to sign electronically and to be bound by the subscription agreement and the fund documents, and I confirm that the information provided is true and complete.
      </Choice>
      {err && <Alert>{err}</Alert>}
      <div className="flex items-center gap-3">
        <Button variant="primary" onClick={sign} busy={busy} disabled={name.trim().length < 2 || !accept}>
          <FileSignature size={15} /> Sign and submit
        </Button>
        <span className="flex items-center gap-1 text-xs text-gray-500"><ShieldCheck size={13} /> Simulated e-signature (demo)</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Side summary + completed state
// ---------------------------------------------------------------------------------------------------------------------

function OrderSummary({ sub }: { sub: SubView }) {
  const o = sub.opportunity;
  const sc = o.shareClasses.find((c) => c.id === sub.shareClassId);
  return (
    <Card className="px-4 py-3.5">
      <p className="text-sm font-bold text-gray-800">Your order</p>
      <div className="mt-2 text-[13px]">
        <FieldRow label="Fund">{o.shortName}</FieldRow>
        <FieldRow label="Share class">{sc?.name ?? "—"}</FieldRow>
        <FieldRow label="Amount"><b>{sub.amount ? ccy(sub.amount, sub.currency) : "—"}</b></FieldRow>
        <FieldRow label="Account">{sub.account.number}</FieldRow>
        <FieldRow label="Risk"><RiskDots level={o.riskLevel} /></FieldRow>
        {sub.expiresAt && <FieldRow label="Sign before">{fdate(sub.expiresAt)}</FieldRow>}
      </div>
      {sub.activity.length > 0 && (
        <div className="mt-3 border-t border-gray-200 pt-2.5">
          <p className="text-xs font-medium text-gray-500">History</p>
          <ul className="mt-1.5 space-y-1.5">
            {sub.activity.slice(0, 5).map((a) => (
              <li key={a.id} className="text-[12px] leading-4 text-gray-600">
                <span className="text-gray-800">{a.text}</span> · {a.actor.name} · {relativeTime(a.at)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

function Completed({ sub }: { sub: SubView }) {
  const router = useRouter();
  const o = sub.opportunity;
  const ok = ["signed", "submitted_to_gp", "accepted"].includes(sub.status);
  const steps = useMemo(
    () => [
      { label: "Signed", done: Boolean(sub.signedAt), at: sub.signedAt },
      { label: `Submitted to ${o.manager}`, done: ["submitted_to_gp", "accepted"].includes(sub.status), at: sub.submittedAt },
      { label: o.structure === "evergreen" ? "Units issued at the next dealing date" : "Accepted at the next closing", done: sub.status === "accepted", at: sub.gpExchange?.respondedAt },
    ],
    [sub, o],
  );
  return (
    <Page>
      <BackLink href={`/opportunities/${o.id}`} label={o.name} />
      <Card className="mt-4 px-8 py-7">
        <div className="flex items-start gap-4">
          <span className={cn("flex size-12 shrink-0 items-center justify-center rounded-full", ok ? "bg-primary-100 text-primary-700" : "bg-gray-200 text-gray-600")}>
            {ok ? <CheckCircle2 size={26} /> : <Info size={26} />}
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="text-gray-800">{ok ? "Subscription submitted" : `Subscription ${sub.status.replace(/_/g, " ")}`}</h1>
            <p className="mt-1 text-sm text-gray-600">
              {ccy(sub.amount, sub.currency)} in {o.name} from {sub.account.name} ({sub.account.number})
              {sub.gpReference ? ` · reference ${sub.gpReference}` : ""}
            </p>
            {ok && (
              <ol className="mt-5 space-y-3">
                {steps.map((s) => (
                  <li key={s.label} className="flex items-center gap-3 text-[13px]">
                    <span className={cn("flex size-6 items-center justify-center rounded-full", s.done ? "bg-primary-600 text-white" : "border border-gray-300 text-gray-400")}>{s.done ? <Check size={13} /> : <Clock size={12} />}</span>
                    <span className={s.done ? "text-gray-800" : "text-gray-500"}>{s.label}</span>
                    {s.done && s.at && <span className="text-xs text-gray-500">{fdate(s.at)}</span>}
                  </li>
                ))}
              </ol>
            )}
            {sub.status === "rejected" && sub.gpExchange?.response && <Alert className="mt-4">The fund manager responded: {sub.gpExchange.response}</Alert>}
            {sub.signedDocuments.length > 0 && (
              <div className="mt-5">
                <p className="text-xs font-medium text-gray-500">Documents</p>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {sub.signedDocuments.map((d) => (
                    <a key={d.id} href={fileHref(d.fileId)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-md border border-gray-300 px-3 py-1.5 text-[13px] font-medium text-primary-700 hover:bg-primary-100">
                      <FileText size={14} /> {d.title}
                    </a>
                  ))}
                </div>
              </div>
            )}
            <p className="mt-5 text-[13px] text-gray-600">
              {ok ? (o.structure === "evergreen" ? "Please transfer the amount to the fund's subscription account before the dealing cut-off; payment instructions follow by message. The investment appears in your portfolio once the units are issued." : "The fund manager reviews your subscription. When it is accepted you receive a confirmation and the first capital call notice; the investment then appears in your portfolio.") : ""}
            </p>
            <div className="mt-6 flex flex-wrap gap-2">
              <Button variant="primary" onClick={() => router.push("/portfolio")}>Go to portfolio</Button>
              <Link href="/opportunities?tab=subscriptions" className="inline-flex h-9 items-center rounded-md border border-gray-300 px-4 text-sm font-medium text-primary-700 hover:bg-primary-100">My subscriptions</Link>
              <Link href="/messages?new=1" className="inline-flex h-9 items-center rounded-md px-4 text-sm font-medium text-gray-700 hover:bg-gray-100">Message your advisor</Link>
            </div>
          </div>
        </div>
      </Card>
    </Page>
  );
}
