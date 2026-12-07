"use client";

import { ArrowLeft, Inbox, MessageSquare, Paperclip, PenSquare, Search, Send, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { FullPageSpinner, useCopilotContext, usePortalContext } from "@/components/portal";
import { Alert, Field, Input, Pill, Select, Textarea, fdate } from "@/components/ops";
import { Button, Card, EmptyState, Markdown, Page, PageHeader, Spinner, callTool, cn, relativeTime, useTool } from "@/components/ui";
import { screenFiles, uploadFiles } from "@/components/documents/upload";
import { fileHref, type AccountRowLite } from "@/components/investor/shared";

interface ThreadRow {
  id: string;
  investorId: string;
  accountId?: string;
  account?: string;
  subject: string;
  status: "open" | "waiting_on_investor" | "waiting_on_advisor" | "closed";
  messageCount: number;
  lastMessage: { from: string; fromRole: string; preview: string; at: string } | null;
  updatedAt: string;
  unreadForInvestor: boolean;
  unread: boolean;
  advisor?: string;
}
interface ThreadDetail extends ThreadRow {
  messages: { id: string; from: string; fromName: string; fromRole: "investor" | "admin" | "agent" | "system"; body: string; at: string; attachments: { documentId?: string; fileId?: string; name: string }[] }[];
}

const STATUS: Record<ThreadRow["status"], { label: string; tone: "gray" | "amber" | "green" | "blue" }> = {
  open: { label: "Open", tone: "gray" },
  waiting_on_investor: { label: "Reply needed", tone: "amber" },
  waiting_on_advisor: { label: "With your advisor", tone: "blue" },
  closed: { label: "Closed", tone: "gray" },
};

export default function MessagesPage() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <Messages />
    </Suspense>
  );
}

function Messages() {
  const { investorId, isImpersonating } = usePortalContext();
  const search = useSearchParams();
  const router = useRouter();
  const threadId = search.get("thread");
  const composing = search.get("new") === "1";
  const [q, setQ] = useState("");
  const { data: threads, refresh } = useTool<ThreadRow[]>(investorId ? "list_message_threads" : null, { investorId }, { interval: 10000 });
  useCopilotContext(investorId ? { investorId, threadId: threadId ?? undefined, label: threadId ? `Message thread ${threadId}` : "Messages" } : null);
  const go = (params: string) => router.replace(`/messages${params ? `?${params}` : ""}`, { scroll: false });

  if (!threads) return <FullPageSpinner />;
  const rows = threads.filter((t) => !q || `${t.subject} ${t.lastMessage?.preview ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  const unread = threads.filter((t) => t.unreadForInvestor).length;
  const detailOpen = Boolean(threadId || composing);

  return (
    <Page wide>
      <PageHeader
        title="Messages"
        subtitle={`Secure messages with your advisor team${unread ? ` · ${unread} unread` : ""}`}
        actions={
          <Button size="sm" variant="primary" onClick={() => go("new=1")}>
            <PenSquare size={14} /> New message
          </Button>
        }
      />
      <div className="mt-5 grid min-h-[60vh] gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
        <Card className={cn("flex flex-col overflow-hidden", detailOpen && "hidden lg:flex")}>
          <div className="border-b border-gray-200 p-3">
            <div className="relative">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search messages" className="pl-9" />
            </div>
          </div>
          {threads.length === 0 ? (
            <div className="p-6 text-center text-sm text-gray-500">
              <Inbox size={22} className="mx-auto mb-2 text-gray-400" />
              No messages yet. Questions about your investments, documents or account? Write to your advisor.
            </div>
          ) : (
            <ul className="flex-1 divide-y divide-gray-200 overflow-y-auto">
              {rows.map((t) => (
                <li key={t.id}>
                  <button onClick={() => go(`thread=${t.id}`)} className={cn("block w-full px-4 py-3 text-left hover:bg-gray-100", t.id === threadId && "bg-primary-100/60 hover:bg-primary-100/60")}>
                    <div className="flex items-center gap-2">
                      {t.unreadForInvestor && <span className="size-2 shrink-0 rounded-full bg-primary-600" />}
                      <span className={cn("min-w-0 flex-1 truncate text-sm", t.unreadForInvestor ? "font-bold text-gray-800" : "font-medium text-gray-700")}>{t.subject}</span>
                      <span className="shrink-0 text-[11px] text-gray-500">{t.lastMessage ? relativeTime(t.lastMessage.at) : ""}</span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[12px] leading-4 text-gray-500">
                      {t.lastMessage ? `${t.lastMessage.fromRole === "investor" ? "You" : t.lastMessage.from}: ${t.lastMessage.preview}` : "No messages"}
                    </p>
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <Pill tone={STATUS[t.status].tone}>{STATUS[t.status].label}</Pill>
                      {t.account && <span className="truncate text-[11px] text-gray-500">{t.account}</span>}
                    </div>
                  </button>
                </li>
              ))}
              {rows.length === 0 && <li className="p-4 text-center text-sm text-gray-500">No messages match.</li>}
            </ul>
          )}
        </Card>
        <div className={cn(!detailOpen && "hidden lg:block")}>
          {composing ? (
            <NewMessage onCancel={() => go("")} onSent={(id) => (refresh(), go(`thread=${id}`))} />
          ) : threadId ? (
            <Conversation key={threadId} threadId={threadId} isImpersonating={isImpersonating} onBack={() => go("")} onChange={refresh} />
          ) : (
            <Card className="flex h-full items-center justify-center px-6 py-16">
              <EmptyState icon={MessageSquare} title="Select a conversation">Or start a new message to your advisor — you usually get a reply within one business day.</EmptyState>
            </Card>
          )}
        </div>
      </div>
    </Page>
  );
}

function Attachments({ files, onRemove }: { files: File[]; onRemove: (k: number) => void }) {
  if (!files.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {files.map((f, k) => (
        <span key={`${f.name}-${k}`} className="inline-flex items-center gap-1 rounded-md bg-gray-100 px-2 py-1 text-[12px] text-gray-700">
          <Paperclip size={12} /> {f.name}
          <button onClick={() => onRemove(k)} className="text-gray-500 hover:text-red-600" aria-label={`Remove ${f.name}`}><X size={12} /></button>
        </span>
      ))}
    </div>
  );
}

/** Uploads picked files and turns them into message attachment documents. */
async function attach(files: File[], investorId: string | null | undefined, accountId?: string): Promise<{ ids: string[]; error?: string }> {
  if (!files.length) return { ids: [] };
  const up = await uploadFiles(files);
  if (!up.files.length) return { ids: [], error: up.errors.join("; ") || "Upload failed" };
  const r = await callTool<{ id: string }[]>("upload_document", { fileIds: up.files.map((f) => f.id), purpose: "message", accountId, investorId: accountId ? undefined : investorId ?? undefined });
  if (!r.ok) return { ids: [], error: r.error };
  return { ids: r.data.map((d) => d.id), error: up.errors.length ? up.errors.join("; ") : undefined };
}

function useFilePicker() {
  const ref = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const input = (
    <input
      ref={ref}
      type="file"
      multiple
      accept=".pdf,.txt,.md,.csv"
      className="hidden"
      onChange={(e) => {
        const { ok, refused } = screenFiles([...(e.target.files ?? [])]);
        setFiles((f) => [...f, ...ok].slice(0, 5));
        setError(refused.length ? refused.join("; ") : null);
        e.target.value = "";
      }}
    />
  );
  return { input, files, setFiles, error, setError, open: () => ref.current?.click() };
}

function Conversation({ threadId, isImpersonating, onBack, onChange }: { threadId: string; isImpersonating: boolean; onBack: () => void; onChange: () => void }) {
  const { investorId, investorName } = usePortalContext();
  const { data: t, error, refresh } = useTool<ThreadDetail>("get_message_thread", { threadId }, { interval: 8000 });
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const picker = useFilePicker();
  const end = useRef<HTMLDivElement>(null);
  const count = t?.messages.length ?? 0;
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [count]);
  useEffect(() => {
    if (t?.unreadForInvestor && !isImpersonating) void callTool("mark_thread_read", { threadId }).then(onChange);
  }, [t?.unreadForInvestor, threadId, isImpersonating]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <Card className="px-6 py-10"><EmptyState icon={MessageSquare} title="Conversation not found">It may belong to another investor.</EmptyState></Card>;
  if (!t) return <Card className="flex h-60 items-center justify-center"><Spinner /></Card>;

  const send = async () => {
    setBusy(true);
    setErr(null);
    const a = await attach(picker.files, investorId, t.accountId);
    if (a.error && !a.ids.length && picker.files.length) {
      setBusy(false);
      return setErr(a.error);
    }
    const r = await callTool("send_message", { threadId, body: body.trim(), documentIds: a.ids.length ? a.ids : undefined });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    setBody("");
    picker.setFiles([]);
    refresh();
    onChange();
  };

  return (
    <Card className="flex h-full flex-col overflow-hidden">
      <div className="flex items-center gap-3 border-b border-gray-200 px-5 py-3">
        <button onClick={onBack} className="text-gray-500 hover:text-gray-800 lg:hidden" aria-label="Back"><ArrowLeft size={18} /></button>
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold text-gray-800">{t.subject}</p>
          <p className="text-xs text-gray-500">
            {t.account ?? "General"}
            {t.advisor ? ` · ${t.advisor}` : ""} · {t.messageCount} message{t.messageCount === 1 ? "" : "s"}
          </p>
        </div>
        <Pill tone={STATUS[t.status].tone}>{STATUS[t.status].label}</Pill>
      </div>
      <div className="max-h-[56vh] min-h-[280px] flex-1 space-y-4 overflow-y-auto bg-gray-100/50 px-5 py-4">
        {t.messages.map((m) => {
          const mine = m.fromRole === "investor";
          return (
            <div key={m.id} className={cn("flex", mine ? "justify-end" : "justify-start")}>
              <div className={cn("max-w-[78%] rounded-lg px-4 py-2.5", mine ? "bg-primary-600 text-white" : "border border-gray-300 bg-white text-gray-800")}>
                <p className={cn("text-[11px] font-medium", mine ? "text-white/80" : "text-gray-500")}>
                  {mine ? (isImpersonating ? m.fromName : "You") : m.fromName} · {fdate(m.at)} {new Date(m.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
                </p>
                <Markdown className={cn("mt-1 text-[14px] leading-relaxed [&_p]:my-1", mine && "[&_*]:text-white [&_a]:underline")}>{m.body}</Markdown>
                {m.attachments.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {m.attachments.map((a, k) =>
                      a.fileId ? (
                        <a key={k} href={fileHref(a.fileId)} target="_blank" rel="noreferrer" className={cn("inline-flex items-center gap-1 rounded px-2 py-1 text-[12px]", mine ? "bg-white/15 text-white hover:bg-white/25" : "bg-gray-100 text-primary-700 hover:bg-gray-200")}>
                          <Paperclip size={12} /> {a.name}
                        </a>
                      ) : (
                        <span key={k} className="text-[12px]">{a.name}</span>
                      ),
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <div ref={end} />
      </div>
      <div className="space-y-2 border-t border-gray-200 px-5 py-3">
        {isImpersonating && <p className="text-xs text-amber-700">You are viewing as {investorName}. Messages you send here are advisor replies (from you), not messages from the investor.</p>}
        <Attachments files={picker.files} onRemove={(k) => picker.setFiles((f) => f.filter((_, i) => i !== k))} />
        {(err || picker.error) && <Alert>{err ?? picker.error}</Alert>}
        <Textarea
          rows={3}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder={t.status === "closed" ? "This conversation is closed — writing reopens it." : "Write a reply…"}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && body.trim()) void send();
          }}
        />
        <div className="flex items-center justify-between">
          <button onClick={picker.open} className="inline-flex items-center gap-1.5 text-[13px] text-gray-600 hover:text-primary-700">
            <Paperclip size={14} /> Attach
          </button>
          {picker.input}
          <Button size="sm" variant="primary" onClick={send} busy={busy} disabled={!body.trim()}>
            <Send size={14} /> {isImpersonating ? "Send as advisor" : "Send"}
          </Button>
        </div>
      </div>
    </Card>
  );
}

function NewMessage({ onCancel, onSent }: { onCancel: () => void; onSent: (threadId: string) => void }) {
  const { investorId, accountId: ctxAccount, isImpersonating, investorName } = usePortalContext();
  const search = useSearchParams();
  const { data: accounts } = useTool<AccountRowLite[]>(investorId ? "list_accounts" : null, { investorId }, { interval: 0 });
  const [subject, setSubject] = useState(search.get("subject") ?? "");
  const [accountId, setAccountId] = useState(search.get("account") ?? ctxAccount ?? "");
  const [body, setBody] = useState(search.get("body") ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const picker = useFilePicker();
  const send = async () => {
    setBusy(true);
    setErr(null);
    const a = await attach(picker.files, investorId, accountId || undefined);
    if (a.error && !a.ids.length && picker.files.length) {
      setBusy(false);
      return setErr(a.error);
    }
    const r = await callTool<{ thread: { id: string } }>("send_message", { investorId, accountId: accountId || undefined, subject: subject.trim(), body: body.trim(), documentIds: a.ids.length ? a.ids : undefined });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    if (r.pendingApproval || !r.data?.thread) return onCancel();
    onSent(r.data.thread.id);
  };
  return (
    <Card className="space-y-4 px-6 py-5">
      <div className="flex items-center justify-between">
        <p className="text-lg font-bold text-gray-800">{isImpersonating ? `New message to ${investorName}` : "New message to your advisor"}</p>
        <button onClick={onCancel} className="text-gray-500 hover:text-gray-800" aria-label="Close"><X size={18} /></button>
      </div>
      <div className="grid gap-4 sm:grid-cols-[1fr_260px]">
        <Field label="Subject">
          <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="What is it about?" autoFocus />
        </Field>
        <Field label="Account (optional)">
          <Select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">General</option>
            {(accounts ?? []).map((a) => (
              <option key={a.id} value={a.id}>{a.name} ({a.number})</option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label="Message">
        <Textarea rows={7} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write your message…" />
      </Field>
      <Attachments files={picker.files} onRemove={(k) => picker.setFiles((f) => f.filter((_, i) => i !== k))} />
      {(err || picker.error) && <Alert>{err ?? picker.error}</Alert>}
      <div className="flex items-center justify-between">
        <button onClick={picker.open} className="inline-flex items-center gap-1.5 text-[13px] text-gray-600 hover:text-primary-700">
          <Paperclip size={14} /> Attach files
        </button>
        {picker.input}
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
          <Button size="sm" variant="primary" onClick={send} busy={busy} disabled={!subject.trim() || !body.trim()}>
            <Send size={14} /> Send
          </Button>
        </div>
      </div>
      <p className="text-xs text-gray-500">Messages are encrypted and stored with your client file. For urgent matters call your advisor. <Link href="/assistant" className="text-primary-700 hover:underline">Ask Nordhavn AI</Link> for quick questions about your portfolio.</p>
    </Card>
  );
}
