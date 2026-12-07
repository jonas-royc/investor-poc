"use client";

import { CheckCheck, FileText, Search, Sparkles, Upload } from "lucide-react";
import { Suspense, useMemo, useState } from "react";
import { FullPageSpinner, useCopilotContext, usePortalContext } from "@/components/portal";
import { Alert, DataTable, Field, Input, Segmented, Select, fdate, useParam } from "@/components/ops";
import { Button, EmptyState, Page, PageHeader, callTool, cn, useTool } from "@/components/ui";
import { UploadFilesModal } from "@/components/documents/UploadFilesModal";
import { DocumentViewer, docCategory, type AccountRowLite, type DocRow } from "@/components/investor/shared";

const UPLOAD_CATEGORIES = [
  { value: "kyc", label: "Identity / KYC document" },
  { value: "tax", label: "Tax document" },
  { value: "subscription", label: "Signed form" },
  { value: "other", label: "Other" },
];
const KYC_TYPES = [
  { value: "passport", label: "Passport" },
  { value: "national_id", label: "National ID card" },
  { value: "proof_of_address", label: "Proof of address" },
  { value: "bank_statement", label: "Bank statement" },
  { value: "source_of_wealth_evidence", label: "Source of wealth evidence" },
];

export default function DocumentsPage() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <Documents />
    </Suspense>
  );
}

function Documents() {
  const { investorId, accountId: ctxAccount, isImpersonating, investorName } = usePortalContext();
  const [q, setQ] = useParam("q", "");
  const [account, setAccount] = useParam("account", "");
  const [category, setCategory] = useParam("category", "");
  const [fund, setFund] = useParam("fund", "");
  const [show, setShow] = useParam("show", "all");
  const [includeDataRoom, setIncludeDataRoom] = useState(false);
  const { data: docs, refresh } = useTool<DocRow[]>(investorId ? "list_documents" : null, { investorId, excludeDataRoom: !includeDataRoom }, { interval: 30000 });
  const { data: accounts } = useTool<AccountRowLite[]>(investorId ? "list_accounts" : null, { investorId }, { interval: 0 });
  const [doc, setDoc] = useState<DocRow | null>(null);
  const [upload, setUpload] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useCopilotContext(investorId ? { investorId, label: "Documents" } : null);

  const effectiveAccount = account || "";
  const funds = useMemo(() => [...new Map((docs ?? []).filter((d) => d.opportunityId).map((d) => [d.opportunityId!, d.opportunity ?? d.opportunityId!])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [docs]);
  const categories = useMemo(() => [...new Set((docs ?? []).map((d) => d.category))].sort(), [docs]);
  const rows = (docs ?? []).filter(
    (d) =>
      (!q || `${d.title} ${d.opportunity ?? ""} ${docCategory(d.category)}`.toLowerCase().includes(q.toLowerCase())) &&
      (!effectiveAccount || d.accountId === effectiveAccount) &&
      (!category || d.category === category) &&
      (!fund || d.opportunityId === fund) &&
      (show !== "unread" || !d.read),
  );
  const unread = (docs ?? []).filter((d) => !d.read && d.category !== "data_room").length;

  const markAll = async () => {
    setBusy(true);
    const r = await callTool<{ updated: number }>("mark_documents_read", { all: true, investorId });
    setBusy(false);
    setMsg(r.ok ? `Marked ${r.data.updated} document${r.data.updated === 1 ? "" : "s"} as read.` : r.error);
    refresh();
  };

  if (!docs) return <FullPageSpinner />;
  return (
    <Page wide>
      <PageHeader
        title="Documents"
        subtitle={`Notices, reports, statements and the documents you shared${unread ? ` · ${unread} unread` : ""}`}
        actions={
          <div className="flex gap-2">
            {unread > 0 && !isImpersonating && (
              <Button size="sm" onClick={markAll} busy={busy}>
                <CheckCheck size={14} /> Mark all as read
              </Button>
            )}
            <Button size="sm" variant="primary" onClick={() => setUpload(true)}>
              <Upload size={14} /> Upload document
            </Button>
          </div>
        }
      />
      {msg && <Alert tone="green" className="mt-4">{msg}</Alert>}
      <div className="mt-5 mb-4 flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search documents" className="w-60 pl-9" />
        </div>
        <Select value={account} onChange={(e) => setAccount(e.target.value)} className="w-auto">
          <option value="">All accounts</option>
          {(accounts ?? []).map((a) => (
            <option key={a.id} value={a.id}>{a.name} ({a.number})</option>
          ))}
        </Select>
        <Select value={category} onChange={(e) => setCategory(e.target.value)} className="w-auto">
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c} value={c}>{docCategory(c)}</option>
          ))}
        </Select>
        <Select value={fund} onChange={(e) => setFund(e.target.value)} className="w-auto">
          <option value="">All funds</option>
          {funds.map(([id, name]) => (
            <option key={id} value={id}>{name}</option>
          ))}
        </Select>
        <Segmented value={show} onChange={setShow} options={[{ value: "all", label: "All" }, { value: "unread", label: `Unread${unread ? ` (${unread})` : ""}` }]} />
        <label className="ml-1 flex items-center gap-1.5 text-[13px] text-gray-600">
          <input type="checkbox" checked={includeDataRoom} onChange={(e) => setIncludeDataRoom(e.target.checked)} className="accent-primary-600" /> Include fund data rooms
        </label>
      </div>
      {docs.length === 0 ? (
        <EmptyState icon={FileText} title="No documents yet">Capital call and distribution notices, quarterly reports and statements appear here as soon as they are published. You can also upload documents for your advisor.</EmptyState>
      ) : (
        <DataTable
          rows={rows}
          rowKey={(d) => d.id}
          onRowClick={setDoc}
          empty={show === "unread" ? "You have read everything. Nice." : "No documents match these filters."}
          columns={[
            { key: "dot", header: "", width: "w-6", cell: (d) => <span className={cn("block size-2 rounded-full", d.read ? "bg-transparent" : "bg-primary-600")} title={d.read ? undefined : "Unread"} /> },
            {
              key: "title",
              header: "Document",
              sortValue: (d) => d.title,
              cell: (d) => (
                <span className="flex items-center gap-2">
                  <FileText size={15} className="shrink-0 text-gray-500" />
                  <span className={cn("truncate", d.read ? "text-gray-700" : "font-medium text-gray-800")}>{d.title}</span>
                  {d.hasSummary && <Sparkles size={13} className="shrink-0 text-primary-600" aria-label="Plain-language summary available" />}
                </span>
              ),
            },
            { key: "cat", header: "Category", cell: (d) => <span className="text-gray-600">{docCategory(d.category)}</span> },
            { key: "fund", header: "Fund", cell: (d) => <span className="text-gray-600">{d.opportunity ?? "—"}</span> },
            { key: "acc", header: "Account", cell: (d) => <span className="text-gray-600">{d.account ?? "—"}</span> },
            { key: "from", header: "From", cell: (d) => <span className="text-gray-600">{d.uploadedByName ?? "—"}</span> },
            { key: "date", header: "Date", align: "right", sortValue: (d) => d.date ?? d.uploadedAt, cell: (d) => fdate(d.date ?? d.uploadedAt) },
          ]}
        />
      )}
      <DocumentViewer doc={doc} onClose={() => setDoc(null)} onRead={() => refresh()} />
      <UploadDialog open={upload} onClose={() => setUpload(false)} accounts={accounts ?? []} defaultAccount={account || ctxAccount || ""} investorId={investorId} onboarding={isImpersonating ? `on behalf of ${investorName}` : undefined} onDone={() => (refresh(), setMsg("Uploaded. Your advisor has been notified."))} />
    </Page>
  );
}

function UploadDialog({ open, onClose, accounts, defaultAccount, investorId, onboarding, onDone }: { open: boolean; onClose: () => void; accounts: AccountRowLite[]; defaultAccount: string; investorId?: string | null; onboarding?: string; onDone: () => void }) {
  const [category, setCategory] = useState("other");
  const [kycType, setKycType] = useState("passport");
  const [accountId, setAccountId] = useState(defaultAccount);
  const [title, setTitle] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  return (
    <UploadFilesModal
      open={open}
      onClose={onClose}
      title="Upload document"
      intro={<>Share a document with your advisor{onboarding ? ` (${onboarding})` : ""} — for example a new passport, proof of address or a signed form. PDF or text files up to 32 MB.</>}
      allowPaste={false}
      extra={
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Type">
            <Select value={category} onChange={(e) => setCategory(e.target.value)}>
              {UPLOAD_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </Select>
          </Field>
          {category === "kyc" ? (
            <Field label="Document">
              <Select value={kycType} onChange={(e) => setKycType(e.target.value)}>
                {KYC_TYPES.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </Select>
            </Field>
          ) : (
            <Field label="Title (optional)">
              <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Defaults to the file name" />
            </Field>
          )}
          <Field label="Belongs to">
            <Select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">My profile (all accounts)</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.name} ({a.number})</option>
              ))}
            </Select>
          </Field>
          {category === "kyc" && (kycType === "passport" || kycType === "national_id") && (
            <Field label="Expiry date">
              <Input type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
            </Field>
          )}
        </div>
      }
      onUpload={async (fileIds) => {
        const r = await callTool("upload_document", {
          fileIds,
          category,
          kycType: category === "kyc" ? kycType : undefined,
          title: category === "kyc" ? KYC_TYPES.find((k) => k.value === kycType)?.label : title || undefined,
          accountId: accountId || undefined,
          investorId: accountId ? undefined : investorId ?? undefined,
          expiresAt: expiresAt || undefined,
        });
        if (!r.ok) return r.error;
        onDone();
        return null;
      }}
    />
  );
}
