"use client";

import { Bell, CheckCheck } from "lucide-react";
import Link from "next/link";
import { Suspense, useState } from "react";
import { plural } from "@/components/admin/shared";
import { Segmented } from "@/components/ops";
import { Button, Card, EmptyState, Page, PageHeader, Spinner, callTool, cn, relativeTime, useTool } from "@/components/ui";

interface Ntf {
  id: string;
  type: string;
  title: string;
  body?: string;
  href: string;
  createdAt: string;
  investorId?: string;
  read: boolean;
}

const dayLabel = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  const diff = Math.floor((Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) - Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
  return diff === 0 ? "Today" : diff === 1 ? "Yesterday" : diff < 7 ? "This week" : d.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
};

function NotificationsPage() {
  const [view, setView] = useState<"all" | "unread">("all");
  const { data, refresh } = useTool<Ntf[]>("list_notifications", { limit: 300 }, { interval: 10000 });
  const rows = (data ?? []).filter((n) => view === "all" || !n.read);
  const unread = (data ?? []).filter((n) => !n.read).length;
  const groups = rows.reduce<[string, Ntf[]][]>((acc, n) => {
    const k = dayLabel(n.createdAt);
    const g = acc.find(([x]) => x === k);
    if (g) g[1].push(n);
    else acc.push([k, [n]]);
    return acc;
  }, []);
  const mark = async (ids?: string[], read = true) => {
    await callTool("mark_notifications", { ids, read });
    refresh();
  };
  return (
    <Page>
      <PageHeader
        title="Notifications"
        subtitle="The advisor team's notifications: submitted onboardings, accepted invites, signed subscriptions, new messages, approvals and agent results."
        actions={
          <Button onClick={() => mark()} disabled={!unread}>
            <CheckCheck size={15} /> Mark all read
          </Button>
        }
      />
      <div className="mb-4 flex items-center justify-between">
        <Segmented
          options={[
            { value: "all", label: "All" },
            { value: "unread", label: `Unread (${unread})` },
          ]}
          value={view}
          onChange={setView}
        />
        <span className="text-[13px] text-muted">{plural(rows.length, "notification")}</span>
      </div>
      {!data ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <EmptyState icon={Bell} title={view === "unread" ? "You're all caught up" : "No notifications yet"}>
          New submissions, accepted invites, messages and approvals will show up here.
        </EmptyState>
      ) : (
        <div className="space-y-6">
          {groups.map(([label, items]) => (
            <div key={label}>
              <p className="mb-2 text-[12px] font-medium tracking-wide text-muted uppercase">{label}</p>
              <Card>
                <ul className="divide-y divide-line">
                  {items.map((n) => (
                    <li key={n.id} className={cn("group flex items-start gap-3 px-4 py-3", !n.read && "bg-primary-100/30")}>
                      <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-accent")} />
                      <Link href={n.href.startsWith("/admin") ? n.href : `/admin${n.href.startsWith("/") ? "" : "/"}${n.href}`} onClick={() => !n.read && mark([n.id])} className="min-w-0 flex-1">
                        <p className={cn("text-[13px]", n.read ? "text-ink-soft" : "font-medium text-ink")}>{n.title}</p>
                        {n.body && <p className="mt-0.5 line-clamp-2 text-[12px] text-muted">{n.body}</p>}
                        <p className="mt-0.5 text-[11px] text-faint">
                          {n.type.replace(/_/g, " ").toLowerCase()} · {relativeTime(n.createdAt)}
                        </p>
                      </Link>
                      <button onClick={() => mark([n.id], !n.read)} className="shrink-0 text-[12px] text-muted opacity-0 group-hover:opacity-100 hover:text-ink">
                        Mark {n.read ? "unread" : "read"}
                      </button>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
          ))}
        </div>
      )}
    </Page>
  );
}

export default function Page_() {
  return (
    <Suspense fallback={<Spinner />}>
      <NotificationsPage />
    </Suspense>
  );
}
