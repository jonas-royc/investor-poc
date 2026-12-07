"use client";

import { ArrowRight, Briefcase, CalendarClock, FileText, Plus, Upload } from "lucide-react";
import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { FullPageSpinner, useCopilotContext, usePortalContext } from "@/components/portal";
import { Alert, DataTable, Field, Input, Progress, Select, Tabs, Textarea, fdate, useTab } from "@/components/ops";
import { Button, Card, EmptyState, LinkButton, Page, PageHeader, SectionTitle, callTool, useTool } from "@/components/ui";
import { McpAccessCard } from "@/components/ai";
import { AccessPanel, AccountStatusPill, BankAccountsPanel } from "@/components/investor/settings-panels";
import { DocumentViewer, FieldRow, docCategory, type AccountRowLite, type DocRow, type InvestorProfile } from "@/components/investor/shared";

type Tab = "profile" | "accounts" | "bank" | "documents" | "access" | "apps";

const LANGUAGES = [
  { value: "en", label: "English" },
  { value: "sv", label: "Svenska" },
  { value: "da", label: "Dansk" },
  { value: "no", label: "Norsk" },
  { value: "de", label: "Deutsch" },
];
const ACCOUNT_TYPE: Record<string, string> = { individual: "Individual", joint: "Joint", entity: "Company / entity" };

export default function SettingsPage() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <Settings />
    </Suspense>
  );
}

function Settings() {
  const { investorId } = usePortalContext();
  const [tab, setTab] = useTab<Tab>("profile");
  const { data: inv, refresh } = useTool<InvestorProfile>(investorId ? "get_investor" : null, { investorId }, { interval: 0 });
  useCopilotContext(investorId ? { investorId, label: `Settings (${tab})` } : null);
  if (!inv) return <FullPageSpinner />;
  const accounts = inv.accounts;
  return (
    <Page wide>
      <PageHeader
        title="Settings"
        subtitle={`${inv.name} · client ${inv.clientNumber}`}
        actions={<LinkButton href="/accounts/new" size="sm" variant="primary"><Plus size={14} /> Add investment account</LinkButton>}
      />
      <Tabs
        className="mt-5"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "profile", label: "Profile" },
          { key: "accounts", label: "Investment accounts", count: accounts.length },
          { key: "bank", label: "Bank accounts" },
          { key: "documents", label: "Documents" },
          { key: "access", label: "Access & sharing" },
          { key: "apps", label: "AI & connected apps" },
        ]}
      />
      <div className="mt-6">
        {tab === "profile" && <Profile inv={inv} onSaved={refresh} />}
        {tab === "accounts" && <Accounts accounts={accounts} />}
        {tab === "bank" && <PerAccount accounts={accounts} render={(a) => <BankAccountsPanel key={a.id} accountId={a.id} title={`${a.name} · ${a.number}`} />} />}
        {tab === "documents" && <ProfileDocuments investorId={inv.id} accounts={accounts} />}
        {tab === "access" && <PerAccount accounts={accounts} render={(a) => <AccessPanel key={a.id} accountId={a.id} title={`${a.name} · ${a.number}`} />} />}
        {tab === "apps" && (
          <div className="max-w-3xl">
            <McpAccessCard />
          </div>
        )}
      </div>
    </Page>
  );
}

function Profile({ inv, onSaved }: { inv: InvestorProfile; onSaved: () => void }) {
  const { isImpersonating } = usePortalContext();
  const [f, setF] = useState({ email: inv.email, phone: inv.phone ?? "", language: inv.language, investmentObjectives: inv.investmentObjectives, liquidityNeeds: inv.liquidityNeeds });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => setF({ email: inv.email, phone: inv.phone ?? "", language: inv.language, investmentObjectives: inv.investmentObjectives, liquidityNeeds: inv.liquidityNeeds }), [inv]);
  const dirty = f.email !== inv.email || f.phone !== (inv.phone ?? "") || f.language !== inv.language || f.investmentObjectives !== inv.investmentObjectives || f.liquidityNeeds !== inv.liquidityNeeds;
  const save = async () => {
    setBusy(true);
    setMsg(null);
    const r = await callTool("update_investor_profile", { investorId: inv.id, ...f });
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: "Saved. Your advisor has been informed of the change." } : { ok: false, text: r.error });
    if (r.ok) onSaved();
  };
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <Card className="px-6 py-5">
        <p className="font-bold text-gray-800">Contact details and preferences</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Email"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label="Phone"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="+46 70 123 45 67" /></Field>
          <Field label="Language">
            <Select value={f.language} onChange={(e) => setF({ ...f, language: e.target.value })}>
              {LANGUAGES.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
            </Select>
          </Field>
          <Field label="Liquidity needs" hint="How much of your wealth you may need at short notice">
            <Select value={f.liquidityNeeds} onChange={(e) => setF({ ...f, liquidityNeeds: e.target.value })}>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </Select>
          </Field>
          <Field label="Investment objectives" className="sm:col-span-2" hint="Used by your advisor (and Nordhavn AI) to explain how opportunities fit you.">
            <Textarea rows={3} value={f.investmentObjectives} onChange={(e) => setF({ ...f, investmentObjectives: e.target.value })} />
          </Field>
        </div>
        {msg && <Alert tone={msg.ok ? "green" : "red"} className="mt-4">{msg.text}</Alert>}
        <div className="mt-5 flex justify-end">
          <Button variant="primary" onClick={save} busy={busy} disabled={!dirty}>Save changes</Button>
        </div>
        {isImpersonating && <p className="mt-2 text-right text-[11px] text-gray-500">Saved as a change made by you on the investor's behalf.</p>}
      </Card>
      <div className="space-y-6">
        <Card className="px-5 py-4">
          <p className="font-bold text-gray-800">Your profile</p>
          <div className="mt-2">
            <FieldRow label="Name">{inv.name}</FieldRow>
            <FieldRow label="Client number">{inv.clientNumber}</FieldRow>
            <FieldRow label="Type">{inv.type === "person" ? "Private individual" : "Organisation"}</FieldRow>
            <FieldRow label="Country">{inv.country}</FieldRow>
            <FieldRow label="Segment">{inv.segment}</FieldRow>
            <FieldRow label="Risk profile">{inv.riskProfile}</FieldRow>
            <FieldRow label="Advisor">{inv.advisorName}</FieldRow>
          </div>
          <p className="mt-3 text-[12px] text-gray-500">To change your name, address or risk profile, <Link href="/messages?new=1&subject=Update%20my%20profile" className="text-primary-700 hover:underline">message your advisor</Link>.</p>
        </Card>
        {inv.members.length > 0 && (
          <Card className="px-5 py-4">
            <p className="font-bold text-gray-800">People on your profile</p>
            <ul className="mt-2 divide-y divide-gray-200">
              {inv.members.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-2 py-2 text-[13px]">
                  <span><span className="font-medium text-gray-800">{m.name}</span><span className="block text-xs text-gray-500">{m.email}</span></span>
                  <span className="text-xs capitalize text-gray-600">{m.role}{m.status !== "active" ? ` · ${m.status}` : ""}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </div>
  );
}

function Accounts({ accounts }: { accounts: AccountRowLite[] }) {
  if (!accounts.length)
    return (
      <EmptyState icon={Briefcase} title="No investment accounts yet">
        Open an investment account to start investing. <Link href="/accounts/new" className="text-primary-700 hover:underline">Add investment account</Link>
      </EmptyState>
    );
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {accounts.map((a) => {
        const pctDone = a.totalSteps ? a.completedSteps / a.totalSteps : 0;
        const onboarding = ["draft", "onboarding", "changes_requested"].includes(a.status);
        return (
          <Link key={a.id} href={`/settings/accounts/${a.id}`} className="flex flex-col rounded-lg border border-gray-300 bg-white px-5 py-4 hover:border-primary-300 hover:bg-primary-100/30">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate font-bold text-gray-800">{a.name}</p>
                <p className="text-xs text-gray-500">{a.number} · {ACCOUNT_TYPE[a.accountType] ?? a.accountType} · {a.currency}</p>
              </div>
              <AccountStatusPill status={a.status} />
            </div>
            {onboarding && (
              <div className="mt-4">
                <div className="mb-1 flex justify-between text-xs text-gray-500"><span>Account setup</span><span>{a.completedSteps} of {a.totalSteps} steps</span></div>
                <Progress value={pctDone} />
              </div>
            )}
            {a.openChangeRequests > 0 && <p className="mt-3 text-[13px] font-medium text-amber-700">{a.openChangeRequests} change request{a.openChangeRequests === 1 ? "" : "s"} to answer</p>}
            {a.status === "submitted" && <p className="mt-3 text-[13px] text-gray-600">Submitted — the fund administrator is reviewing it.</p>}
            {a.kycExpiresAt && <p className="mt-3 flex items-center gap-1 text-xs text-gray-500"><CalendarClock size={12} /> KYC valid until {fdate(a.kycExpiresAt)}</p>}
            <span className="mt-auto flex items-center gap-1 pt-4 text-[13px] font-medium text-primary-700">{onboarding ? "Continue setup" : "View details"} <ArrowRight size={13} /></span>
          </Link>
        );
      })}
      <Link href="/accounts/new" className="flex min-h-[150px] flex-col items-center justify-center rounded-lg border border-dashed border-gray-400 bg-white px-5 py-4 text-sm font-medium text-primary-700 hover:border-primary-300 hover:bg-primary-100/30">
        <Plus size={20} className="mb-1" /> Add investment account
        <span className="mt-1 text-center text-xs font-normal text-gray-500">Individual, joint or company account</span>
      </Link>
    </div>
  );
}

function PerAccount({ accounts, render }: { accounts: AccountRowLite[]; render: (a: AccountRowLite) => React.ReactNode }) {
  const live = accounts.filter((a) => a.status !== "rejected" && a.status !== "inactive");
  if (!live.length) return <EmptyState icon={Briefcase} title="No investment accounts yet">Bank accounts and access are managed per investment account. <Link href="/accounts/new" className="text-primary-700 hover:underline">Add investment account</Link></EmptyState>;
  return <div className="grid max-w-4xl gap-4">{live.map(render)}</div>;
}

const PROFILE_CATEGORIES = ["kyc", "tax", "subscription", "side_letter", "other"];

function ProfileDocuments({ investorId, accounts }: { investorId: string; accounts: AccountRowLite[] }) {
  const { data: docs, refresh } = useTool<DocRow[]>("list_documents", { investorId, excludeDataRoom: true }, { interval: 0 });
  const [doc, setDoc] = useState<DocRow | null>(null);
  const rows = (docs ?? []).filter((d) => PROFILE_CATEGORIES.includes(d.category));
  const soon = rows.filter((d) => d.expiresAt && d.expiresAt < new Date(Date.now() + 90 * 864e5).toISOString().slice(0, 10));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-gray-600">Identity, tax and signed documents on your profile and accounts. Fund reports and notices are under <Link href="/documents" className="text-primary-700 hover:underline">Documents</Link>.</p>
        <LinkButton href="/documents" size="sm"><Upload size={14} /> Upload a document</LinkButton>
      </div>
      {soon.map((d) => (
        <Alert key={d.id} tone="amber">{d.title} {d.expiresAt! < new Date().toISOString().slice(0, 10) ? "expired" : "expires"} on {fdate(d.expiresAt)}. Please upload a new one.</Alert>
      ))}
      <DataTable
        rows={docs ? rows : undefined}
        rowKey={(d) => d.id}
        onRowClick={setDoc}
        empty={<span className="flex flex-col items-center gap-1 py-4 text-gray-500"><FileText size={18} /> No identity or tax documents yet.</span>}
        columns={[
          { key: "t", header: "Document", cell: (d) => <span className="font-medium text-gray-800">{d.title}</span> },
          { key: "c", header: "Type", cell: (d) => docCategory(d.category) },
          { key: "a", header: "Account", cell: (d) => d.account ?? (accounts.length ? "Profile" : "—") },
          { key: "e", header: "Valid until", cell: (d) => (d.expiresAt ? fdate(d.expiresAt) : "—") },
          { key: "u", header: "Added", align: "right", cell: (d) => fdate(d.uploadedAt) },
        ]}
      />
      <DocumentViewer doc={doc} onClose={() => setDoc(null)} onRead={() => refresh()} />
      <SectionTitle className="pt-2">Need something else?</SectionTitle>
      <p className="text-[13px] text-gray-600">Ask your advisor for tax certificates or account statements via <Link href="/messages?new=1" className="text-primary-700 hover:underline">Messages</Link>.</p>
    </div>
  );
}
