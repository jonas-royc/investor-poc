"use client";

import { ExternalLink, Mail, MailOpen } from "lucide-react";
import { Suspense, useState } from "react";
import { FilterBar, SearchBox, plural } from "@/components/admin/shared";
import { ActorChip, Pill, Select, useParam } from "@/components/ops";
import { BASE } from "@/lib/base";
import { Card, EmptyState, Page, PageHeader, Spinner, cn, relativeTime, useTool } from "@/components/ui";
import type { Actor } from "@/lib/portal/types";

interface Mailx {
  id: string;
  to: string;
  toName?: string;
  investorId?: string;
  investor?: string;
  subject: string;
  body: string;
  at: string;
  kind: string;
  sentBy: Actor;
  link?: string;
  refId?: string;
}

const KIND_LABEL: Record<string, string> = {
  invite: "Invitation",
  invite_reminder: "Invite reminder",
  onboarding_reminder: "Onboarding reminder",
  kyc_changes_requested: "KYC changes requested",
  kyc_approved: "KYC approved",
  capital_call_notice: "Capital call notice",
  capital_call_reminder: "Capital call reminder",
  distribution_notice: "Distribution notice",
  report_available: "Report available",
  proposal: "Proposal",
  communication: "Communication",
  message_notification: "New message",
  subscription_update: "Subscription update",
};
const kindLabel = (k: string) => KIND_LABEL[k] ?? k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

function OutboxPage() {
  const [q, setQ] = useState("");
  const [kind, setKind] = useParam("kind", "");
  const [sel, setSel] = useParam("id", "");
  const { data } = useTool<Mailx[]>("list_outbox", { limit: 500 }, { interval: 10000 });
  const all = data ?? [];
  const kinds = [...new Set(all.map((m) => m.kind))].sort();
  const rows = all.filter((m) => (!kind || m.kind === kind) && (!q || `${m.to} ${m.toName ?? ""} ${m.subject} ${m.investor ?? ""}`.toLowerCase().includes(q.toLowerCase())));
  const current = rows.find((m) => m.id === sel) ?? rows[0];
  return (
    <Page wide>
      <PageHeader title="Outbox" subtitle="Every email the portal has sent to investors and prospects. Emails are simulated — nothing leaves the demo — but links work, so you can open an invitation from here." />
      <FilterBar active={Boolean(q || kind)} onClear={() => (setQ(""), setKind(""))}>
        <SearchBox value={q} onChange={setQ} placeholder="Search recipient or subject" />
        <Select value={kind} onChange={(e) => setKind(e.target.value)} className="w-56" aria-label="Kind">
          <option value="">All kinds</option>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {kindLabel(k)} ({all.filter((m) => m.kind === k).length})
            </option>
          ))}
        </Select>
        <span className="ml-auto text-[13px] text-muted">{plural(rows.length, "email")}</span>
      </FilterBar>
      {!data ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <div className="mt-4">
          <EmptyState icon={Mail} title="No emails yet">Invitations, reminders, notices and communications appear here when they are sent.</EmptyState>
        </div>
      ) : (
        <div className="mt-4 grid gap-4 lg:grid-cols-[420px_1fr]">
          <Card className="max-h-[calc(100vh-240px)] overflow-y-auto">
            <ul className="divide-y divide-line">
              {rows.map((m) => (
                <li key={m.id}>
                  <button onClick={() => setSel(m.id)} className={cn("block w-full px-4 py-2.5 text-left hover:bg-subtle", current?.id === m.id && "bg-primary-100/60")}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[13px] font-medium text-ink">{m.toName ?? m.to}</span>
                      <span className="shrink-0 text-[11px] text-faint">{relativeTime(m.at)}</span>
                    </div>
                    <p className="truncate text-[13px] text-ink-soft">{m.subject}</p>
                    <Pill className="mt-1">{kindLabel(m.kind)}</Pill>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          {current && (
            <Card className="h-fit p-6">
              <div className="flex items-start gap-3 border-b border-line pb-4">
                <MailOpen size={18} className="mt-0.5 text-faint" />
                <div className="min-w-0 flex-1">
                  <p className="text-[16px] font-semibold text-ink">{current.subject}</p>
                  <p className="mt-1 text-[12px] text-muted">
                    To {current.toName ? `${current.toName} <${current.to}>` : current.to} · {new Date(current.at).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
                  </p>
                  <p className="mt-0.5 flex items-center gap-2 text-[12px] text-muted">
                    Sent by <ActorChip actor={current.sentBy} />
                    {current.investorId && (
                      <a href={`${BASE}/admin/investors/${current.investorId}`} className="text-accent hover:underline">
                        {current.investor}
                      </a>
                    )}
                  </p>
                </div>
                <Pill>{kindLabel(current.kind)}</Pill>
              </div>
              <pre className="mt-4 font-sans text-[13px] leading-relaxed whitespace-pre-wrap text-ink-soft">{current.body}</pre>
              {current.link && (
                <a href={`${BASE}${current.link}`} target="_blank" rel="noreferrer" className="mt-5 inline-flex items-center gap-1.5 rounded-md bg-gray-900 px-3.5 py-2 text-[13px] font-medium text-white hover:bg-gray-800">
                  {current.kind.startsWith("invite") ? "Accept invitation" : "Open in portal"} <ExternalLink size={13} />
                </a>
              )}
              {current.link?.startsWith("/invite/") && <p className="mt-2 text-[12px] text-muted">Tip: open the invitation in a private window to test the accept flow without signing out.</p>}
            </Card>
          )}
        </div>
      )}
    </Page>
  );
}

export default function Page_() {
  return (
    <Suspense fallback={<Spinner />}>
      <OutboxPage />
    </Suspense>
  );
}
