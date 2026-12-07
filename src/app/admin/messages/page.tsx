"use client";

import { Bot, CheckCheck, Inbox, MessageSquarePlus, Send, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { MessageModal } from "@/components/admin/InvestorActions";
import { ADVISORS, AgentButton, AiBadge, Avatar, SearchBox } from "@/components/admin/shared";
import { useCopilotContext } from "@/components/portal";
import { Alert, Pill, Select, Textarea, useParam, useInvestors } from "@/components/ops";
import { Button, Card, EmptyState, Markdown, Page, PageHeader, Spinner, callTool, cn, relativeTime, useMe, useTool } from "@/components/ui";
import type { Message } from "@/lib/portal/types";

interface ThreadRow {
  id: string;
  investorId: string;
  investor: string;
  subject: string;
  status: "open" | "waiting_on_advisor" | "waiting_on_investor" | "closed";
  unread: boolean;
  assignedTo?: string;
  assignedToName?: string;
  messages: number;
  hasDraft: boolean;
  lastMessage?: { from: string; fromRole: string; at: string; preview: string };
  triage?: { intent?: string; priority?: string; summary?: string; suggestedActions?: string[] };
  updatedAt: string;
}
type ThreadDetail = ThreadRow & {
  messages: Message[];
  investorProfile?: { id: string; name: string; clientNumber: string; email: string; advisorName: string; status: string; riskProfile: string };
};
type Filter = "all" | "unread" | "waiting" | "mine" | "drafts" | "closed";

const PRIORITY_TONE: Record<string, "red" | "amber" | "gray"> = { high: "red", urgent: "red", medium: "amber", normal: "gray", low: "gray" };

function MessagesPage() {
  const me = useMe();
  const [threadId, setThreadId] = useParam("thread", "");
  const [filter, setFilter] = useParam("filter", "all");
  const [q, setQ] = useState("");
  const [compose, setCompose] = useState(false);
  const [composeFor, setComposeFor] = useState("");
  const investors = useInvestors();
  const router = useRouter();
  const { data: threads, refresh } = useTool<ThreadRow[]>("list_inbox_threads", {}, { interval: 8000 });

  const all = threads ?? [];
  const match = (t: ThreadRow, f: Filter) =>
    f === "all" ? t.status !== "closed" : f === "unread" ? t.unread : f === "waiting" ? t.status === "waiting_on_advisor" || t.unread : f === "mine" ? t.assignedTo === me && t.status !== "closed" : f === "drafts" ? t.hasDraft : t.status === "closed";
  const rows = all.filter((t) => match(t, filter as Filter) && (!q || `${t.subject} ${t.investor} ${t.lastMessage?.preview ?? ""}`.toLowerCase().includes(q.toLowerCase())));
  const selected = composeFor ? investors?.find((i) => i.id === composeFor) : undefined;

  return (
    <Page wide>
      <PageHeader
        title="Messages"
        subtitle="Secure conversations with investors. The Inbox Triage agent classifies new messages and prepares draft replies for you to review."
        actions={
          <>
            <AgentButton agentId="inbox-triage" label="Triage inbox" task="Triage every unread or waiting message thread in the advisor inbox: classify intent and priority (save_thread_triage) and prepare a draft reply (draft_message_reply) where a reply is needed. Never send messages." />
            <Button variant="primary" onClick={() => setCompose(true)}>
              <MessageSquarePlus size={15} /> New message
            </Button>
          </>
        }
      />
      <div className="grid gap-4 lg:grid-cols-[380px_1fr]">
        <Card className="flex max-h-[calc(100vh-220px)] min-h-[480px] flex-col overflow-hidden">
          <div className="space-y-2 border-b border-line p-3">
            <SearchBox value={q} onChange={setQ} placeholder="Search messages" className="w-full" />
            <div className="flex flex-wrap gap-1">
              {(
                [
                  ["all", "Open"],
                  ["unread", "Unread"],
                  ["waiting", "Needs reply"],
                  ["mine", "Mine"],
                  ["drafts", "AI drafts"],
                  ["closed", "Closed"],
                ] as [Filter, string][]
              ).map(([k, l]) => (
                <button key={k} onClick={() => setFilter(k)} className={cn("rounded-full border px-2.5 py-0.5 text-[12px]", filter === k ? "border-primary-600 bg-primary-100 text-primary-700" : "border-line text-muted hover:bg-subtle")}>
                  {l} <span className="tabular-nums opacity-70">{all.filter((t) => match(t, k)).length}</span>
                </button>
              ))}
            </div>
          </div>
          <ul className="flex-1 divide-y divide-line overflow-y-auto">
            {!threads && (
              <li className="p-6">
                <Spinner />
              </li>
            )}
            {threads && rows.length === 0 && <li className="p-8 text-center text-[13px] text-muted">No conversations here.</li>}
            {rows.map((t) => (
              <li key={t.id}>
                <button onClick={() => setThreadId(t.id)} className={cn("block w-full px-3 py-2.5 text-left hover:bg-subtle", threadId === t.id && "bg-primary-100/60")}>
                  <div className="flex items-center gap-2">
                    {t.unread && <span className="h-2 w-2 shrink-0 rounded-full bg-accent" aria-label="unread" />}
                    <span className={cn("min-w-0 flex-1 truncate text-[13px]", t.unread ? "font-semibold text-ink" : "text-ink")}>{t.investor}</span>
                    <span className="shrink-0 text-[11px] text-faint">{relativeTime(t.updatedAt)}</span>
                  </div>
                  <p className={cn("truncate text-[13px]", t.unread ? "font-medium text-ink" : "text-ink-soft")}>{t.subject}</p>
                  <p className="truncate text-[12px] text-muted">
                    {t.lastMessage?.fromRole === "admin" ? "You: " : ""}
                    {t.lastMessage?.preview}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    {t.triage?.priority && <Pill tone={PRIORITY_TONE[t.triage.priority] ?? "gray"}>{t.triage.priority}</Pill>}
                    {t.triage?.intent && <Pill>{t.triage.intent.replace(/_/g, " ")}</Pill>}
                    {t.hasDraft && <AiBadge title="AI draft reply waiting" />}
                    {t.assignedToName && <span className="ml-auto text-[11px] text-faint">{t.assignedToName}</span>}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </Card>
        <div>{threadId ? <ThreadView key={threadId} id={threadId} onChange={refresh} /> : <EmptyState icon={Inbox} title="Select a conversation">Pick a thread on the left, or start a new message to an investor.</EmptyState>}</div>
      </div>

      {compose && !selected && (
        <PickInvestor
          onClose={() => setCompose(false)}
          onPick={(id) => {
            setComposeFor(id);
          }}
        />
      )}
      {selected && (
        <MessageModal
          open
          onClose={() => (setCompose(false), setComposeFor(""))}
          investorId={selected.id}
          investorName={selected.name}
          onSent={(t) => {
            setCompose(false);
            setComposeFor("");
            refresh();
            router.replace(`/admin/messages?thread=${t}`);
          }}
        />
      )}
    </Page>
  );
}

function PickInvestor({ onClose, onPick }: { onClose: () => void; onPick: (id: string) => void }) {
  const investors = useInvestors();
  const [q, setQ] = useState("");
  const list = (investors ?? []).filter((i) => !q || `${i.name} ${i.clientNumber}`.toLowerCase().includes(q.toLowerCase())).slice(0, 12);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 p-4 pt-24" onClick={onClose}>
      <Card className="w-full max-w-md p-4" >
        <div onClick={(e) => e.stopPropagation()}>
          <p className="mb-2 text-[14px] font-medium text-ink">New message to…</p>
          <SearchBox value={q} onChange={setQ} placeholder="Search investors" className="w-full" />
          <ul className="mt-2 max-h-80 overflow-y-auto">
            {list.map((i) => (
              <li key={i.id}>
                <button className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[13px] hover:bg-subtle" onClick={() => onPick(i.id)}>
                  <Avatar name={i.name} size="sm" /> {i.name} <span className="text-muted">{i.clientNumber}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </Card>
    </div>
  );
}

function ThreadView({ id, onChange }: { id: string; onChange: () => void }) {
  const me = useMe();
  const { data: t, error, refresh } = useTool<ThreadDetail>("get_inbox_thread", { threadId: id }, { interval: 8000 });
  const [reply, setReply] = useState("");
  const [draftId, setDraftId] = useState<string | null>(null);
  const [closeAfter, setCloseAfter] = useState(false);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<{ tone: "red" | "amber" | "green"; text: string } | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const marked = useRef(false);
  useCopilotContext(t ? { investorId: t.investorId, label: `Message thread with ${t.investor}: "${t.subject}" (${t.id})` } : null);

  useEffect(() => {
    if (t && t.unread && !marked.current) {
      marked.current = true;
      callTool("assign_thread", { threadId: id, markRead: true }).then(() => onChange());
    }
  }, [t, id, onChange]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [t?.messages.length]);

  if (error && !t) return <Alert>{error}</Alert>;
  if (!t) return <Spinner />;
  const drafts = t.messages.filter((m) => m.draft);
  const visible = t.messages.filter((m) => !m.draft);

  const update = async (patch: Record<string, unknown>) => {
    const r = await callTool("assign_thread", { threadId: id, ...patch });
    if (!r.ok) setFlash({ tone: "red", text: r.error });
    refresh();
    onChange();
  };
  const send = async () => {
    setBusy(true);
    setFlash(null);
    const r = await callTool<{ pendingApproval?: boolean; message?: string }>("reply_to_thread", { threadId: id, body: reply, draftMessageId: draftId ?? undefined, close: closeAfter || undefined });
    setBusy(false);
    if (!r.ok) return setFlash({ tone: "red", text: r.error });
    if (r.data.pendingApproval) setFlash({ tone: "amber", text: r.data.message ?? "Waiting for approval." });
    setReply("");
    setDraftId(null);
    setCloseAfter(false);
    refresh();
    onChange();
  };

  return (
    <Card className="flex max-h-[calc(100vh-220px)] min-h-[480px] flex-col overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-3">
        <div className="min-w-0">
          <p className="truncate text-[15px] font-semibold text-ink">{t.subject}</p>
          <p className="text-[12px] text-muted">
            <Link href={`/admin/investors/${t.investorId}`} className="hover:underline">
              {t.investor}
            </Link>
            {t.investorProfile ? ` · ${t.investorProfile.clientNumber} · advisor ${t.investorProfile.advisorName}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={t.assignedTo ?? ""} onChange={(e) => update({ assignedTo: e.target.value || null })} className="h-8 w-40 text-[12px]" aria-label="Assignee">
            <option value="">Unassigned</option>
            {ADVISORS.map((a) => (
              <option key={a.username} value={a.username}>
                {a.username === me ? `${a.name} (me)` : a.name}
              </option>
            ))}
          </Select>
          <Select value={t.status} onChange={(e) => update({ status: e.target.value })} className="h-8 w-44 text-[12px]" aria-label="Status">
            <option value="open">Open</option>
            <option value="waiting_on_advisor">Waiting on advisor</option>
            <option value="waiting_on_investor">Waiting on investor</option>
            <option value="closed">Closed</option>
          </Select>
        </div>
      </div>

      {t.triage && (t.triage.summary || t.triage.intent) && (
        <div className="flex items-start gap-2 border-b border-accent-line bg-accent-soft/30 px-5 py-2 text-[12px] text-ink-soft">
          <Bot size={13} className="mt-0.5 shrink-0 text-accent" />
          <span>
            <span className="font-medium">AI triage:</span> {t.triage.intent?.replace(/_/g, " ")}
            {t.triage.priority ? ` · ${t.triage.priority} priority` : ""}
            {t.triage.summary ? ` — ${t.triage.summary}` : ""}
            {t.triage.suggestedActions?.length ? <span className="block text-muted">Suggested: {t.triage.suggestedActions.join(" · ")}</span> : null}
          </span>
        </div>
      )}

      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
        {visible.map((m) => {
          const mine = m.fromRole === "admin" || m.fromRole === "agent";
          return (
            <div key={m.id} className={cn("flex gap-2.5", mine && "flex-row-reverse")}>
              <Avatar name={m.fromName ?? m.from} size="sm" />
              <div className={cn("max-w-[75%] rounded-lg px-3.5 py-2.5", mine ? "bg-primary-100/70" : "bg-subtle")}>
                <p className="mb-1 text-[11px] text-muted">
                  {m.fromName ?? m.from} · {relativeTime(m.at)}
                </p>
                <Markdown className="text-[13px]">{m.body}</Markdown>
              </div>
            </div>
          );
        })}
        {drafts.map((m) => (
          <div key={m.id} className="rounded-lg border border-dashed border-accent-line bg-accent-soft/20 p-3.5">
            <p className="mb-1.5 flex items-center gap-1.5 text-[12px] font-medium text-accent">
              <Sparkles size={12} /> AI draft reply — not sent · {relativeTime(m.at)}
            </p>
            <Markdown className="text-[13px]">{m.body}</Markdown>
            <div className="mt-2 flex gap-2">
              <Button size="xs" variant="primary" onClick={() => (setReply(m.body), setDraftId(m.id))}>
                Review & send
              </Button>
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>

      <div className="border-t border-line p-3">
        {flash && (
          <Alert tone={flash.tone} className="mb-2">
            {flash.text}
          </Alert>
        )}
        {draftId && (
          <p className="mb-1.5 flex items-center gap-1.5 text-[12px] text-accent">
            <Sparkles size={12} /> Editing the AI draft — sending publishes it as your reply.
            <button className="text-muted underline" onClick={() => (setDraftId(null), setReply(""))}>
              discard
            </button>
          </p>
        )}
        <Textarea rows={reply.split("\n").length > 3 ? 7 : 3} value={reply} onChange={(e) => setReply(e.target.value)} placeholder={`Reply to ${t.investor.split(" ")[0]}…`} onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && reply.trim() && send()} />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5 text-[12px] text-ink-soft">
              <input type="checkbox" checked={closeAfter} onChange={(e) => setCloseAfter(e.target.checked)} /> Close after sending
            </label>
            {!drafts.length && <AgentButton agentId="inbox-triage" investorId={t.investorId} size="xs" label="Draft reply with AI" task={`Read message thread ${t.id} ("${t.subject}") with ${t.investor} and prepare a draft reply with draft_message_reply, using facts from the investor's portfolio, documents and onboarding. Also save the triage. Do not send.`} />}
          </div>
          <div className="flex items-center gap-2">
            {t.status !== "closed" && (
              <Button size="sm" variant="ghost" onClick={() => update({ status: "closed" })}>
                <CheckCheck size={13} /> Close
              </Button>
            )}
            <Button size="sm" variant="primary" onClick={send} busy={busy} disabled={!reply.trim()}>
              <Send size={13} /> Send
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}

export default function Page_() {
  return (
    <Suspense fallback={<Spinner />}>
      <MessagesPage />
    </Suspense>
  );
}
