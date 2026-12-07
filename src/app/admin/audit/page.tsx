"use client";

import { CircleAlert, Download, RefreshCw, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { Suspense, useMemo, useState } from "react";
import { ActorChip, DataTable, Input, InvestorSelect, KV, Modal, Segmented, Select, useInvestors, useParam } from "@/components/ops";
import { Button, Card, Page, PageHeader, Spinner, cn, relativeTime, useTool } from "@/components/ui";
import { actorLabel, type AuditEvent } from "@/lib/portal/types";

const show = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : typeof v === "string" ? v : JSON.stringify(v));

interface Integrity {
  events: number;
  ok: boolean;
  detail: string;
  lastHash?: string;
}

/** Where an audited entity lives in the admin portal, when it has a page. */
function entityHref(e: AuditEvent): string | undefined {
  if (!e.entityId) return undefined;
  switch (e.entity) {
    case "investor":
      return `/admin/investors/${e.entityId}`;
    case "account":
      return `/admin/accounts/${e.entityId}`;
    case "subscription":
      return `/admin/subscriptions/${e.entityId}`;
    case "holding":
      return "/admin/holdings";
    case "transaction":
      return "/admin/capital-activity";
    case "proposal":
      return `/admin/proposals/${e.entityId}`;
    case "thread":
      return `/admin/messages?thread=${e.entityId}`;
    case "invite":
      return "/admin/invites";
    case "communication":
      return "/admin/communications";
    case "opportunity":
      return `/admin/opportunities/${e.entityId}`;
    case "approval":
      return "/admin/approvals";
    case "agent":
      return `/admin/agents/${e.entityId}`;
    default:
      return e.investorId ? `/admin/investors/${e.investorId}` : undefined;
  }
}

function csvCell(v: unknown) {
  const s = v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function exportCsv(rows: AuditEvent[], investorName: (id?: string) => string) {
  const header = ["at", "actor_type", "actor", "on_behalf_of", "run_id", "approved_by", "action", "entity", "entity_id", "investor", "on_behalf_of_investor", "summary", "changes", "hash"];
  const lines = rows.map((e) =>
    [
      e.at,
      e.actor.type,
      e.actor.name,
      e.actor.onBehalfOf ?? "",
      e.actor.runId ?? "",
      e.approvedBy?.name ?? "",
      e.action,
      e.entity,
      e.entityId ?? "",
      e.investorId ? investorName(e.investorId) : "",
      e.onBehalfOfInvestor ? "yes" : "",
      e.summary,
      e.changes?.map((c) => `${c.field}: ${show(c.from)} -> ${show(c.to)}`).join("; ") ?? "",
      e.hash ?? "",
    ]
      .map(csvCell)
      .join(","),
  );
  const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `audit-log-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function IntegrityCard() {
  const { data, refresh } = useTool<Integrity>("verify_audit_integrity", {}, { interval: 60000 });
  const [checkedAt, setCheckedAt] = useState(() => new Date().toISOString());
  return (
    <Card className={cn("mt-5 flex flex-wrap items-start gap-3 px-5 py-4", data && !data.ok && "border-danger/30 bg-danger-soft")}>
      {!data ? (
        <Spinner />
      ) : data.ok ? (
        <ShieldCheck size={20} className="mt-0.5 shrink-0 text-accent" />
      ) : (
        <CircleAlert size={20} className="mt-0.5 shrink-0 text-danger" />
      )}
      {data && (
        <div className="min-w-0 flex-1">
          <p className={cn("font-medium", data.ok ? "text-ink" : "text-danger")}>{data.ok ? "Integrity check passed" : "Integrity problem found"}</p>
          <p className={cn("mt-0.5 text-[13px]", data.ok ? "text-muted" : "text-danger")}>
            {data.detail}. Every event carries a SHA-256 hash of the previous event&apos;s hash and its own content, so a changed, removed or re-ordered event breaks the chain.
          </p>
          <p className="mt-1 font-mono text-[11px] text-faint">
            Latest seal {data.lastHash?.slice(0, 16)}… · checked {relativeTime(checkedAt)}
          </p>
        </div>
      )}
      <Button
        size="sm"
        onClick={() => {
          refresh();
          setCheckedAt(new Date().toISOString());
        }}
      >
        <RefreshCw size={13} /> Verify now
      </Button>
    </Card>
  );
}

function EventDrawer({ event, onClose, investorName }: { event: AuditEvent | null; onClose: () => void; investorName: (id?: string) => string }) {
  if (!event) return null;
  const href = entityHref(event);
  return (
    <Modal open onClose={onClose} title={<span className="font-mono text-[14px]">{event.action}</span>} width="max-w-2xl">
      <div className="space-y-5">
        <p className="text-[14px] text-ink">{event.summary}</p>
        <KV
          items={[
            ["When", new Date(event.at).toLocaleString("en-GB")],
            ["Actor", <ActorChip key="a" actor={event.actor} />],
            ["Actor type", event.actor.type === "user" ? "Person" : event.actor.type === "agent" ? "AI agent" : event.actor.type === "api" ? "API client" : "System"],
            ...(event.actor.onBehalfOf ? ([["On behalf of", event.actor.onBehalfOf]] as [string, string][]) : []),
            ...(event.actor.runId ? ([["Agent run", <Link key="r" href={`/admin/runs/${event.actor.runId}`} className="text-accent hover:underline">{event.actor.runId}</Link>]] as [string, React.ReactNode][]) : []),
            ["Approved by", event.approvedBy ? actorLabel(event.approvedBy) : "—"],
            ["Entity", href ? <Link key="e" href={href} className="text-accent hover:underline">{event.entity} {event.entityId}</Link> : `${event.entity} ${event.entityId ?? ""}`],
            ["Investor", event.investorId ? investorName(event.investorId) : "—"],
            ["On behalf of investor", event.onBehalfOfInvestor ? "Yes — an advisor (or agent) acted for the investor" : "—"],
          ]}
        />
        {event.changes && event.changes.length > 0 && (
          <div>
            <p className="mb-2 text-[12px] font-medium text-ink-soft">Field changes</p>
            <div className="overflow-hidden rounded-lg border border-line">
              <table className="w-full text-[12.5px]">
                <thead>
                  <tr className="bg-subtle text-left text-muted">
                    <th className="px-3 py-1.5 font-medium">Field</th>
                    <th className="px-3 py-1.5 font-medium">Before</th>
                    <th className="px-3 py-1.5 font-medium">After</th>
                  </tr>
                </thead>
                <tbody>
                  {event.changes.map((c) => (
                    <tr key={c.field} className="border-t border-line align-top">
                      <td className="px-3 py-1.5 font-mono text-[11.5px] text-ink-soft">{c.field}</td>
                      <td className="break-all px-3 py-1.5 text-muted line-through decoration-faint">{show(c.from)}</td>
                      <td className="break-all px-3 py-1.5 text-ink">{show(c.to)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        <div className="rounded-lg bg-subtle px-3 py-2 font-mono text-[11px] text-muted">
          <p>id {event.id}</p>
          <p className="break-all">prev {event.prevHash ?? "—"}</p>
          <p className="break-all">hash {event.hash ?? "—"}</p>
        </div>
      </div>
    </Modal>
  );
}

function Audit() {
  const [investorId, setInvestorId] = useParam("investor", "");
  const [actorType, setActorType] = useParam("actor", "all");
  const [entity, setEntity] = useParam("entity", "");
  const [action, setAction] = useParam("action", "");
  const [from, setFrom] = useParam("from", "");
  const [to, setTo] = useParam("to", "");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<AuditEvent | null>(null);
  const investors = useInvestors();
  const investorName = (id?: string) => investors?.find((f) => f.id === id)?.name ?? id ?? "";
  // Unfiltered sample for the entity and action option lists.
  const { data: all } = useTool<AuditEvent[]>("get_audit_trail", { limit: 500 }, { interval: 30000 });
  const { data } = useTool<AuditEvent[]>(
    "get_audit_trail",
    { investorId: investorId || undefined, actorType: actorType === "all" ? undefined : actorType, entity: entity || undefined, action: action || undefined, from: from || undefined, to: to || undefined, limit: 500 },
    { interval: 5000 },
  );
  const entities = useMemo(() => [...new Set((all ?? []).map((e) => e.entity))].sort(), [all]);
  const prefixes = useMemo(() => [...new Set((all ?? []).map((e) => `${e.action.split(".")[0]}.`))].sort(), [all]);
  const rows = data?.filter((e) => {
    const day = e.at.slice(0, 10);
    if (from && day < from) return false;
    if (to && day > to) return false;
    if (q && !`${e.summary} ${e.actor.name} ${e.action} ${e.entityId ?? ""}`.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  });
  return (
    <Page wide>
      <PageHeader
        title="Audit log"
        subtitle="Append-only, hash-chained record of every change: who did it (person, AI agent or API client), on whose behalf, who approved it, when, and for configuration and master-data edits the old and new values."
        actions={
          <Button onClick={() => rows && exportCsv(rows, investorName)} disabled={!rows?.length}>
            <Download size={14} /> Export CSV
          </Button>
        }
      />
      <IntegrityCard />
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <Segmented
          value={actorType}
          onChange={setActorType}
          options={[
            { value: "all", label: "All" },
            { value: "user", label: "People" },
            { value: "agent", label: "AI agents" },
            { value: "api", label: "API" },
            { value: "system", label: "System" },
          ]}
        />
        <InvestorSelect value={investorId} onChange={setInvestorId} allowAll />
        <Select value={entity} onChange={(e) => setEntity(e.target.value)} className="w-auto min-w-[160px]">
          <option value="">All entities</option>
          {entities.map((x) => (
            <option key={x} value={x}>
              {x.replace(/_/g, " ")}
            </option>
          ))}
        </Select>
        <Select value={action} onChange={(e) => setAction(e.target.value)} className="w-auto min-w-[160px]">
          <option value="">All actions</option>
          {prefixes.map((x) => (
            <option key={x} value={x}>
              {x}*
            </option>
          ))}
        </Select>
        <div className="flex items-center gap-1.5 text-[12px] text-muted">
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-[150px]" aria-label="From" />
          –
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-[150px]" aria-label="To" />
        </div>
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search summary…" className="w-56" />
        {rows && <span className="text-[12px] text-muted">{rows.length} events{data && data.length >= 500 ? " (latest 500)" : ""}</span>}
      </div>
      <DataTable
        className="mt-3"
        dense
        rows={rows}
        rowKey={(r) => r.id}
        onRowClick={setOpen}
        empty="No events match these filters."
        columns={[
          { key: "at", header: "When", cell: (r) => <span className="whitespace-nowrap text-muted">{new Date(r.at).toLocaleString("en-GB")}</span>, sortValue: (r) => r.at },
          { key: "who", header: "Actor", cell: (r) => <ActorChip actor={r.actor} approvedBy={r.approvedBy} />, sortValue: (r) => r.actor.name.toLowerCase() },
          { key: "a", header: "Action", cell: (r) => <span className="font-mono text-[11px] text-ink-soft">{r.action}</span>, sortValue: (r) => r.action },
          { key: "f", header: "Investor", cell: (r) => <span className="whitespace-nowrap">{r.investorId ? investorName(r.investorId) : ""}{r.onBehalfOfInvestor ? " (on behalf)" : ""}</span> },
          {
            key: "s",
            header: "Summary",
            cell: (r) => (
              <div className="space-y-0.5">
                <span className="text-ink">{r.summary}</span>
                {r.changes && r.changes.length > 0 && <span className="block text-[11.5px] text-muted">{r.changes.length} field change{r.changes.length === 1 ? "" : "s"}: {r.changes.map((c) => c.field).join(", ")}</span>}
              </div>
            ),
            sortValue: (r) => r.summary.toLowerCase(),
          },
          { key: "h", header: "Seal", cell: (r) => <span className="font-mono text-[10.5px] text-faint" title={r.hash}>{r.hash?.slice(0, 8) ?? "—"}</span>, sortable: false },
        ]}
      />
      <EventDrawer event={open} onClose={() => setOpen(null)} investorName={investorName} />
    </Page>
  );
}

export default function AuditPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Audit />
    </Suspense>
  );
}
