"use client";

import { Banknote, Bell, CheckCheck, CheckCircle2, ClipboardCheck, FileText, Landmark, LogOut, Mail, MessageSquare, PenLine, ShieldCheck, Sparkles, UserRoundCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { Suspense, useState } from "react";
import { FullPageSpinner, useCopilotContext, usePortalContext } from "@/components/portal";
import { Alert, Segmented, useParam } from "@/components/ops";
import { Button, Card, EmptyState, Page, PageHeader, callTool, cn, relativeTime, useTool } from "@/components/ui";
import type { NotificationType, PortalNotification } from "@/lib/portal/types";

type Row = PortalNotification & { read: boolean };

const ICON: Partial<Record<NotificationType, typeof Bell>> = {
  CAPITAL_CALL: Banknote,
  DISTRIBUTION: Landmark,
  DOCUMENT_PUBLISHED: FileText,
  MESSAGE_RECEIVED: MessageSquare,
  PROPOSAL_RECEIVED: Sparkles,
  SUBSCRIPTION_UPDATE: PenLine,
  REDEMPTION_UPDATE: LogOut,
  ONBOARDING_APPROVED: UserRoundCheck,
  ONBOARDING_CHANGES_REQUESTED: ClipboardCheck,
  ONBOARDING_SUBMITTED: ClipboardCheck,
  PREFILL_READY: Sparkles,
  CONFIRMATION_REQUESTED: ShieldCheck,
  COMMUNICATION: Mail,
};

const GROUPS: { key: string; label: string; types: NotificationType[] }[] = [
  { key: "money", label: "Calls & distributions", types: ["CAPITAL_CALL", "DISTRIBUTION", "REDEMPTION_UPDATE"] },
  { key: "docs", label: "Documents", types: ["DOCUMENT_PUBLISHED", "COMMUNICATION"] },
  { key: "messages", label: "Messages", types: ["MESSAGE_RECEIVED"] },
  { key: "invest", label: "Investing", types: ["PROPOSAL_RECEIVED", "SUBSCRIPTION_UPDATE", "CONFIRMATION_REQUESTED"] },
  { key: "account", label: "Account", types: ["ONBOARDING_APPROVED", "ONBOARDING_CHANGES_REQUESTED", "ONBOARDING_SUBMITTED", "PREFILL_READY", "PRECHECK_READY"] },
];

function dayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
}

export default function NotificationsPage() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <Notifications />
    </Suspense>
  );
}

function Notifications() {
  const router = useRouter();
  const { investorId, isImpersonating } = usePortalContext();
  const [show, setShow] = useParam("show", "all");
  const [group, setGroup] = useParam("type", "");
  const { data, refresh, error } = useTool<Row[]>(investorId ? "list_notifications" : null, { investorId, limit: 200 }, { interval: 15000 });
  const [busy, setBusy] = useState(false);
  useCopilotContext(investorId ? { investorId, label: "Notifications" } : null);
  if (error) return <Page><Alert>{error}</Alert></Page>;
  if (!data) return <FullPageSpinner />;
  const g = GROUPS.find((x) => x.key === group);
  const rows = data.filter((n) => n.audience === "investor" && (show !== "unread" || !n.read) && (!g || g.types.includes(n.type)));
  const unread = data.filter((n) => n.audience === "investor" && !n.read).length;
  const markAll = async () => {
    setBusy(true);
    await callTool("mark_notifications", { investorId, read: true });
    setBusy(false);
    refresh();
  };
  const open = async (n: Row) => {
    if (!n.read) await callTool("mark_notifications", { ids: [n.id], investorId, read: true });
    router.push(n.href);
  };
  const toggle = async (n: Row) => {
    await callTool("mark_notifications", { ids: [n.id], investorId, read: !n.read });
    refresh();
  };
  const days: { day: string; items: Row[] }[] = [];
  for (const n of rows) {
    const d = dayLabel(n.createdAt);
    const last = days.at(-1);
    if (last?.day === d) last.items.push(n);
    else days.push({ day: d, items: [n] });
  }
  return (
    <Page>
      <PageHeader
        title="Notifications"
        subtitle={unread ? `${unread} unread` : "You're up to date"}
        actions={unread > 0 ? <Button size="sm" onClick={markAll} busy={busy}><CheckCheck size={14} /> Mark all as read</Button> : undefined}
      />
      {isImpersonating && <p className="mt-2 text-xs text-gray-500">Viewing the investor's notifications. Marking them read here only affects your own view.</p>}
      <div className="mt-5 mb-4 flex flex-wrap items-center gap-2">
        <Segmented value={show} onChange={setShow} options={[{ value: "all", label: "All" }, { value: "unread", label: `Unread${unread ? ` (${unread})` : ""}` }]} />
        <Segmented value={group || "any"} onChange={(v) => setGroup(v === "any" ? "" : v)} options={[{ value: "any", label: "Everything" }, ...GROUPS.map((x) => ({ value: x.key, label: x.label }))]} />
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={show === "unread" ? CheckCircle2 : Bell} title={show === "unread" ? "No unread notifications" : "No notifications"}>
          Capital calls, new documents, messages from your advisor and updates on your subscriptions show up here.
        </EmptyState>
      ) : (
        <div className="space-y-5">
          {days.map((d) => (
            <section key={d.day}>
              <p className="mb-2 text-[12px] font-medium uppercase tracking-wider text-gray-500">{d.day}</p>
              <Card className="divide-y divide-gray-200">
                {d.items.map((n) => {
                  const Icon = ICON[n.type] ?? Bell;
                  return (
                    <div key={n.id} className={cn("group flex items-start gap-3 px-4 py-3", !n.read && "bg-primary-100/30")}>
                      <span className={cn("mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full", n.read ? "bg-gray-100 text-gray-500" : "bg-primary-100 text-primary-700")}>
                        <Icon size={15} />
                      </span>
                      <button onClick={() => open(n)} className="min-w-0 flex-1 text-left">
                        <p className={cn("text-sm", n.read ? "text-gray-700" : "font-medium text-gray-800")}>{n.title}</p>
                        {n.body && <p className="mt-0.5 line-clamp-2 text-[13px] text-gray-500">{n.body}</p>}
                        <p className="mt-1 text-[11px] text-gray-500">{relativeTime(n.createdAt)}</p>
                      </button>
                      <button onClick={() => toggle(n)} className="shrink-0 text-[12px] text-gray-500 opacity-0 hover:text-primary-700 group-hover:opacity-100">
                        {n.read ? "Mark unread" : "Mark read"}
                      </button>
                    </div>
                  );
                })}
              </Card>
            </section>
          ))}
        </div>
      )}
    </Page>
  );
}
