"use client";

import { AlertTriangle, CalendarClock, ClipboardCheck, FileWarning, MessageSquareWarning, Plus, Search, Sparkles } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { DataTable, Modal, Pill, Progress, Segmented, Select, Stat, StatusPill, fdate, useParam } from "@/components/ops";
import { Button, Card, EmptyState, SectionTitle, Spinner, cn, relativeTime, useTool } from "@/components/ui";
import { KYC_TYPE_LABELS } from "@/lib/portal/workflows/index";
import type { KycDocType } from "@/lib/portal/types";
import { NewAccountForm } from "./NewAccountForm";
import { typeLabel } from "./shared";
import type { PipelineRow } from "./types";

type Column = PipelineRow["column"];
const COLUMNS: { key: Column; label: string; hint: string }[] = [
  { key: "not_started", label: "Not started", hint: "Account created, nothing answered" },
  { key: "in_progress", label: "In progress", hint: "Investor or advisor filling in" },
  { key: "changes_requested", label: "Changes requested", hint: "Waiting on the investor" },
  { key: "with_gp", label: "With the GP", hint: "KYC package submitted" },
  { key: "approved", label: "Approved", hint: "KYC accepted by the GP" },
];

interface PipelineResult {
  counts: Record<string, number>;
  rows: PipelineRow[];
}

const stalledTone = (r: PipelineRow) => (r.column === "approved" || r.column === "closed" ? "text-gray-500" : r.daysStalled >= 14 ? "text-red-700" : r.daysStalled >= 7 ? "text-amber-700" : "text-gray-600");

function PrefillBadge({ p }: { p: PipelineRow["prefill"] }) {
  if (!p) return null;
  if (p.status === "reading" || p.status === "queued") return <Pill tone="blue"><Sparkles size={10} /> Reading</Pill>;
  if (p.pending) return <Pill tone="blue"><Sparkles size={10} /> {p.pending} suggested</Pill>;
  if (p.status === "failed") return <Pill tone="red">Prefill failed</Pill>;
  return null;
}

function PrecheckBadge({ p }: { p: PipelineRow["precheck"] }) {
  if (!p) return null;
  if (p.screeningHits) return <Pill tone="red"><AlertTriangle size={10} /> {p.screeningHits} screening hit{p.screeningHits === 1 ? "" : "s"}</Pill>;
  if (p.attention) return <Pill tone="amber"><ClipboardCheck size={10} /> {p.attention} to check</Pill>;
  return <Pill tone="green"><ClipboardCheck size={10} /> Pre-check clear</Pill>;
}

/** /admin/onboarding: every onboarding by stage, as a board or a table. */
export function OnboardingPipeline() {
  const [view, setView] = useParam("view", "board");
  const [workflow, setWorkflow] = useState("");
  const [stalled, setStalled] = useState("");
  const { data } = useTool<PipelineResult>("list_onboarding_pipeline", { includeApproved: true, workflowKey: workflow || undefined, stalledDays: stalled ? Number(stalled) : undefined }, { interval: 15000 });
  const rows = data?.rows;
  const active = rows?.filter((r) => r.column !== "approved" && r.column !== "closed") ?? [];
  const stalledCount = active.filter((r) => r.daysStalled >= 7 && r.column !== "with_gp").length;
  const attention = active.filter((r) => (r.precheck?.attention ?? 0) > 0 || (r.precheck?.screeningHits ?? 0) > 0).length;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Onboardings open" value={rows ? active.length : "—"} sub={`${data?.counts.changes_requested ?? 0} waiting on investors`} />
        <Stat label="With the GP" value={data?.counts.with_gp ?? "—"} sub="KYC packages submitted" />
        <Stat label="Stalled 7+ days" value={rows ? stalledCount : "—"} tone={stalledCount ? "danger" : undefined} sub="No change for a week" />
        <Stat label="Pre-check attention" value={rows ? attention : "—"} sub="Briefs with points to check" />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Segmented options={[{ value: "board", label: "Board" }, { value: "table", label: "Table" }]} value={view} onChange={setView} />
        <Select className="w-44" value={workflow} onChange={(e) => setWorkflow(e.target.value)}>
          <option value="">All workflows</option>
          <option value="royc">ROYC</option>
          <option value="isquared-aut">iSquared AUT</option>
        </Select>
        <Select className="w-44" value={stalled} onChange={(e) => setStalled(e.target.value)}>
          <option value="">Any activity</option>
          <option value="3">Stalled 3+ days</option>
          <option value="7">Stalled 7+ days</option>
          <option value="14">Stalled 14+ days</option>
        </Select>
      </div>
      {!rows ? (
        <Spinner />
      ) : view === "table" ? (
        <PipelineTable rows={rows} />
      ) : (
        <div className="grid gap-4 overflow-x-auto pb-2 lg:grid-cols-5">
          {COLUMNS.map((c) => {
            const items = rows.filter((r) => r.column === c.key);
            return (
              <div key={c.key} className="min-w-[240px] rounded-lg border border-gray-200 bg-gray-50">
                <div className="border-b border-gray-200 px-3 py-2.5">
                  <p className="flex items-center justify-between text-sm font-semibold text-gray-800">
                    {c.label} <span className="rounded-full bg-white px-2 text-xs font-medium text-gray-600">{items.length}</span>
                  </p>
                  <p className="text-[11px] text-gray-500">{c.hint}</p>
                </div>
                <div className="space-y-2 p-2">
                  {items.length === 0 && <p className="px-2 py-6 text-center text-xs text-gray-400">Nothing here</p>}
                  {items.map((r) => (
                    <Link key={r.id} href={`/admin/accounts/${r.id}`} className="block rounded-md border border-gray-200 bg-white p-3 shadow-sm transition-colors hover:border-primary-400">
                      <p className="truncate text-sm font-medium text-gray-800">{r.name}</p>
                      <p className="truncate text-xs text-gray-500">
                        {r.investor} · {typeLabel(r.accountType, r.entityType)} · {r.workflowKey === "royc" ? "ROYC" : "iSquared"}
                      </p>
                      {c.key !== "approved" && (
                        <>
                          <Progress value={r.completion / 100} className="mt-2" />
                          <p className="mt-1 flex items-center justify-between text-[11px] text-gray-500">
                            <span className="truncate">{r.column === "with_gp" ? (r.gpStatus ? `GP: ${r.gpStatus.replace(/_/g, " ")}` : "Sent") : r.nextStep ? `Next: ${r.nextStep}` : `${r.completed}/${r.total}`}</span>
                            <span className={cn("shrink-0", stalledTone(r))}>{r.daysStalled}d</span>
                          </p>
                        </>
                      )}
                      {c.key === "approved" && r.kycExpiresAt && <p className="mt-1 text-[11px] text-gray-500">KYC valid until {fdate(r.kycExpiresAt)}</p>}
                      <div className="mt-2 flex flex-wrap gap-1">
                        {r.openChangeRequests > 0 && <Pill tone="amber"><MessageSquareWarning size={10} /> {r.openChangeRequests} open</Pill>}
                        {r.missingDocuments > 0 && c.key !== "approved" && <Pill tone="gray"><FileWarning size={10} /> {r.missingDocuments} doc{r.missingDocuments === 1 ? "" : "s"} missing</Pill>}
                        <PrefillBadge p={r.prefill} />
                        <PrecheckBadge p={r.precheck} />
                      </div>
                    </Link>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function PipelineTable({ rows }: { rows: PipelineRow[] }) {
  return (
    <Card className="overflow-hidden">
      <DataTable
        rows={rows}
        rowKey={(r) => r.id}
        href={(r) => `/admin/accounts/${r.id}`}
        empty={<EmptyState icon={ClipboardCheck} title="No onboardings match" />}
        columns={[
          { key: "name", header: "Account", cell: (r) => (<div className="min-w-0"><p className="truncate font-medium text-gray-800">{r.name}</p><p className="truncate text-xs text-gray-500">{r.number} · {r.investor}</p></div>), sortValue: (r) => r.name },
          { key: "type", header: "Type", cell: (r) => <span className="text-gray-700">{typeLabel(r.accountType, r.entityType)} · {r.workflowKey === "royc" ? "ROYC" : "iSquared"}</span> },
          { key: "stage", header: "Stage", cell: (r) => <StatusPill status={r.status} />, sortValue: (r) => COLUMNS.findIndex((c) => c.key === r.column) },
          { key: "progress", header: "Progress", width: "140px", cell: (r) => (<div><Progress value={r.completion / 100} /><p className="mt-0.5 text-[11px] text-gray-500">{r.completed}/{r.total}{r.nextStep && r.column !== "approved" ? ` · ${r.nextStep}` : ""}</p></div>), sortValue: (r) => r.completion },
          { key: "stalled", header: "Days stalled", align: "right", cell: (r) => <span className={stalledTone(r)}>{r.daysStalled}</span>, sortValue: (r) => r.daysStalled },
          { key: "docs", header: "Missing docs", align: "right", cell: (r) => (r.missingDocuments ? r.missingDocuments : <span className="text-gray-400">0</span>), sortValue: (r) => r.missingDocuments },
          { key: "flags", header: "Prefill · pre-check", cell: (r) => (<div className="flex flex-wrap gap-1">{r.openChangeRequests > 0 && <Pill tone="amber">{r.openChangeRequests} CR</Pill>}<PrefillBadge p={r.prefill} /><PrecheckBadge p={r.precheck} /></div>), sortable: false },
          { key: "updated", header: "Last change", cell: (r) => <span className="text-gray-600">{relativeTime(r.updatedAt)}</span>, sortValue: (r) => r.updatedAt },
        ]}
      />
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------------------------

interface ExpiringResult {
  today: string;
  until: string;
  accounts: { accountId: string; number: string; name: string; investor: string; kycExpiresAt: string; daysLeft: number; expired: boolean }[];
  documents: { documentId: string; title: string; kycType?: KycDocType; accountId?: string; account?: string; investor: string; expiresAt: string; daysLeft: number; expired: boolean }[];
}

/** /admin/accounts: every investment account with filters, expiring KYC and a "new account" flow. */
export function AccountsList() {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [type, setType] = useState("");
  const [workflow, setWorkflow] = useState("");
  const [creating, setCreating] = useState(false);
  const { data } = useTool<PipelineResult>("list_onboarding_pipeline", { includeApproved: true }, { interval: 0 });
  const { data: exp } = useTool<ExpiringResult>("list_expiring_kyc", { days: 120 }, { interval: 0 });
  const rows = useMemo(() => {
    const s = q.toLowerCase();
    return data?.rows
      .filter((r) => (!s || [r.name, r.number, r.investor].some((x) => x.toLowerCase().includes(s))) && (!status || r.status === status) && (!type || r.accountType === type) && (!workflow || r.workflowKey === workflow))
      .sort((x, y) => x.number.localeCompare(y.number));
  }, [data, q, status, type, workflow]);
  const expiringCount = (exp?.accounts.length ?? 0) + (exp?.documents.length ?? 0);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search size={14} className="absolute top-1/2 left-3 -translate-y-1/2 text-gray-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search account, number or investor" className="h-9 w-full rounded-md border border-gray-300 pr-3 pl-8 text-sm" />
        </div>
        <Select className="w-44" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {["draft", "onboarding", "changes_requested", "submitted", "approved", "rejected", "inactive"].map((s) => (
            <option key={s} value={s}>{s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase())}</option>
          ))}
        </Select>
        <Select className="w-36" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">All types</option>
          <option value="individual">Individual</option>
          <option value="joint">Joint</option>
          <option value="entity">Entity</option>
        </Select>
        <Select className="w-40" value={workflow} onChange={(e) => setWorkflow(e.target.value)}>
          <option value="">All workflows</option>
          <option value="royc">ROYC</option>
          <option value="isquared-aut">iSquared AUT</option>
        </Select>
        <Button variant="primary" onClick={() => setCreating(true)}><Plus size={14} /> New account</Button>
      </div>
      <Card className="overflow-hidden">
        <DataTable
          rows={rows}
          rowKey={(r) => r.id}
          href={(r) => `/admin/accounts/${r.id}`}
          empty={<EmptyState icon={Search} title="No accounts match">Clear the filters or create an account for an investor.</EmptyState>}
          columns={[
            { key: "number", header: "Number", width: "120px", cell: (r) => <span className="whitespace-nowrap tabular-nums text-gray-600">{r.number}</span> },
            { key: "name", header: "Account", cell: (r) => <span className="font-medium text-gray-800">{r.name}</span> },
            { key: "investor", header: "Investor", cell: (r) => <span className="text-gray-700">{r.investor}</span> },
            { key: "type", header: "Type", cell: (r) => <span className="text-gray-700">{typeLabel(r.accountType, r.entityType)}</span> },
            { key: "workflow", header: "Workflow", cell: (r) => <span className="text-gray-700">{r.workflowKey === "royc" ? "ROYC" : "iSquared AUT"}</span> },
            { key: "status", header: "Status", cell: (r) => <StatusPill status={r.status} /> },
            { key: "progress", header: "Onboarding", width: "130px", cell: (r) => (r.column === "approved" || r.column === "closed" ? <span className="text-xs text-gray-500">Done</span> : <div><Progress value={r.completion / 100} /><p className="mt-0.5 text-[11px] text-gray-500">{r.completed}/{r.total}</p></div>), sortValue: (r) => r.completion },
            { key: "kyc", header: "KYC valid until", cell: (r) => (r.kycExpiresAt ? <span className={cn(r.kycExpiresAt < (exp?.today ?? "") ? "text-red-700" : "text-gray-700")}>{fdate(r.kycExpiresAt)}</span> : <span className="text-gray-400">—</span>), sortValue: (r) => r.kycExpiresAt ?? "" },
            { key: "risk", header: "Risk", cell: (r) => (r.riskRating ? <Pill tone={r.riskRating === "high" ? "red" : r.riskRating === "medium" ? "amber" : "green"}>{r.riskRating}</Pill> : <span className="text-gray-400">—</span>) },
          ]}
        />
      </Card>
      <Card className="p-5">
        <SectionTitle>
          <CalendarClock size={16} /> KYC expiring in the next 120 days
        </SectionTitle>
        {!exp ? (
          <Spinner />
        ) : expiringCount === 0 ? (
          <p className="text-sm text-gray-500">No account KYC or identity documents expire before {fdate(exp.until)}.</p>
        ) : (
          <ul className="divide-y divide-gray-200 text-sm">
            {exp.accounts.map((a) => (
              <li key={a.accountId} className="flex flex-wrap items-center gap-3 py-2">
                <Link href={`/admin/accounts/${a.accountId}`} className="font-medium text-gray-800 hover:text-primary-700">{a.name}</Link>
                <span className="text-gray-500">{a.investor} · account KYC</span>
                <span className={cn("ml-auto", a.expired ? "text-red-700" : a.daysLeft < 30 ? "text-amber-700" : "text-gray-600")}>{a.expired ? `Expired ${fdate(a.kycExpiresAt)}` : `${fdate(a.kycExpiresAt)} · ${a.daysLeft} days`}</span>
              </li>
            ))}
            {exp.documents.map((d) => (
              <li key={d.documentId} className="flex flex-wrap items-center gap-3 py-2">
                {d.accountId ? <Link href={`/admin/accounts/${d.accountId}?tab=documents`} className="font-medium text-gray-800 hover:text-primary-700">{d.title}</Link> : <span className="font-medium text-gray-800">{d.title}</span>}
                <span className="text-gray-500">{d.investor}{d.account ? ` · ${d.account}` : ""} · {d.kycType ? KYC_TYPE_LABELS[d.kycType] : "KYC document"}</span>
                <span className={cn("ml-auto", d.expired ? "text-red-700" : d.daysLeft < 30 ? "text-amber-700" : "text-gray-600")}>{d.expired ? `Expired ${fdate(d.expiresAt)}` : `${fdate(d.expiresAt)} · ${d.daysLeft} days`}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <NewAccountModal open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}

function NewAccountModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [investorId, setInvestorId] = useState("");
  const { data: investors } = useTool<{ id: string; name: string; clientNumber?: string }[]>("list_investors", {}, { interval: 0 });
  return (
    <Modal open={open} onClose={onClose} title="New investment account" width="max-w-3xl">
      <div className="space-y-5">
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-gray-700">Investor</span>
          <Select value={investorId} onChange={(e) => setInvestorId(e.target.value)}>
            <option value="">Choose the investor…</option>
            {investors?.map((i) => (
              <option key={i.id} value={i.id}>{i.name}{i.clientNumber ? ` · ${i.clientNumber}` : ""}</option>
            ))}
          </Select>
        </label>
        {investorId ? <NewAccountForm key={investorId} investorId={investorId} linkFor={(r) => `/admin/accounts/${r.accountId}/onboarding/${r.nextStepId}`} onCreated={onClose} /> : <p className="text-sm text-gray-500">The account opens in the onboarding wizard, where you fill it in on the investor's behalf or leave it for them.</p>}
      </div>
    </Modal>
  );
}
