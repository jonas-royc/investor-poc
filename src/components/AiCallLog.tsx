"use client";

import { AlertTriangle, Brain, Check, ChevronRight, Copy, Download, FileText, MessagesSquare, Sparkles, Wrench } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import type { AiCallRecord, AiCallSummary, AiConversationMeta, AiLogKind, AiResponseBlock } from "@/lib/types";
import { BASE } from "@/lib/base";
import { Card, Spinner, cn, usePolling } from "./ui";

/**
 * The AI interaction log of one conversation (an agent run, a Copilot chat, a document read): every model call with
 * the exact request sent to the provider and the response that came back. Calls load their bodies only when opened.
 */

const conversationUrl = (kind: AiLogKind, id: string) => `${BASE}/api/ai-log/${kind}/${encodeURIComponent(id)}`;
const fmtTokens = (n?: number) => (n === undefined ? "–" : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
const fmtMs = (ms?: number) => (ms === undefined ? "" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

/** A collapsed section (closed by default) that loads the log when opened. */
export function AiConversationSection({ kind, id, live, hint }: { kind: AiLogKind; id: string; live?: boolean; hint?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="mt-8">
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 text-left text-sm font-medium text-ink">
        <ChevronRight size={15} className={cn("shrink-0 text-faint transition-transform", open && "rotate-90")} />
        <MessagesSquare size={14} className="text-accent" /> AI conversation
        <span className="font-normal text-muted">· every model request and response{hint ? <> · {hint}</> : null}</span>
      </button>
      {open && (
        <div className="mt-3">
          <AiCallLog kind={kind} id={id} live={live} />
        </div>
      )}
    </section>
  );
}

export function AiCallLog({ kind, id, live }: { kind: AiLogKind; id: string; live?: boolean }) {
  const { data, error } = usePolling<{ meta?: AiConversationMeta; calls: AiCallSummary[] }>(conversationUrl(kind, id), { interval: live ? 3000 : 0 });
  if (error) return <p className="text-[13px] text-danger">{error}</p>;
  if (!data) return <Spinner className="py-6" />;
  if (!data.calls.length) {
    return <p className="text-[13px] text-muted">{live ? "No model calls recorded yet." : "No model calls were recorded for this conversation (the log started with this version of the app)."}</p>;
  }
  const { meta, calls } = data;
  return (
    <div>
      <p className="mb-2 text-[12px] text-muted">
        {calls.length} model call{calls.length === 1 ? "" : "s"}
        {meta ? ` · ${fmtTokens(meta.inputTokens)} tokens in / ${fmtTokens(meta.outputTokens)} out` : ""}
        {meta?.errors ? ` · ${meta.errors} failed` : ""} · requests are shown as sent to the provider, large PDFs and images by size and SHA-256.
      </p>
      <div className="overflow-hidden rounded-lg border border-line bg-white">
        {calls.map((c, i) => (
          <CallRow key={c.seq} kind={kind} id={id} call={c} first={i === 0} />
        ))}
      </div>
    </div>
  );
}

function CallRow({ kind, id, call, first }: { kind: AiLogKind; id: string; call: AiCallSummary; first: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={cn(!first && "border-t border-line")}>
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-subtle">
        <span className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-subtle px-1.5 text-[11px] font-semibold tabular-nums text-muted">{call.seq}</span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 text-[12px] text-muted">
            <span className="font-mono text-ink-soft">{call.model}</span>
            <span>
              {call.messages} msg{call.newMessages < call.messages ? ` (+${call.newMessages})` : ""} · {call.tools} tools
            </span>
            <span className="tabular-nums">
              {fmtTokens(call.inputTokens)} in / {fmtTokens(call.outputTokens)} out
            </span>
            {call.finishReason && <span>· {call.finishReason}</span>}
            {call.status !== "ok" && (
              <span className={cn("inline-flex items-center gap-1 rounded-full px-1.5 py-px text-[11px]", call.status === "error" ? "bg-danger-soft text-danger" : "bg-warn-soft text-warn")}>
                <AlertTriangle size={10} /> {call.status}
              </span>
            )}
          </span>
          {(call.preview || call.error) && <span className={cn("mt-0.5 block truncate text-[12.5px]", call.error ? "text-danger" : "text-ink-soft")}>{call.error ?? call.preview}</span>}
        </span>
        <span className="shrink-0 text-[11px] tabular-nums text-faint">{fmtMs(call.durationMs)}</span>
        <ChevronRight size={14} className={cn("shrink-0 text-faint transition-transform", open && "rotate-90")} />
      </button>
      {open && <CallDetail kind={kind} id={id} seq={call.seq} />}
    </div>
  );
}

function CallDetail({ kind, id, seq }: { kind: AiLogKind; id: string; seq: number }) {
  const { data: call, error } = usePolling<AiCallRecord>(`${conversationUrl(kind, id)}/${seq}`, { interval: 0 });
  const [raw, setRaw] = useState(false);
  if (error) return <p className="border-t border-line px-3.5 py-3 text-[13px] text-danger">{error}</p>;
  if (!call) return <Spinner className="border-t border-line py-6" />;
  const req = (call.request ?? {}) as AnthropicRequest;
  return (
    <div className="space-y-4 border-t border-line bg-subtle/40 px-3.5 py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted">
        <span>
          {new Date(call.at).toLocaleString()} · {fmtMs(call.durationMs)}
          {call.url ? <> · <span className="font-mono">{call.url}</span></> : null}
        </span>
        <span className="flex items-center gap-1.5">
          <SmallButton onClick={() => setRaw((r) => !r)}>{raw ? "Formatted" : "Raw JSON"}</SmallButton>
          <CopyButton label="Copy request" value={() => JSON.stringify(call.request, null, 2)} />
          <CopyButton label="Copy response" value={() => JSON.stringify(call.response ?? null, null, 2)} />
          <SmallButton
            onClick={() => {
              const blob = new Blob([JSON.stringify(call, null, 2)], { type: "application/json" });
              const a = document.createElement("a");
              a.href = URL.createObjectURL(blob);
              a.download = `ai-call-${kind}-${id}-${seq}.json`;
              a.click();
              URL.revokeObjectURL(a.href);
            }}
          >
            <Download size={12} /> JSON
          </SmallButton>
        </span>
      </div>
      {call.error && <p className="rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger">{call.error}</p>}
      {raw ? (
        <>
          <Labeled label="Request">
            <JsonBlock value={call.request} tall />
          </Labeled>
          <Labeled label="Response">
            <JsonBlock value={call.response ?? null} tall />
          </Labeled>
        </>
      ) : (
        <>
          <RequestView req={req} newMessages={call.newMessages} />
          <ResponseView call={call} />
        </>
      )}
    </div>
  );
}

// ---------- request (Anthropic Messages API body) ----------

interface AnthropicBlock {
  type: string;
  text?: string;
  thinking?: string;
  name?: string;
  id?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
  source?: { type?: string; media_type?: string; data?: string };
  title?: string;
  [key: string]: unknown;
}
interface AnthropicRequest {
  system?: string | AnthropicBlock[];
  messages?: { role: string; content: string | AnthropicBlock[] }[];
  tools?: { name?: string; description?: string; input_schema?: unknown; [key: string]: unknown }[];
  [key: string]: unknown;
}

function RequestView({ req, newMessages }: { req: AnthropicRequest; newMessages: number }) {
  const messages = req.messages ?? [];
  const [showEarlier, setShowEarlier] = useState(false);
  const earlier = Math.max(0, messages.length - newMessages);
  const toolNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of messages) if (Array.isArray(m.content)) for (const b of m.content) if (b.type === "tool_use" && b.id && b.name) map.set(b.id, b.name);
    return map;
  }, [messages]);
  const { system, messages: _m, tools, ...params } = req;
  const systemText = typeof system === "string" ? system : Array.isArray(system) ? system.map((b) => b.text ?? JSON.stringify(b)).join("\n\n") : undefined;
  return (
    <Labeled label="Request">
      <div className="space-y-2">
        <Disclosure title="Parameters" meta={Object.keys(params).join(", ")}>
          <JsonBlock value={params} />
        </Disclosure>
        {systemText !== undefined && (
          <Disclosure title="System prompt" meta={`${systemText.length.toLocaleString()} characters`}>
            <TextBlock text={systemText} />
          </Disclosure>
        )}
        {tools && tools.length > 0 && (
          <Disclosure title="Tools" meta={`${tools.length} definitions`}>
            <div className="divide-y divide-line">
              {tools.map((t, i) => (
                <ToolDefinition key={i} tool={t} />
              ))}
            </div>
          </Disclosure>
        )}
        <div className="rounded-md border border-line bg-white">
          <p className="border-b border-line px-3 py-2 text-[12px] font-medium text-ink">
            Messages <span className="font-normal text-muted">· {messages.length}{earlier > 0 ? `, ${newMessages} new in this call` : ""}</span>
          </p>
          {earlier > 0 && (
            <button onClick={() => setShowEarlier((s) => !s)} className="flex w-full items-center gap-1.5 border-b border-line px-3 py-1.5 text-left text-[12px] text-muted hover:bg-subtle hover:text-ink">
              <ChevronRight size={12} className={cn("transition-transform", showEarlier && "rotate-90")} />
              {showEarlier ? "Hide" : "Show"} {earlier} earlier message{earlier === 1 ? "" : "s"} (sent in previous calls)
            </button>
          )}
          <div className="divide-y divide-line">
            {messages.map((m, i) => (i < earlier && !showEarlier ? null : <MessageView key={i} index={i + 1} message={m} toolNames={toolNames} faded={i < earlier} />))}
          </div>
        </div>
      </div>
    </Labeled>
  );
}

function ToolDefinition({ tool }: { tool: NonNullable<AnthropicRequest["tools"]>[number] }) {
  const [open, setOpen] = useState(false);
  const { name, description, ...rest } = tool;
  return (
    <div>
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-subtle">
        <ChevronRight size={12} className={cn("shrink-0 text-faint transition-transform", open && "rotate-90")} />
        <span className="shrink-0 font-mono text-[12px] text-ink">{name ?? String(rest.type ?? "tool")}</span>
        <span className="min-w-0 truncate text-[12px] text-muted">{description}</span>
      </button>
      {open && (
        <div className="space-y-2 px-3 pb-2.5">
          {description && <TextBlock text={description} />}
          <JsonBlock value={rest} />
        </div>
      )}
    </div>
  );
}

function MessageView({ index, message, toolNames, faded }: { index: number; message: NonNullable<AnthropicRequest["messages"]>[number]; toolNames: Map<string, string>; faded: boolean }) {
  const blocks: AnthropicBlock[] = typeof message.content === "string" ? [{ type: "text", text: message.content }] : (message.content ?? []);
  return (
    <div className={cn("flex gap-3 px-3 py-2.5", faded && "bg-subtle/50")}>
      <span className={cn("mt-0.5 w-[70px] shrink-0 text-[11px] font-medium uppercase tracking-wider", message.role === "assistant" ? "text-accent" : "text-faint")}>
        {index}. {message.role}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        {blocks.map((b, i) => (
          <RequestBlock key={i} block={b} toolNames={toolNames} />
        ))}
      </div>
    </div>
  );
}

function RequestBlock({ block, toolNames }: { block: AnthropicBlock; toolNames: Map<string, string> }) {
  switch (block.type) {
    case "text":
      return <TextBlock text={block.text ?? ""} />;
    case "thinking":
      return (
        <BlockLabel icon={<Brain size={11} />} label="Thinking">
          <TextBlock text={block.thinking ?? ""} muted />
        </BlockLabel>
      );
    case "redacted_thinking":
      return <p className="text-[12px] italic text-faint">[redacted thinking]</p>;
    case "tool_use":
      return (
        <BlockLabel icon={<Wrench size={11} />} label={<>Tool call <span className="font-mono normal-case tracking-normal text-ink">{block.name}</span></>}>
          <JsonBlock value={block.input} />
        </BlockLabel>
      );
    case "tool_result":
      return (
        <BlockLabel icon={<Wrench size={11} />} label={<>Tool result <span className="font-mono normal-case tracking-normal text-ink">{toolNames.get(block.tool_use_id ?? "") ?? block.tool_use_id}</span>{block.is_error ? <span className="text-danger"> · error</span> : null}</>}>
          <TextBlock text={toolResultText(block.content)} />
        </BlockLabel>
      );
    case "document":
    case "image":
      return (
        <p className="inline-flex items-center gap-1.5 rounded-md bg-subtle px-2 py-1 text-[12px] text-muted">
          <FileText size={12} /> {block.type} {block.title ? `“${block.title}” ` : ""}· {block.source?.media_type ?? block.source?.type} · <span className="font-mono">{block.source?.data && block.source.data.length < 300 ? block.source.data : `${block.source?.data?.length ?? 0} characters`}</span>
        </p>
      );
    default:
      return <JsonBlock value={block} />;
  }
}

function toolResultText(content: unknown): string {
  if (typeof content === "string") return prettyMaybeJson(content);
  if (Array.isArray(content)) return content.map((c: AnthropicBlock) => (c.type === "text" ? prettyMaybeJson(c.text ?? "") : JSON.stringify(c, null, 2))).join("\n\n");
  return JSON.stringify(content, null, 2);
}

function prettyMaybeJson(text: string): string {
  const t = text.trim();
  if (!(t.startsWith("{") || t.startsWith("["))) return text;
  try {
    return JSON.stringify(JSON.parse(t), null, 2);
  } catch {
    return text;
  }
}

// ---------- response ----------

function ResponseView({ call }: { call: AiCallRecord }) {
  const r = call.response;
  if (!r) return <Labeled label="Response"><p className="text-[13px] text-muted">No response was received.</p></Labeled>;
  const usage = r.usage as { inputTokens?: { total?: number; noCache?: number; cacheRead?: number; cacheWrite?: number }; outputTokens?: { total?: number; text?: number; reasoning?: number } } | undefined;
  const facts = [
    r.id && ["Response id", r.id],
    r.modelId && ["Model", r.modelId],
    r.finishReason && ["Stop reason", `${r.finishReason.unified ?? ""}${r.finishReason.raw && r.finishReason.raw !== r.finishReason.unified ? ` (${r.finishReason.raw})` : ""}`],
    usage?.inputTokens && ["Input tokens", `${usage.inputTokens.total ?? "–"}${usage.inputTokens.cacheRead ? ` · ${usage.inputTokens.cacheRead} cache read` : ""}${usage.inputTokens.cacheWrite ? ` · ${usage.inputTokens.cacheWrite} cache write` : ""}`],
    usage?.outputTokens && ["Output tokens", `${usage.outputTokens.total ?? "–"}${usage.outputTokens.reasoning ? ` · ${usage.outputTokens.reasoning} reasoning` : ""}`],
    r.requestId && ["Request id", r.requestId],
  ].filter(Boolean) as [string, string][];
  return (
    <Labeled label="Response">
      <div className="space-y-2">
        <div className="rounded-md border border-line bg-white px-3 py-2.5">
          {r.content.length === 0 ? <p className="text-[13px] text-muted">No content.</p> : <div className="space-y-2.5">{r.content.map((b, i) => <ResponseBlockView key={i} block={b} />)}</div>}
        </div>
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-0.5 px-1 text-[12px]">
          {facts.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-faint">{k}</dt>
              <dd className="break-all font-mono text-ink-soft">{v}</dd>
            </div>
          ))}
        </dl>
        {(r.warnings?.length ?? 0) > 0 && (
          <Disclosure title="Warnings" meta={String(r.warnings!.length)}>
            <JsonBlock value={r.warnings} />
          </Disclosure>
        )}
        {(r.events?.length ?? 0) > 0 && (
          <Disclosure title="Provider events" meta={String(r.events!.length)}>
            <JsonBlock value={r.events} />
          </Disclosure>
        )}
        {r.providerMetadata != null && (
          <Disclosure title="Provider metadata">
            <JsonBlock value={r.providerMetadata} />
          </Disclosure>
        )}
      </div>
    </Labeled>
  );
}

function ResponseBlockView({ block }: { block: AiResponseBlock }) {
  if (block.type === "text") return <BlockLabel icon={<Sparkles size={11} />} label="Text"><TextBlock text={String(block.text ?? "")} /></BlockLabel>;
  if (block.type === "reasoning") return <BlockLabel icon={<Brain size={11} />} label="Thinking"><TextBlock text={String(block.text ?? "") || "(summary not shown)"} muted /></BlockLabel>;
  if (block.type === "tool-call") {
    const b = block as Extract<AiResponseBlock, { type: "tool-call" }>;
    return (
      <BlockLabel icon={<Wrench size={11} />} label={<>Tool call <span className="font-mono normal-case tracking-normal text-ink">{b.toolName}</span></>}>
        <JsonBlock value={b.input} />
      </BlockLabel>
    );
  }
  return <JsonBlock value={block} />;
}

// ---------- primitives ----------

function Labeled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-faint">{label}</p>
      {children}
    </div>
  );
}

function BlockLabel({ icon, label, children }: { icon: ReactNode; label: ReactNode; children: ReactNode }) {
  return (
    <div>
      <p className="mb-1 inline-flex items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-faint">
        {icon} {label}
      </p>
      {children}
    </div>
  );
}

function Disclosure({ title, meta, children }: { title: string; meta?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-md border border-line bg-white">
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-1.5 px-3 py-2 text-left">
        <ChevronRight size={12} className={cn("shrink-0 text-faint transition-transform", open && "rotate-90")} />
        <span className="text-[12px] font-medium text-ink">{title}</span>
        {meta && <span className="min-w-0 truncate text-[12px] text-muted">· {meta}</span>}
      </button>
      {open && <div className="border-t border-line p-2.5">{children}</div>}
    </div>
  );
}

function TextBlock({ text, muted }: { text: string; muted?: boolean }) {
  return <pre className={cn("max-h-96 overflow-auto whitespace-pre-wrap break-words font-sans text-[13px] leading-relaxed", muted ? "text-muted" : "text-ink-soft")}>{text}</pre>;
}

function JsonBlock({ value, tall }: { value: unknown; tall?: boolean }) {
  return <pre className={cn("overflow-auto whitespace-pre-wrap break-words rounded-md bg-subtle p-2.5 font-mono text-[12px] text-ink-soft", tall ? "max-h-[70vh]" : "max-h-80")}>{typeof value === "string" ? value : JSON.stringify(value, null, 2)}</pre>;
}

function SmallButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button onClick={onClick} className="inline-flex h-7 items-center gap-1.5 rounded border border-line bg-white px-2.5 text-[12px] text-ink-soft hover:bg-hover hover:text-ink">
      {children}
    </button>
  );
}

function CopyButton({ label, value }: { label: string; value: () => string }) {
  const [copied, setCopied] = useState(false);
  return (
    <SmallButton
      onClick={() => {
        navigator.clipboard.writeText(value());
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? "Copied" : label}
    </SmallButton>
  );
}

/** Logged conversations outside agent runs (Copilot chats, document reads…), each expandable to its calls. */
export function AiConversationList({ conversations, empty, linkFor }: { conversations: AiConversationMeta[] | undefined; empty: string; linkFor?: (c: AiConversationMeta) => string | undefined }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!conversations) return <Spinner />;
  if (!conversations.length) return <p className="py-8 text-center text-sm text-muted">{empty}</p>;
  return (
    <Card className="overflow-hidden">
      {conversations.map((c, i) => {
        const key = `${c.kind}/${c.id}`;
        const isOpen = open === key;
        const href = linkFor?.(c);
        return (
          <div key={key} className={cn(i > 0 && "border-t border-line")}>
            <button onClick={() => setOpen(isOpen ? null : key)} className="flex w-full items-center gap-4 px-4 py-3 text-left hover:bg-subtle">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-ink">{c.label ?? c.id}</span>
                <span className="mt-0.5 block text-[12px] text-muted">
                  {new Date(c.lastAt).toLocaleString()}
                  {c.owner ? ` · ${c.owner}` : ""} · {c.calls} call{c.calls === 1 ? "" : "s"} · {fmtTokens(c.inputTokens)} in / {fmtTokens(c.outputTokens)} out
                  {c.errors ? <span className="text-danger"> · {c.errors} failed</span> : null}
                </span>
              </span>
              <ChevronRight size={16} className={cn("shrink-0 text-faint transition-transform", isOpen && "rotate-90")} />
            </button>
            {isOpen && (
              <div className="border-t border-line bg-subtle/30 px-4 py-3">
                {href && (
                  <Link href={href} className="mb-2 inline-block text-[12px] text-accent hover:underline">
                    Open the conversation
                  </Link>
                )}
                <AiCallLog kind={c.kind} id={c.id} />
              </div>
            )}
          </div>
        );
      })}
    </Card>
  );
}
