"use client";

import { AlertTriangle, ArrowRight, Building2, CheckCircle2, ClipboardCheck, FileSearch, Info, MessageSquareWarning, Pencil, ShieldAlert, ShieldCheck, Sparkles } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { DraftReminderButton, RunKycPrecheckButton } from "@/components/ai";
import { ActorChip, Alert, DataTable, Field, KV, Modal, Pill, Progress, Select, StatusPill, Tabs, Textarea, fdate, useTab } from "@/components/ops";
import { Button, Card, EmptyState, LinkButton, PageHeader, SectionTitle, Spinner, callTool, cn, relativeTime, useTool } from "@/components/ui";
import type { AuditEvent, PrecheckBrief } from "@/lib/portal/types";
import { stepSpec } from "@/lib/portal/workflows/index";
import { answerRows } from "./OnboardingWizard";
import { AccessPanel, BankAccountsPanel } from "@/components/investor/settings-panels";
import { PrefillWorkspace } from "./PrefillWorkspace";
import { DocLine, RequirementList, SourceModal, typeLabel, type SourceRef } from "./shared";
import { adminLinks, type KycDocRow, type OnboardingView } from "./types";

type Tab = "review" | "onboarding" | "prefill" | "documents" | "access" | "activity";

/** The advisor's account page: KYC review (summary, pre-check brief, change requests, GP decision), onboarding, prefill, documents, access & bank accounts, activity. */
export function AdminAccountPage({ accountId }: { accountId: string }) {
  const { data: v, error, refresh } = useTool<OnboardingView>("get_onboarding", { accountId }, { interval: 0 });
  const [tab, setTab] = useTab<Tab>("review");
  if (error) return <EmptyState icon={Info} title="Account not found">{error}</EmptyState>;
  if (!v) return <Spinner />;
  const links = adminLinks(accountId);
  const a = v.account;
  const docCount = v.documents.requirements.reduce((n, r) => n + r.documents.length, 0) + v.documents.other.length;
  return (
    <div className="space-y-6">
      <PageHeader
        leading={<span className="mt-1 flex h-10 w-10 items-center justify-center rounded-lg bg-primary-100 text-primary-800"><Building2 size={18} /></span>}
        title={a.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{a.number}</span>·<Link href={`/admin/investors/${a.investorId}`} className="text-primary-700 hover:underline">{a.investor}</Link>·<span>{typeLabel(a.accountType, a.entityType)}</span>·<span>{a.workflow.name}</span>·<StatusPill status={a.status} />
            {a.riskRating && <Pill tone={a.riskRating === "high" ? "red" : a.riskRating === "medium" ? "amber" : "green"}>{a.riskRating} risk</Pill>}
          </span>
        }
        actions={
          <>
            <LinkButton href={links.step(v.evaluation.nextStepId)} variant="secondary">
              <Pencil size={14} /> {v.canEdit ? "Fill in onboarding" : "Open onboarding"}
            </LinkButton>
            {v.canEdit && (
              <LinkButton href={links.prefill} variant="secondary">
                <Sparkles size={14} /> Prefill
              </LinkButton>
            )}
          </>
        }
      />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "review", label: "KYC review" },
          { key: "onboarding", label: "Onboarding", count: v.evaluation.total - v.evaluation.completed || undefined },
          { key: "prefill", label: "Prefill", count: v.prefill?.pending || undefined },
          { key: "documents", label: "Documents", count: docCount },
          { key: "access", label: "Access & bank" },
          { key: "activity", label: "Activity" },
        ]}
      />
      {tab === "review" && <ReviewTab v={v} refresh={refresh} />}
      {tab === "onboarding" && <OnboardingTab v={v} />}
      {tab === "prefill" && <PrefillWorkspace accountId={accountId} links={links} mode="admin" />}
      {tab === "documents" && <DocumentsTab v={v} refresh={refresh} />}
      {tab === "access" && (
        <div className="grid gap-6 xl:grid-cols-2">
          <AccessPanel accountId={accountId} title="Access & sharing" />
          <BankAccountsPanel accountId={accountId} title="Bank accounts" />
        </div>
      )}
      {tab === "activity" && <ActivityTab v={v} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function ReviewTab({ v, refresh }: { v: OnboardingView; refresh: () => void }) {
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,440px)]">
      <div className="space-y-6">
        <StatusCard v={v} refresh={refresh} />
        <PrecheckPanel v={v} refresh={refresh} />
        <ChangeRequests v={v} refresh={refresh} />
      </div>
      <div className="space-y-6">
        <KycSummaryCard v={v} />
        <RiskCard v={v} refresh={refresh} />
        <Card className="p-5">
          <SectionTitle>Documents</SectionTitle>
          {v.documents.missingCount > 0 ? (
            <Alert tone="amber" className="mt-3">
              Missing: {v.documents.missing.map((m) => m.label).join(", ")}
            </Alert>
          ) : (
            <p className="mt-2 flex items-center gap-1.5 text-sm text-primary-800"><CheckCircle2 size={14} /> Every required document is on file</p>
          )}
          <div className="mt-3">
            <RequirementList accountId={v.account.id} requirements={v.documents.requirements.filter((r) => r.needed || r.documents.length)} canUpload={v.canEdit} onChanged={refresh} compact />
          </div>
        </Card>
      </div>
    </div>
  );
}

function StatusCard({ v, refresh }: { v: OnboardingView; refresh: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [gpChanges, setGpChanges] = useState(false);
  const e = v.evaluation;
  const decide = async (decision: "acknowledge" | "approve" | "reject") => {
    setBusy(decision);
    setErr(null);
    const r = await callTool("simulate_gp_kyc_decision", { accountId: v.account.id, decision, message: decision === "reject" ? "The GP declined the investor after its KYC review." : undefined });
    setBusy(null);
    if (!r.ok) setErr(r.error);
    refresh();
  };
  const withGp = v.account.status === "submitted";
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <SectionTitle>Onboarding</SectionTitle>
          <p className="mt-1 text-sm text-gray-600">
            {e.completed} of {e.total} steps complete
            {v.onboarding.updatedAt && ` · last change ${relativeTime(v.onboarding.updatedAt)}`}
            {v.onboarding.submittedAt && ` · submitted ${fdate(v.onboarding.submittedAt)}`}
            {v.account.kycExpiresAt && ` · KYC valid until ${fdate(v.account.kycExpiresAt)}`}
          </p>
        </div>
        <StatusPill status={v.account.status} />
      </div>
      <Progress value={e.completion} className="mt-3" />
      {v.submitBlockers.length > 0 && ["draft", "onboarding", "changes_requested"].includes(v.account.status) && (
        <ul className="mt-3 space-y-1 text-[13px] text-gray-700">
          {v.submitBlockers.slice(0, 5).map((b) => (
            <li key={b} className="flex items-start gap-1.5"><AlertTriangle size={13} className="mt-0.5 shrink-0 text-amber-600" /> {b}</li>
          ))}
        </ul>
      )}
      {v.gp && (
        <div className="mt-4 rounded-lg border border-gray-300 bg-gray-50 px-4 py-3 text-[13px]">
          <p className="font-medium text-gray-800">
            KYC package with {v.account.workflow.gp} — <StatusPill status={v.gp.status} />
          </p>
          <p className="mt-1 text-gray-600">
            Sent {fdate(v.gp.sentAt)}
            {v.gp.gpReference && ` · GP reference ${v.gp.gpReference}`}
            {v.gp.respondedAt && ` · responded ${fdate(v.gp.respondedAt)}`}
          </p>
          {v.gp.response && <p className="mt-1 text-gray-700">“{v.gp.response}”</p>}
        </div>
      )}
      {withGp && (
        <div className="mt-4 border-t border-gray-200 pt-4">
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Simulate the GP's KYC decision</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {v.gp?.status === "sent" && (
              <Button size="sm" variant="secondary" busy={busy === "acknowledge"} disabled={!!busy} onClick={() => decide("acknowledge")}>Acknowledge</Button>
            )}
            <Button size="sm" variant="primary" busy={busy === "approve"} disabled={!!busy} onClick={() => decide("approve")}><ShieldCheck size={13} /> Approve</Button>
            <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => setGpChanges(true)}><MessageSquareWarning size={13} /> GP requests changes</Button>
            <Button size="sm" variant="danger" busy={busy === "reject"} disabled={!!busy} onClick={() => decide("reject")}>Reject</Button>
          </div>
        </div>
      )}
      {err && <Alert className="mt-3">{err}</Alert>}
      <RequestChangesModal v={v} open={gpChanges} onClose={() => setGpChanges(false)} asGp onDone={refresh} />
    </Card>
  );
}

function KycSummaryCard({ v }: { v: OnboardingView }) {
  const k = v.kycSummary;
  const items: [string, React.ReactNode][] = [];
  items.push([v.account.accountType === "entity" ? "Entity" : k.holderNames.length > 1 ? "Holders" : "Holder", k.holderNames.join(", ") || "—"]);
  if (k.registrationNumber) items.push(["Registration", `${k.registrationNumber}${k.incorporationCountry ? ` (${k.incorporationCountry})` : ""}`]);
  if (k.dateOfBirth) items.push(["Date of birth", fdate(k.dateOfBirth)]);
  if (k.nationality) items.push(["Nationality", k.nationality]);
  if (k.address) items.push(["Address", k.address]);
  items.push(["Tax residency", k.taxResidencies.length ? k.taxResidencies.map((t) => `${t.country}${t.tin ? ` · ${t.tin}` : ""}`).join("; ") : "—"]);
  if (k.usPerson !== undefined) items.push(["US person", k.usPerson ? <Pill tone="amber">Yes</Pill> : "No"]);
  items.push(["PEP", k.pep ? <span><Pill tone="amber">PEP</Pill> {k.pepDetails}</span> : "No"]);
  if (k.investorCategory) items.push(["Category", k.investorCategory]);
  if (k.sourceOfWealth) items.push(["Source of wealth", k.sourceOfWealth]);
  if (k.bankAccount) items.push(["Bank", `${k.bankAccount.bankName} · ${k.bankAccount.iban}${k.bankAccount.currency ? ` · ${k.bankAccount.currency}` : ""}`]);
  return (
    <Card className="p-5">
      <SectionTitle>KYC summary</SectionTitle>
      <KV className="mt-3" items={items} />
      {k.ubos.length > 0 && (
        <div className="mt-4">
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Beneficial owners</p>
          <ul className="mt-1.5 space-y-1 text-[13px]">
            {k.ubos.map((u) => (
              <li key={u.name} className="flex items-center gap-2">
                <span className="text-gray-800">{u.name}</span>
                <span className="text-gray-500">{u.pct}%{u.country ? ` · ${u.country}` : ""}</span>
                {u.pep && <Pill tone="amber">PEP</Pill>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {k.controllingPersons.length > 0 && (
        <div className="mt-4">
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Controlling persons</p>
          <ul className="mt-1.5 space-y-1 text-[13px]">
            {k.controllingPersons.map((c) => (
              <li key={`${c.name}-${c.role}`}><span className="text-gray-800">{c.name}</span> <span className="text-gray-500">· {c.role}{c.country ? ` · ${c.country}` : ""}</span></li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

function RiskCard({ v, refresh }: { v: OnboardingView; refresh: () => void }) {
  const [rating, setRating] = useState<string>(v.account.riskRating ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    await callTool("set_account_risk_rating", { accountId: v.account.id, rating, reason: reason || undefined });
    setBusy(false);
    setReason("");
    refresh();
  };
  return (
    <Card className="p-5">
      <SectionTitle>AML risk rating</SectionTitle>
      <p className="mt-1 text-xs text-gray-500">Internal — never shown to the investor.</p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <Select className="w-32" value={rating} onChange={(e) => setRating(e.target.value)}>
          <option value="">Not set</option>
          <option value="low">Low</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
        </Select>
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (optional)" className="h-9 min-w-0 flex-1 rounded-md border border-gray-300 px-3 text-sm" />
        <Button size="sm" variant="secondary" busy={busy} disabled={!rating || (rating === v.account.riskRating && !reason)} onClick={save}>Save</Button>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------------------------

const FINDING_ICON = { attention: ShieldAlert, consistent: CheckCircle2, info: Info } as const;

function PrecheckPanel({ v, refresh }: { v: OnboardingView; refresh: () => void }) {
  const brief = v.precheck as PrecheckBrief | null | undefined;
  const [view, setView] = useState<SourceRef | null>(null);
  const allDocs: KycDocRow[] = [...v.documents.requirements.flatMap((r) => r.documents), ...v.documents.other];

  const attention = brief?.findings.filter((f) => f.level === "attention") ?? [];
  const order = { attention: 0, info: 1, consistent: 2 } as const;
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-200 px-5 py-4">
        <div>
          <SectionTitle>KYC pre-check brief</SectionTitle>
          <p className="mt-0.5 text-xs text-gray-500">
            {brief ? (
              <>
                By <ActorChip actor={brief.by} /> · {relativeTime(brief.at)} · {attention.length} to look at · {brief.findings.length - attention.length} checked
                {brief.runId && (
                  <>
                    {" · "}
                    <Link href={`/admin/runs/${brief.runId}`} className="text-primary-700 hover:underline">run</Link>
                  </>
                )}
              </>
            ) : (
              "Written by the KYC Pre-check assistant when the onboarding is submitted."
            )}
          </p>
        </div>
        <span className="flex flex-wrap items-center gap-2">
          {["draft", "onboarding", "changes_requested"].includes(v.account.status) && <DraftReminderButton investorId={v.account.investorId} investorName={v.account.investor} accountId={v.account.id} accountNumber={v.account.number} size="sm" variant="ghost" />}
          <RunKycPrecheckButton accountId={v.account.id} accountNumber={v.account.number} investorId={v.account.investorId} size="sm" onDone={() => refresh()} />
        </span>
      </div>
      {!brief ? (
        <div className="px-5 py-6">
          <EmptyState icon={ClipboardCheck} title="No pre-check yet">It checks completeness, consistency between answers and documents, expiry, ownership and PEP/sanctions screening — with citations.</EmptyState>
        </div>
      ) : (
        <div className="px-5 py-4">
          <p className="whitespace-pre-line text-sm leading-6 text-gray-800">{brief.summary}</p>
          <ul className="mt-4 space-y-2.5">
            {[...brief.findings].sort((x, y) => order[x.level] - order[y.level]).map((f) => {
              const Icon = FINDING_ICON[f.level];
              return (
                <li key={f.id} className={cn("rounded-lg border px-3.5 py-2.5", f.level === "attention" ? "border-orange-300 bg-orange-50" : "border-gray-200")}>
                  <p className="flex items-center gap-2 text-sm font-medium text-gray-800">
                    <Icon size={14} className={f.level === "attention" ? "text-orange-600" : f.level === "consistent" ? "text-primary-600" : "text-gray-500"} />
                    {f.title}
                    <Pill className="ml-auto">{f.category}</Pill>
                  </p>
                  <p className="mt-1 text-[13px] leading-5 text-gray-700">{f.detail}</p>
                  {f.citations?.map((c, n) => {
                    const d = c.documentId ? allDocs.find((x) => x.id === c.documentId) : undefined;
                    return (
                      <p key={n} className="mt-1 text-xs text-gray-600">
                        “{c.quote}” —{" "}
                        {d ? (
                          <button type="button" className="text-primary-700 hover:underline" onClick={() => setView({ title: d.title, fileId: d.fileId, mediaType: d.mediaType, sourceText: c.quote })}>{d.title}</button>
                        ) : c.field ? (
                          <span>answer {c.field}</span>
                        ) : (
                          <span>document</span>
                        )}
                      </p>
                    );
                  })}
                </li>
              );
            })}
          </ul>
          {brief.screening && brief.screening.length > 0 && (
            <div className="mt-4">
              <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Name screening (simulated)</p>
              <ul className="mt-1.5 space-y-1 text-[13px]">
                {brief.screening.map((s) => (
                  <li key={s.name} className="flex flex-wrap items-center gap-2">
                    <span className="text-gray-800">{s.name}</span>
                    <Pill tone={s.result === "clear" ? "green" : s.result === "match" ? "red" : "amber"}>{s.result.replace("_", " ")}</Pill>
                    {s.list && <span className="text-gray-500">{s.list}</span>}
                    {s.note && <span className="text-gray-500">· {s.note}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      <SourceModal source={view} onClose={() => setView(null)} />
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function ChangeRequests({ v, refresh }: { v: OnboardingView; refresh: () => void }) {
  const [open, setOpen] = useState(false);
  const canRequest = ["onboarding", "submitted", "changes_requested", "draft"].includes(v.account.status);
  const list = [...v.changeRequests].reverse();
  const stepTitle = (f: string) => {
    const [s, field] = f.split(".");
    const spec = stepSpec(v.account.workflowKey, s);
    const fl = field ? spec?.fields.find((x) => x.key === field)?.label : undefined;
    return `${spec?.title ?? s}${fl ? ` › ${fl}` : ""}`;
  };
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-5 py-4">
        <div>
          <SectionTitle>Change requests</SectionTitle>
          <p className="mt-0.5 text-xs text-gray-500">{v.openChangeRequests ? `${v.openChangeRequests} open` : list.length ? "All resolved" : "None so far"}</p>
        </div>
        {canRequest && (
          <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
            <MessageSquareWarning size={13} /> Request changes
          </Button>
        )}
      </div>
      {list.length === 0 ? (
        <p className="px-5 py-6 text-center text-sm text-gray-500">Ask the investor to correct or add something — the steps you name are reopened for them.</p>
      ) : (
        <ul className="divide-y divide-gray-200">
          {list.map((c) => (
            <li key={c.id} className="px-5 py-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
                <span className="font-medium text-gray-700">{c.by}</span> · {fdate(c.at)}
                {c.resolvedAt ? <Pill tone="green">Resolved {fdate(c.resolvedAt)}</Pill> : <Pill tone="amber">Open</Pill>}
              </div>
              <p className="mt-1 text-sm text-gray-800">{c.message}</p>
              {c.fields && c.fields.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {c.fields.map((f) => (
                    <Link key={f} href={adminLinks(v.account.id).step(f.split(".")[0])}>
                      <Pill tone="blue">{stepTitle(f)}</Pill>
                    </Link>
                  ))}
                </div>
              )}
              {c.investorNote && <p className="mt-1.5 border-l-2 border-gray-300 pl-2 text-[13px] text-gray-600">Investor: {c.investorNote}</p>}
            </li>
          ))}
        </ul>
      )}
      <RequestChangesModal v={v} open={open} onClose={() => setOpen(false)} onDone={refresh} />
    </Card>
  );
}

function RequestChangesModal({ v, open, onClose, onDone, asGp }: { v: OnboardingView; open: boolean; onClose: () => void; onDone: () => void; asGp?: boolean }) {
  const [message, setMessage] = useState("");
  const [steps, setSteps] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setErr(null);
    const r = asGp
      ? await callTool("simulate_gp_kyc_decision", { accountId: v.account.id, decision: "request_changes", message, fields: steps })
      : await callTool("request_kyc_changes", { accountId: v.account.id, message, fields: steps });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    setMessage("");
    setSteps([]);
    onClose();
    onDone();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={asGp ? `${v.account.workflow.gp} requests changes` : "Request changes from the investor"}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy} disabled={message.trim().length < 5} onClick={send}>Send request</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="What needs to change" hint="The investor sees this message, gets a notification and an email.">
          <Textarea rows={4} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Please upload a proof of address dated within the last three months…" />
        </Field>
        <div>
          <p className="mb-1.5 text-sm font-medium text-gray-700">Steps to reopen</p>
          <div className="flex flex-wrap gap-1.5">
            {v.evaluation.steps.filter((s) => s.kind === "form").map((s) => {
              const on = steps.includes(s.id);
              return (
                <button key={s.id} type="button" onClick={() => setSteps((x) => (on ? x.filter((y) => y !== s.id) : [...x, s.id]))} className={cn("rounded-md border px-2.5 py-1 text-xs", on ? "border-primary-600 bg-primary-100/60 text-primary-800" : "border-gray-300 text-gray-700 hover:border-gray-400")}>
                  {s.title}
                </button>
              );
            })}
          </div>
        </div>
        {err && <Alert>{err}</Alert>}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function OnboardingTab({ v }: { v: OnboardingView }) {
  const links = adminLinks(v.account.id);
  return (
    <div className="space-y-4">
      {v.evaluation.steps.map((s) => {
        const spec = stepSpec(v.account.workflowKey, s.id);
        const rows = spec && s.kind === "form" ? answerRows(v, spec) : [];
        return (
          <Card key={s.id} className="p-5">
            <div className="flex flex-wrap items-center gap-3">
              {s.complete ? <CheckCircle2 size={16} className="text-primary-600" /> : <span className="flex h-4 w-4 items-center justify-center rounded-full border border-gray-400 text-[10px] text-gray-500">{s.index + 1}</span>}
              <p className="text-sm font-semibold text-gray-800">{s.title}</p>
              {s.changeRequested && <Pill tone="amber">Change requested</Pill>}
              {s.seeded && <Pill>Carried over</Pill>}
              {!s.complete && s.missing.length > 0 && <span className="text-xs text-gray-500">{s.missing.length} missing</span>}
              {s.conditional && <span className="text-xs text-gray-500">· {s.conditional}</span>}
              <Link href={links.step(s.id)} className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-primary-700 hover:underline">
                {v.canEdit ? "Edit" : "View"} <ArrowRight size={11} />
              </Link>
            </div>
            {rows.length > 0 ? (
              <KV className="mt-3" items={rows.map((r) => [r.f.label, <span key={r.f.key} className="whitespace-pre-line">{r.text}</span>])} />
            ) : s.kind === "form" ? (
              <p className="mt-2 text-xs text-gray-500">No answers yet.</p>
            ) : null}
          </Card>
        );
      })}
    </div>
  );
}

function DocumentsTab({ v, refresh }: { v: OnboardingView; refresh: () => void }) {
  const [view, setView] = useState<SourceRef | null>(null);
  return (
    <div className="space-y-6">
      <Card className="p-5">
        <SectionTitle>Required for {typeLabel(v.account.accountType, v.account.entityType).toLowerCase()} accounts · {v.account.workflow.name}</SectionTitle>
        <div className="mt-3">
          <RequirementList accountId={v.account.id} requirements={v.documents.requirements} canUpload={v.canEdit} onChanged={refresh} />
        </div>
      </Card>
      {v.documents.other.length > 0 && (
        <Card className="p-5">
          <SectionTitle>Other KYC documents</SectionTitle>
          <div className="mt-3 space-y-2">
            {v.documents.other.map((d) => (
              <DocLine key={d.id} d={d} onView={() => setView({ title: d.title, fileId: d.fileId, mediaType: d.mediaType })} action={<span className="text-xs text-gray-500">{d.typeLabel}</span>} />
            ))}
          </div>
        </Card>
      )}
      <SourceModal source={view} onClose={() => setView(null)} />
    </div>
  );
}

function ActivityTab({ v }: { v: OnboardingView }) {
  const { data } = useTool<AuditEvent[]>("get_audit_trail", { entityId: v.account.id, limit: 200 }, { interval: 0 });
  return (
    <Card className="overflow-hidden">
      <DataTable
        rows={data ?? undefined}
        rowKey={(e) => e.id}
        empty={<EmptyState icon={FileSearch} title="No activity yet" />}
        columns={[
          { key: "at", header: "When", width: "140px", cell: (e) => <span className="text-gray-600">{relativeTime(e.at)}</span>, sortValue: (e) => e.at },
          { key: "actor", header: "Who", width: "200px", cell: (e) => <ActorChip actor={e.actor} approvedBy={e.approvedBy} /> },
          { key: "summary", header: "What", cell: (e) => <span className="text-gray-800">{e.summary}</span> },
          { key: "action", header: "Action", width: "200px", cell: (e) => <code className="text-xs text-gray-500">{e.action}</code> },
        ]}
      />
    </Card>
  );
}
