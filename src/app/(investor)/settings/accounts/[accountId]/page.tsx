"use client";

import { AlertTriangle, ArrowLeft, ArrowRight, Check, CheckCircle2, Circle, ClipboardList, FileText, Info, Upload } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Suspense, useState } from "react";
import { FullPageSpinner, useCopilotContext, usePortalContext } from "@/components/portal";
import { Alert, DataTable, Field, Progress, Select, StatusPill, Tabs, fdate, useTab } from "@/components/ops";
import { Button, Card, EmptyState, Page, SectionTitle, callTool, cn, relativeTime, useTool } from "@/components/ui";
import { ExplainButton } from "@/components/ai";
import { UploadFilesModal } from "@/components/documents/UploadFilesModal";
import { AccessPanel, AccountStatusPill, BankAccountsPanel } from "@/components/investor/settings-panels";
import { DocumentViewer, FieldRow, ccy, docCategory, type DocRow } from "@/components/investor/shared";
import { stepLabel } from "@/lib/portal/workflows";
import type { ActivityEntry, ChangeRequest, KycSummary, WorkflowKey } from "@/lib/portal/types";

interface AccountView {
  id: string;
  number: string;
  name: string;
  investorId: string;
  investor: string;
  accountType: string;
  entityType?: string;
  workflowKey: WorkflowKey;
  currency: string;
  status: string;
  onboarding: { completedStepIds: string[]; sequence: string[]; startedAt?: string; updatedAt?: string; submittedAt?: string; decidedAt?: string; changeRequests: ChangeRequest[]; gpReference?: string; prefill?: { status?: string } };
  kycSummary: KycSummary;
  kycExpiresAt?: string;
  documentList: DocRow[];
  activity: ActivityEntry[];
  createdAt: string;
}
interface HoldingRow { id: string; opportunity: string; currency: string; commitment: number; nav: number; called: number; distributed: number; status: string }
interface SubRow { id: string; opportunityId: string; opportunity: string; amount: number; currency: string; status: string; updatedAt?: string; createdAt: string }

type Tab = "overview" | "investments" | "bank" | "documents" | "access" | "activity";
const ACCOUNT_TYPE: Record<string, string> = { individual: "Individual account", joint: "Joint account", entity: "Company / entity account" };

export default function AccountSettingsPage() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <AccountSettings />
    </Suspense>
  );
}

function AccountSettings() {
  const { accountId } = useParams<{ accountId: string }>();
  const { investorId } = usePortalContext();
  const { data: a, error, refresh } = useTool<AccountView>("get_account", { accountId }, { interval: 30000 });
  const [tab, setTab] = useTab<Tab>("overview");
  useCopilotContext(a ? { investorId, accountId: a.id, label: `Investment account ${a.name} (${a.number}), ${a.status}` } : null);
  if (error) return <Page><EmptyState icon={Info} title="Account not found">It may belong to another investor. <Link href="/settings?tab=accounts" className="text-primary-700 hover:underline">Back to accounts</Link></EmptyState></Page>;
  if (!a) return <FullPageSpinner />;
  const openCrs = a.onboarding.changeRequests.filter((c) => !c.resolvedAt);
  return (
    <Page wide>
      <Link href="/settings?tab=accounts" className="inline-flex items-center gap-1 text-[13px] text-gray-600 hover:text-primary-700">
        <ArrowLeft size={14} /> Investment accounts
      </Link>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-gray-800">{a.name}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-gray-600">
            {a.number} · {ACCOUNT_TYPE[a.accountType] ?? a.accountType} · {a.currency} · <AccountStatusPill status={a.status} />
          </p>
        </div>
        <ExplainButton kind="account" id={a.id} name={`${a.name} (${a.number})`} label="Explain the status" />
      </div>
      <Tabs
        className="mt-5"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "overview", label: "Overview", count: openCrs.length || undefined },
          { key: "investments", label: "Investments" },
          { key: "bank", label: "Bank accounts" },
          { key: "documents", label: "Documents", count: a.documentList.length },
          { key: "access", label: "Access & sharing" },
          { key: "activity", label: "Activity" },
        ]}
      />
      <div className="mt-6">
        {tab === "overview" && <Overview a={a} />}
        {tab === "investments" && <Investments accountId={a.id} />}
        {tab === "bank" && <div className="max-w-3xl"><BankAccountsPanel accountId={a.id} /></div>}
        {tab === "documents" && <Documents a={a} onChange={refresh} />}
        {tab === "access" && <div className="max-w-3xl"><AccessPanel accountId={a.id} /></div>}
        {tab === "activity" && <Activity a={a} />}
      </div>
    </Page>
  );
}

function Overview({ a }: { a: AccountView }) {
  const seq = a.onboarding.sequence;
  const done = new Set(a.onboarding.completedStepIds);
  const next = seq.find((s) => !done.has(s));
  const onboarding = ["draft", "onboarding", "changes_requested"].includes(a.status);
  const openCrs = a.onboarding.changeRequests.filter((c) => !c.resolvedAt);
  const resolved = a.onboarding.changeRequests.filter((c) => c.resolvedAt);
  const k = a.kycSummary;
  const href = (step: string) => `/accounts/${a.id}/onboarding/${step}`;
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <div className="space-y-6">
        <Card className="px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-bold text-gray-800">Account setup</p>
            <span className="text-xs text-gray-500">{done.size} of {seq.length} steps{a.onboarding.updatedAt ? ` · updated ${relativeTime(a.onboarding.updatedAt)}` : ""}</span>
          </div>
          <Progress value={seq.length ? done.size / seq.length : 0} className="mt-2" />
          {a.status === "approved" && <Alert tone="green" className="mt-3"><CheckCircle2 size={14} className="mr-1 inline" /> Approved{a.onboarding.decidedAt ? ` on ${fdate(a.onboarding.decidedAt)}` : ""}{a.onboarding.gpReference ? ` · reference ${a.onboarding.gpReference}` : ""}. You can invest from this account.</Alert>}
          {a.status === "submitted" && <Alert tone="amber" className="mt-3">Submitted {a.onboarding.submittedAt ? fdate(a.onboarding.submittedAt) : ""} — the fund administrator is reviewing your information. We will notify you.</Alert>}
          {a.status === "rejected" && <Alert className="mt-3">The account application was not approved. Please contact your advisor.</Alert>}
          {openCrs.length > 0 && (
            <div className="mt-4 rounded-md border border-amber-300 bg-amber-50 px-4 py-3">
              <p className="flex items-center gap-1.5 text-sm font-medium text-amber-800"><AlertTriangle size={15} /> Changes requested</p>
              <ul className="mt-2 space-y-2">
                {openCrs.map((c) => (
                  <li key={c.id} className="text-[13px] text-gray-700">
                    <p>{c.message}</p>
                    <p className="text-xs text-gray-500">{c.by} · {fdate(c.at)}{c.fields?.length ? ` · ${c.fields.map((f) => stepLabel(f.split(".")[0], a.workflowKey)).join(", ")}` : ""}</p>
                    {c.fields?.[0] && <Link href={href(c.fields[0].split(".")[0])} className="text-[13px] font-medium text-primary-700 hover:underline">Fix it →</Link>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <ol className="mt-4 grid gap-1 sm:grid-cols-2">
            {seq.map((s) => (
              <li key={s}>
                <Link href={href(s)} className={cn("flex items-center gap-2 rounded-md px-2 py-1.5 text-[13px] hover:bg-gray-100", s === next && onboarding ? "font-medium text-primary-700" : "text-gray-700")}>
                  {done.has(s) ? <Check size={14} className="text-primary-600" /> : <Circle size={14} className="text-gray-400" />}
                  {stepLabel(s, a.workflowKey)}
                </Link>
              </li>
            ))}
          </ol>
          {onboarding && next && (
            <Link href={href(next)} className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-md bg-primary-600 px-4 text-sm font-medium text-white hover:bg-primary-700">
              {done.size ? "Continue setup" : "Start setup"} <ArrowRight size={14} />
            </Link>
          )}
          {a.onboarding.prefill?.status === "ready" && onboarding && (
            <Link href={`/accounts/${a.id}/prefill`} className="ml-3 text-[13px] font-medium text-primary-700 hover:underline">Review AI-prefilled answers</Link>
          )}
        </Card>
        {resolved.length > 0 && (
          <Card className="px-5 py-4">
            <p className="font-bold text-gray-800">Resolved change requests</p>
            <ul className="mt-2 space-y-2">
              {resolved.map((c) => (
                <li key={c.id} className="text-[13px] text-gray-600"><Check size={13} className="mr-1 inline text-primary-600" />{c.message} <span className="text-xs text-gray-500">· resolved {fdate(c.resolvedAt)}</span></li>
              ))}
            </ul>
          </Card>
        )}
      </div>
      <Card className="self-start px-5 py-4">
        <p className="font-bold text-gray-800">KYC summary</p>
        <div className="mt-2">
          <FieldRow label="Holder(s)">{k.holderNames.join(", ") || a.name}</FieldRow>
          {k.registrationNumber && <FieldRow label="Registration">{k.registrationNumber}{k.incorporationCountry ? ` (${k.incorporationCountry})` : ""}</FieldRow>}
          {k.dateOfBirth && <FieldRow label="Date of birth">{fdate(k.dateOfBirth)}</FieldRow>}
          {k.nationality && <FieldRow label="Nationality">{k.nationality}</FieldRow>}
          {k.address && <FieldRow label="Address">{k.address}</FieldRow>}
          <FieldRow label="Tax residence">{k.taxResidencies.map((t) => t.country + (t.tin ? ` (${t.tin})` : "")).join(", ") || "—"}</FieldRow>
          <FieldRow label="Investor category">{k.investorCategory ?? "—"}</FieldRow>
          <FieldRow label="Politically exposed">{k.pep ? `Yes${k.pepDetails ? ` — ${k.pepDetails}` : ""}` : "No"}</FieldRow>
          {k.sourceOfWealth && <FieldRow label="Source of wealth">{k.sourceOfWealth}</FieldRow>}
          {k.ubos.length > 0 && <FieldRow label="Beneficial owners">{k.ubos.map((u) => `${u.name} (${u.pct}%)`).join(", ")}</FieldRow>}
          {a.kycExpiresAt && <FieldRow label="KYC valid until">{fdate(a.kycExpiresAt)}</FieldRow>}
          <FieldRow label="Workflow">{a.workflowKey === "royc" ? "ROYC" : "iSquared (Austria)"}</FieldRow>
        </div>
        <p className="mt-3 text-[12px] text-gray-500">Something out of date? <Link href={`/messages?new=1&account=${a.id}&subject=${encodeURIComponent(`Update KYC details for ${a.number}`)}`} className="text-primary-700 hover:underline">Tell your advisor</Link>.</p>
      </Card>
    </div>
  );
}

function Investments({ accountId }: { accountId: string }) {
  const { data: holdings } = useTool<HoldingRow[]>("list_holdings", { accountId }, { interval: 0 });
  const { data: subs } = useTool<SubRow[]>("list_subscriptions", { accountId }, { interval: 0 });
  return (
    <div className="space-y-6">
      <section>
        <SectionTitle>Holdings</SectionTitle>
        <DataTable
          rows={holdings}
          rowKey={(h) => h.id}
          href={(h) => `/portfolio/${h.id}`}
          empty="No investments in this account yet."
          columns={[
            { key: "f", header: "Fund", cell: (h) => <span className="font-medium text-gray-800">{h.opportunity}</span> },
            { key: "s", header: "Status", cell: (h) => <StatusPill status={h.status} /> },
            { key: "c", header: "Commitment", align: "right", cell: (h) => ccy(h.commitment, h.currency) },
            { key: "p", header: "Paid-in", align: "right", cell: (h) => ccy(h.called, h.currency) },
            { key: "d", header: "Distributed", align: "right", cell: (h) => ccy(h.distributed, h.currency) },
            { key: "n", header: "NAV", align: "right", cell: (h) => <b>{ccy(h.nav, h.currency)}</b> },
          ]}
        />
      </section>
      <section>
        <SectionTitle>Subscriptions</SectionTitle>
        <DataTable
          rows={subs}
          rowKey={(s) => s.id}
          href={(s) => `/opportunities/${s.opportunityId}/invest?subscription=${s.id}`}
          empty="No subscriptions from this account."
          columns={[
            { key: "f", header: "Fund", cell: (s) => <span className="font-medium text-gray-800">{s.opportunity}</span> },
            { key: "s", header: "Status", cell: (s) => <StatusPill status={s.status} /> },
            { key: "u", header: "Updated", cell: (s) => fdate(s.updatedAt ?? s.createdAt) },
            { key: "a", header: "Amount", align: "right", cell: (s) => (s.amount ? ccy(s.amount, s.currency) : "—") },
          ]}
        />
      </section>
    </div>
  );
}

const KYC_TYPES = [
  { value: "passport", label: "Passport" },
  { value: "national_id", label: "National ID card" },
  { value: "proof_of_address", label: "Proof of address" },
  { value: "bank_statement", label: "Bank statement" },
  { value: "source_of_wealth_evidence", label: "Source of wealth evidence" },
  { value: "other", label: "Other document" },
];

function Documents({ a, onChange }: { a: AccountView; onChange: () => void }) {
  const [doc, setDoc] = useState<DocRow | null>(null);
  const [upload, setUpload] = useState(false);
  const [kycType, setKycType] = useState("passport");
  const [msg, setMsg] = useState<string | null>(null);
  const rows = [...a.documentList].sort((x, y) => (y.date ?? y.uploadedAt).localeCompare(x.date ?? x.uploadedAt));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-gray-600">KYC, tax and subscription documents for {a.number}.</p>
        <Button size="sm" variant="primary" onClick={() => setUpload(true)}><Upload size={14} /> Upload</Button>
      </div>
      {msg && <Alert tone="green">{msg}</Alert>}
      {rows.length === 0 ? (
        <EmptyState icon={FileText} title="No documents yet">Upload your passport, proof of address or other documents your advisor asked for.</EmptyState>
      ) : (
        <DataTable
          rows={rows}
          rowKey={(d) => d.id}
          onRowClick={setDoc}
          columns={[
            { key: "t", header: "Document", cell: (d) => <span className="font-medium text-gray-800">{d.title}</span> },
            { key: "c", header: "Category", cell: (d) => docCategory(d.category) },
            { key: "e", header: "Valid until", cell: (d) => (d.expiresAt ? fdate(d.expiresAt) : "—") },
            { key: "d", header: "Date", align: "right", cell: (d) => fdate(d.date ?? d.uploadedAt) },
          ]}
        />
      )}
      <DocumentViewer doc={doc} onClose={() => setDoc(null)} />
      <UploadFilesModal
        open={upload}
        onClose={() => setUpload(false)}
        title={`Upload to ${a.number}`}
        intro="PDF or text files up to 32 MB. Your advisor is notified and checks the document."
        allowPaste={false}
        extra={
          <Field label="Document type">
            <Select value={kycType} onChange={(e) => setKycType(e.target.value)}>
              {KYC_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </Select>
          </Field>
        }
        onUpload={async (fileIds) => {
          const kyc = kycType !== "other";
          const r = await callTool("upload_document", { fileIds, accountId: a.id, category: kyc ? "kyc" : "other", kycType: kyc ? kycType : undefined, title: kyc ? KYC_TYPES.find((t) => t.value === kycType)?.label : undefined });
          if (!r.ok) return r.error;
          setMsg("Uploaded. Your advisor has been notified.");
          onChange();
          return null;
        }}
      />
    </div>
  );
}

function Activity({ a }: { a: AccountView }) {
  const items = [...a.activity].reverse().slice(0, 50);
  if (!items.length) return <EmptyState icon={ClipboardList} title="No activity yet">Changes to this account appear here.</EmptyState>;
  return (
    <Card className="divide-y divide-gray-200">
      {items.map((e) => (
        <div key={e.id} className="flex items-start gap-3 px-4 py-2.5 text-[13px]">
          <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-gray-400" />
          <div className="min-w-0 flex-1">
            <p className="text-gray-800">{e.text}</p>
            <p className="text-xs text-gray-500">{e.actor.name}{e.onBehalfOfInvestor ? " (on your behalf)" : ""} · {relativeTime(e.at)}</p>
          </div>
        </div>
      ))}
    </Card>
  );
}
