"use client";

import { AlertTriangle, ArrowLeft, ArrowRight, Check, CheckCircle2, ChevronRight, Circle, ClipboardCheck, FileSearch, Info, Lock, Pencil, Send, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Alert, Progress, StatusPill, fdate } from "@/components/ops";
import { Button, Card, EmptyState, Spinner, callTool, cn, relativeTime, useTool } from "@/components/ui";
import { displayValue, fieldVisible, isEmpty, stepSpec, validateStepValues, type FieldSpec, type StepSpec, type Values } from "@/lib/portal/workflows/index";
import { FieldInput, FieldLabel } from "./FieldInput";
import { RequirementList, SourceModal, SuggestionChip, sourceOf, typeLabel, type SourceRef } from "./shared";
import type { OnboardingView, PrefillView, SuggestionRow, WizardLinks } from "./types";

/**
 * The generic onboarding wizard: every step of every workflow (ROYC, iSquared AUT) is rendered from its field specs.
 * Used in the investor portal (/accounts/<id>/onboarding/<step>) and the admin console
 * (/admin/accounts/<id>/onboarding/<step>, advisors fill in on the investor's behalf). Navigation follows
 * completeness: the rail shows check marks, Continue goes to the first incomplete step.
 */
export function OnboardingWizard({ accountId, stepId, links, mode }: { accountId: string; stepId: string; links: WizardLinks; mode: "investor" | "admin" }) {
  const router = useRouter();
  const { data: v, error, refresh, setData } = useTool<OnboardingView>("get_onboarding", { accountId }, { interval: 0 });
  const reading = v?.prefill && (v.prefill.status === "queued" || v.prefill.status === "reading");
  const { data: pf, refresh: refreshPf } = useTool<PrefillView>(v?.prefill ? "get_prefill" : null, { accountId }, { interval: reading ? 5000 : 0 });
  useEffect(() => {
    if (reading) {
      const t = setInterval(refresh, 6000);
      return () => clearInterval(t);
    }
  }, [reading]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <EmptyState icon={Info} title="Account not found">It may belong to another investor, or the link is out of date.</EmptyState>;
  if (!v) return <Spinner />;
  const spec = stepSpec(v.account.workflowKey, stepId);
  const inPath = v.evaluation.sequence.includes(stepId);
  return (
    <div className="space-y-5">
      <WizardHeader v={v} links={links} mode={mode} />
      <Banners v={v} pf={pf} links={links} mode={mode} />
      <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        <StepRail v={v} current={stepId} links={links} />
        <div className="min-w-0">
          {!spec || !inPath ? (
            <Card className="p-6">
              <EmptyState icon={Info} title="This step is not part of this account’s onboarding">
                The steps depend on the account type and your answers.{" "}
                <Link className="text-primary-700 hover:underline" href={links.step(v.evaluation.nextStepId)}>
                  Continue where you left off
                </Link>
              </EmptyState>
            </Card>
          ) : spec.kind === "summary" ? (
            <SummaryStep
              key={stepId}
              v={v}
              spec={spec}
              links={links}
              mode={mode}
              onDone={(next) => {
                refresh();
                if (next) router.push(next);
              }}
            />
          ) : (
            <StepForm
              key={`${stepId}:${v.onboarding.updatedAt ?? ""}`}
              v={v}
              spec={spec}
              suggestions={(pf?.suggestions ?? []).filter((s) => s.stepId === stepId)}
              links={links}
              onSaved={(nv, next) => {
                if (nv) setData(nv);
                refresh();
                refreshPf();
                if (next) router.push(next);
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function WizardHeader({ v, links, mode }: { v: OnboardingView; links: WizardLinks; mode: "investor" | "admin" }) {
  const ev = v.evaluation;
  return (
    <div>
      <Link href={mode === "admin" ? links.account : links.account} className="inline-flex items-center gap-1 text-[13px] text-gray-600 hover:text-primary-700">
        <ArrowLeft size={14} /> {mode === "admin" ? `${v.account.name} (${v.account.number})` : "Account overview"}
      </Link>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-gray-800">{mode === "admin" ? "Onboarding" : v.account.status === "approved" ? v.account.name : "Open your account"}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-600">
            <span>{v.account.name}</span>·<span>{v.account.number}</span>·<span>{typeLabel(v.account.accountType, v.account.entityType)}</span>·<span title={v.account.workflow.description}>{v.account.workflow.name} workflow</span>
            <StatusPill status={v.account.status} />
            {mode === "admin" && <span className="text-gray-500">· for {v.account.investor}</span>}
          </p>
        </div>
        <div className="w-56">
          <div className="flex justify-between text-xs text-gray-600">
            <span>
              {ev.completed} of {ev.total} steps
            </span>
            {v.onboarding.updatedAt && <span>saved {relativeTime(v.onboarding.updatedAt)}</span>}
          </div>
          <Progress value={ev.completion} className="mt-1.5" />
        </div>
      </div>
    </div>
  );
}

function Banners({ v, pf, links, mode }: { v: OnboardingView; pf?: PrefillView; links: WizardLinks; mode: "investor" | "admin" }) {
  const open = v.changeRequests.filter((c) => !c.resolvedAt);
  const pending = pf?.counts.pending ?? v.prefill?.pending ?? 0;
  const reading = v.prefill && (v.prefill.status === "queued" || v.prefill.status === "reading");
  return (
    <div className="space-y-3">
      {open.map((c) => (
        <div key={c.id} className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-amber-900">
            <AlertTriangle size={15} /> Changes requested by {c.by} · {fdate(c.at)}
          </p>
          <p className="mt-1 whitespace-pre-line text-sm text-gray-800">{c.message}</p>
          {!!c.fields?.length && (
            <p className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
              {[...new Set(c.fields.map((f) => f.split(".")[0]))].map((s) => (
                <Link key={s} href={links.step(s)} className="rounded border border-amber-300 bg-white px-1.5 py-0.5 text-amber-900 hover:border-amber-500">
                  {stepSpec(v.account.workflowKey, s)?.title ?? s} <ChevronRight size={10} className="inline" />
                </Link>
              ))}
            </p>
          )}
        </div>
      ))}
      {v.account.status === "submitted" && (
        <Alert tone="amber">
          <Lock size={14} className="mr-1 inline" /> Submitted {v.onboarding.submittedAt ? fdate(v.onboarding.submittedAt) : ""} — {v.account.workflow.gp} is reviewing the KYC package{v.gp?.status === "acknowledged" ? " (received and in review)" : ""}. {mode === "admin" ? "Advisors can still correct answers before the GP decides." : "The answers are locked while they review; we will notify you."}
        </Alert>
      )}
      {v.account.status === "approved" && (
        <Alert tone="green">
          <CheckCircle2 size={14} className="mr-1 inline" /> Approved {v.onboarding.decidedAt ? fdate(v.onboarding.decidedAt) : ""}
          {v.onboarding.gpReference ? ` · reference ${v.onboarding.gpReference}` : ""}
          {v.account.kycExpiresAt ? ` · KYC valid until ${fdate(v.account.kycExpiresAt)}` : ""}. The answers below are read-only.
        </Alert>
      )}
      {v.account.status === "rejected" && <Alert>The fund administrator did not approve this account. {mode === "investor" ? "Your advisor will contact you." : ""}</Alert>}
      {v.canEdit && reading && (
        <div className="flex items-center gap-3 rounded-lg border border-primary-300 bg-primary-100/60 px-4 py-3 text-sm text-primary-800">
          <Sparkles size={16} className="shrink-0 animate-pulse" /> Reading your documents… suggested answers appear on the steps as soon as they are ready.
          <Link href={links.prefill} className="ml-auto shrink-0 font-medium hover:underline">
            Follow progress
          </Link>
        </div>
      )}
      {v.canEdit && !reading && pending > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-primary-300 bg-primary-100/60 px-4 py-3 text-sm text-primary-800">
          <Sparkles size={16} className="shrink-0" />
          <span>
            <strong>{pending} suggested answer{pending === 1 ? "" : "s"}</strong> from {mode === "admin" ? "the investor’s" : "your"} documents{pf?.counts.conflicts ? `, ${pf.counts.conflicts} differing from what is saved` : ""}. They are filled in on each step — check them and save.
          </span>
          <Link href={links.prefill} className="ml-auto shrink-0 font-medium hover:underline">
            Review all
          </Link>
        </div>
      )}
      {v.canEdit && !v.prefill && v.evaluation.completed < v.evaluation.total - 1 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-gray-400 bg-white px-4 py-3 text-sm text-gray-700">
          <FileSearch size={16} className="shrink-0 text-primary-700" />
          <span>Save time: upload {v.account.accountType === "entity" ? "the register extract, shareholder register and W-8BEN-E" : "your passport, a proof of address and a bank statement"} and we fill in the answers for you to check.</span>
          <Link href={links.prefill} className="ml-auto shrink-0 font-medium text-primary-700 hover:underline">
            Prefill from documents
          </Link>
        </div>
      )}
    </div>
  );
}

function StepRail({ v, current, links }: { v: OnboardingView; current: string; links: WizardLinks }) {
  const groups: { group: string; steps: OnboardingView["evaluation"]["steps"] }[] = [];
  for (const s of v.evaluation.steps) {
    const g = groups.find((x) => x.group === s.group);
    if (g) g.steps.push(s);
    else groups.push({ group: s.group, steps: [s] });
  }
  return (
    <nav className="h-fit rounded-lg border border-gray-300 bg-white p-3 lg:sticky lg:top-4">
      {groups.map((g) => (
        <div key={g.group} className="mb-2 last:mb-0">
          <p className="px-2 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-gray-500">{g.group}</p>
          {g.steps.map((s) => {
            const on = s.id === current;
            return (
              <Link key={s.id} href={links.step(s.id)} title={s.conditional} className={cn("flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] transition-colors", on ? "bg-primary-100 font-semibold text-primary-800" : "text-gray-700 hover:bg-gray-100")}>
                {s.changeRequested ? (
                  <AlertTriangle size={15} className="shrink-0 text-amber-600" />
                ) : s.complete ? (
                  <span className="inline-flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-full bg-primary-600 text-white">
                    <Check size={10} strokeWidth={3} />
                  </span>
                ) : s.started ? (
                  <span className="inline-flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-full border-2 border-primary-600">
                    <span className="h-1.5 w-1.5 rounded-full bg-primary-600" />
                  </span>
                ) : (
                  <Circle size={15} className="shrink-0 text-gray-300" />
                )}
                <span className="min-w-0 flex-1 truncate">{s.title}</span>
                {s.conditional && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-gray-300" title={s.conditional} />}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// A form step
// ---------------------------------------------------------------------------------------------------------------

function initialValues(saved: Values, suggestions: SuggestionRow[]): { values: Values; prefilled: Set<string> } {
  const values: Values = Object.fromEntries(Object.entries(saved).filter(([k]) => !k.startsWith("_")));
  const prefilled = new Set<string>();
  for (const s of suggestions) {
    if (s.status !== "suggested") continue;
    if (isEmpty(values[s.field])) {
      values[s.field] = s.value;
      prefilled.add(s.field);
    }
  }
  return { values, prefilled };
}

function StepForm({ v, spec, suggestions, links, onSaved }: { v: OnboardingView; spec: StepSpec; suggestions: SuggestionRow[]; links: WizardLinks; onSaved: (v: OnboardingView | null, next?: string) => void }) {
  const saved = v.stepData[spec.id] ?? {};
  const init = useMemo(() => initialValues(saved, suggestions), [spec.id, suggestions.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const [values, setValues] = useState<Values>(init.values);
  const [prefilled, setPrefilled] = useState<Set<string>>(init.prefilled);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [source, setSource] = useState<SourceRef | null>(null);
  useEffect(() => {
    // Suggestions that arrive while the step is open fill empty fields (unless the user started typing).
    if (touched) return;
    setValues(init.values);
    setPrefilled(init.prefilled);
  }, [init]); // eslint-disable-line react-hooks/exhaustive-deps

  const ctx = { workflowKey: v.account.workflowKey, accountType: v.account.accountType, entityType: v.account.entityType as never };
  const state = v.evaluation.steps.find((s) => s.id === spec.id);
  const check = validateStepValues(spec, values, ctx);
  const issueOf = (key: string) => check.issues.find((i) => i.field === key || i.field.startsWith(`${key}.`))?.message;
  const fields = spec.fields.filter((f) => fieldVisible(f, values, ctx));
  const idx = v.evaluation.sequence.indexOf(spec.id);
  const prev = idx > 0 ? v.evaluation.sequence[idx - 1] : null;
  const crs = v.changeRequests.filter((c) => !c.resolvedAt && c.fields?.some((f) => f === spec.id || f.startsWith(`${spec.id}.`)));
  const reqs = v.documents.requirements.filter((r) => (spec.documents ?? []).includes(r.kind) && (r.needed || r.documents.length || r.level !== "optional"));
  const editable = v.canEdit;

  const set = (key: string, val: unknown) => {
    setTouched(true);
    setValues((x) => ({ ...x, [key]: val }));
    if (prefilled.has(key)) setPrefilled((p) => new Set([...p].filter((k) => k !== key)));
  };

  const save = async (continueOn: boolean) => {
    setBusy(continueOn ? "continue" : "draft");
    setErr(null);
    const clean = Object.fromEntries(fields.map((f) => [f.key, isEmpty(values[f.key]) ? null : values[f.key]]));
    const r = await callTool<{ complete: boolean; nextStepId: string; missing: string[]; issues: { field: string; message: string }[] }>("save_onboarding_step", { accountId: v.account.id, stepId: spec.id, values: clean, replace: true, draft: !continueOn });
    setBusy(null);
    if (!r.ok) return setErr(r.error);
    setTouched(false);
    if (continueOn && !r.data.complete) {
      setErr(`Please complete the highlighted fields (${r.data.missing.length + r.data.issues.length} to fix).`);
      return onSaved(null);
    }
    onSaved(null, continueOn ? links.step(r.data.nextStepId === spec.id ? (v.evaluation.sequence[idx + 1] ?? spec.id) : r.data.nextStepId) : undefined);
  };

  const dismiss = async (s: SuggestionRow) => {
    setBusy(`d:${s.key}`);
    await callTool("dismiss_prefill_suggestion", { accountId: v.account.id, key: s.key });
    setBusy(null);
    if (prefilled.has(s.field)) set(s.field, saved[s.field]);
    onSaved(null);
  };

  const showErrors = touched || state?.started;
  return (
    <Card className="overflow-hidden">
      <div className="border-b border-gray-200 px-6 py-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
              Step {idx + 1} of {v.evaluation.total} · {spec.group}
            </p>
            <h2 className="mt-1 text-lg font-bold text-gray-800">{spec.title}</h2>
            {spec.description && <p className="mt-1 max-w-2xl text-sm text-gray-600">{spec.description}</p>}
          </div>
          {state?.complete && !touched && (
            <span className="inline-flex items-center gap-1 rounded bg-primary-100 px-2 py-0.5 text-xs font-medium text-primary-800">
              <CheckCircle2 size={12} /> Complete
            </span>
          )}
        </div>
        {state?.conditional && <p className="mt-2 text-xs text-gray-500">Why this step: {state.conditional}</p>}
        {crs.map((c) => (
          <p key={c.id} className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <AlertTriangle size={13} className="mr-1 inline" /> {c.by}: {c.message}
          </p>
        ))}
      </div>
      <div className="grid gap-x-5 gap-y-5 px-6 py-6 sm:grid-cols-2">
        {fields.map((f) => {
          const sg = suggestions.find((s) => s.field === f.key && s.status !== "dismissed");
          const issue = showErrors ? issueOf(f.key) : undefined;
          const wide = !f.half || f.type === "list" || f.type === "textarea" || f.type === "radio" || f.type === "checkboxes" || f.type === "confirm";
          return (
            <div key={f.key} className={cn(wide && "sm:col-span-2")}>
              {f.type !== "confirm" && <FieldLabel field={f} />}
              <FieldInput field={f} value={values[f.key]} onChange={(x) => set(f.key, x)} disabled={!editable} invalid={!!issue} />
              {f.hint && <p className="mt-1 text-xs leading-4 text-gray-500">{f.hint}</p>}
              {issue && <p className="mt-1 text-xs font-medium text-red-700">{issue}</p>}
              {sg && (sg.status === "suggested" || (sg.status === "applied" && sameish(values[f.key], sg.value))) && (
                <SuggestionChip
                  s={sg}
                  applied={sg.status === "applied" || (!prefilled.has(f.key) && !sg.conflict && sameish(values[f.key], sg.value))}
                  busy={busy === `d:${sg.key}`}
                  onView={() => setSource(sourceOf(sg))}
                  onUse={editable && sg.conflict ? () => set(f.key, sg.value) : undefined}
                  onDismiss={editable && sg.status === "suggested" ? () => dismiss(sg) : undefined}
                />
              )}
            </div>
          );
        })}
      </div>
      {reqs.length > 0 && (
        <div className="border-t border-gray-200 px-6 py-5">
          <p className="mb-1 text-sm font-semibold text-gray-800">Documents for this step</p>
          <RequirementList accountId={v.account.id} requirements={reqs} canUpload={editable} onChanged={() => onSaved(null)} compact />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t border-gray-200 bg-gray-50 px-6 py-4">
        {prev ? (
          <Link href={links.step(prev)} className="inline-flex items-center gap-1 text-sm text-gray-600 hover:text-gray-800">
            <ArrowLeft size={14} /> Back
          </Link>
        ) : (
          <span />
        )}
        <div className="ml-auto flex items-center gap-2">
          {err && <span className="text-sm text-red-700">{err}</span>}
          {editable ? (
            <>
              <Button variant="secondary" busy={busy === "draft"} disabled={!!busy} onClick={() => save(false)}>
                Save draft
              </Button>
              <Button variant="primary" busy={busy === "continue"} disabled={!!busy} onClick={() => save(true)}>
                Save and continue <ArrowRight size={14} />
              </Button>
            </>
          ) : (
            idx + 1 < v.evaluation.sequence.length && (
              <Link href={links.step(v.evaluation.sequence[idx + 1])} className="inline-flex items-center gap-1 text-sm font-medium text-primary-700 hover:underline">
                Next step <ArrowRight size={14} />
              </Link>
            )
          )}
        </div>
      </div>
      <SourceModal source={source} onClose={() => setSource(null)} />
    </Card>
  );
}

const sameish = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ---------------------------------------------------------------------------------------------------------------
// Summary: review, declarations, submit
// ---------------------------------------------------------------------------------------------------------------

export function answerRows(v: OnboardingView, spec: StepSpec): { f: FieldSpec; text: string }[] {
  const values = v.stepData[spec.id] ?? {};
  const ctx = { workflowKey: v.account.workflowKey, accountType: v.account.accountType, entityType: v.account.entityType as never };
  return spec.fields.filter((f) => fieldVisible(f, values, ctx) && !isEmpty(values[f.key]) && f.type !== "confirm").map((f) => ({ f, text: displayValue(f, values[f.key]) }));
}

function SummaryStep({ v, spec, links, mode, onDone }: { v: OnboardingView; spec: StepSpec; links: WizardLinks; mode: "investor" | "admin"; onDone: (next?: string) => void }) {
  const saved = v.stepData[spec.id] ?? {};
  const [values, setValues] = useState<Values>(Object.fromEntries(Object.entries(saved).filter(([k]) => !k.startsWith("_"))));
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const forms = v.evaluation.steps.filter((s) => s.kind !== "summary");
  const editable = v.canEdit;
  const declared = spec.fields.every((f) => !f.required || values[f.key] === true);
  const others = v.submitBlockers.filter((b) => !b.startsWith("Confirm the declarations"));
  const resubmit = v.account.status === "changes_requested";

  const submit = async () => {
    setErr(null);
    setMsg(null);
    setBusy("submit");
    const s = await callTool("save_onboarding_step", { accountId: v.account.id, stepId: spec.id, values, replace: true });
    if (!s.ok) {
      setBusy(null);
      return setErr(s.error);
    }
    const r = await callTool<{ status: string; missingDocuments: unknown[] } & { pendingApproval?: boolean; message?: string }>("submit_onboarding", { accountId: v.account.id, note: note.trim() || undefined });
    setBusy(null);
    if (!r.ok) return setErr(r.error);
    if (r.data.pendingApproval) setMsg(r.data.message ?? "Waiting for a second approval.");
    else setMsg(mode === "admin" ? "Submitted to the GP on the investor’s behalf." : "Thank you — your onboarding was sent to the fund administrator.");
    onDone();
  };

  return (
    <div className="space-y-5">
      <Card className="overflow-hidden">
        <div className="border-b border-gray-200 px-6 py-5">
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Final step</p>
          <h2 className="mt-1 text-lg font-bold text-gray-800">{spec.title}</h2>
          <p className="mt-1 text-sm text-gray-600">Check {mode === "admin" ? "the" : "your"} answers. Everything is sent to {v.account.workflow.gp} for their KYC review when you submit.</p>
        </div>
        <div className="divide-y divide-gray-200">
          {forms.map((s) => {
            const st = stepSpec(v.account.workflowKey, s.id);
            const rows = st ? answerRows(v, st) : [];
            return (
              <div key={s.id} className="px-6 py-4">
                <div className="flex items-center justify-between gap-3">
                  <p className="flex items-center gap-2 text-sm font-semibold text-gray-800">
                    {s.complete && !s.changeRequested ? <CheckCircle2 size={15} className="text-primary-600" /> : <AlertTriangle size={15} className="text-amber-600" />}
                    {s.title}
                    {!s.complete && <span className="text-xs font-normal text-amber-800">{s.missing.length ? `${s.missing.length} missing` : s.issues[0]?.message ?? "not saved"}</span>}
                    {s.changeRequested && <span className="text-xs font-normal text-amber-800">change requested</span>}
                  </p>
                  <Link href={links.step(s.id)} className="inline-flex items-center gap-1 text-xs font-medium text-primary-700 hover:underline">
                    <Pencil size={11} /> {editable ? "Edit" : "View"}
                  </Link>
                </div>
                {rows.length > 0 && (
                  <dl className="mt-2 grid gap-x-6 gap-y-1 text-[13px] sm:grid-cols-2">
                    {rows.slice(0, 10).map(({ f, text }) => (
                      <div key={f.key} className="flex min-w-0 gap-2">
                        <dt className="w-40 shrink-0 truncate text-gray-500" title={f.label}>
                          {f.label}
                        </dt>
                        <dd className="min-w-0 truncate text-gray-800" title={text}>
                          {text}
                        </dd>
                      </div>
                    ))}
                    {rows.length > 10 && <p className="text-xs text-gray-500">+{rows.length - 10} more</p>}
                  </dl>
                )}
              </div>
            );
          })}
        </div>
      </Card>

      <Card className="px-6 py-5">
        <p className="mb-1 flex items-center gap-2 text-sm font-semibold text-gray-800">
          <ClipboardCheck size={15} /> KYC documents
        </p>
        <p className="mb-2 text-xs text-gray-500">Required documents can follow after submission, but the review only completes once they are in.</p>
        <RequirementList accountId={v.account.id} requirements={v.documents.requirements.filter((r) => r.needed || r.documents.length)} canUpload={editable} onChanged={() => onDone()} compact />
      </Card>

      <Card className="px-6 py-5">
        <p className="mb-3 text-sm font-semibold text-gray-800">Declarations</p>
        <div className="space-y-2.5">
          {spec.fields.map((f) => (
            <FieldInput key={f.key} field={f} value={values[f.key]} onChange={(x) => setValues((p) => ({ ...p, [f.key]: x }))} disabled={!editable} />
          ))}
        </div>
        {editable && resubmit && (
          <div className="mt-4">
            <p className="mb-1 text-sm font-medium text-gray-700">Note to the reviewer (optional)</p>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="What did you change?" className="w-full rounded border border-gray-300 px-3 py-2 text-sm outline-none focus:border-primary-600" />
          </div>
        )}
        {others.length > 0 && editable && (
          <Alert tone="amber" className="mt-4">
            <p className="font-medium">Before you can submit:</p>
            <ul className="mt-1 list-disc pl-5">
              {others.slice(0, 8).map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          </Alert>
        )}
        {v.submitWarnings.length > 0 && editable && others.length === 0 && (
          <p className="mt-4 text-xs text-amber-800">
            <Info size={12} className="mr-1 inline" /> Still to follow: {v.submitWarnings.join("; ")}
          </p>
        )}
        {err && <Alert className="mt-4">{err}</Alert>}
        {msg && (
          <Alert tone="green" className="mt-4">
            {msg}
          </Alert>
        )}
        {editable && (
          <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
            <Button
              variant="secondary"
              disabled={!!busy}
              busy={busy === "save"}
              onClick={async () => {
                setBusy("save");
                const r = await callTool("save_onboarding_step", { accountId: v.account.id, stepId: spec.id, values, replace: true, draft: true });
                setBusy(null);
                if (!r.ok) setErr(r.error);
                else onDone();
              }}
            >
              Save
            </Button>
            <Button variant="primary" disabled={!!busy || others.length > 0 || !declared} busy={busy === "submit"} onClick={submit}>
              <Send size={14} /> {resubmit ? "Resubmit to the GP" : mode === "admin" ? "Submit on the investor’s behalf" : "Submit for review"}
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
