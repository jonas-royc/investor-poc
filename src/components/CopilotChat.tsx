"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { Brain, ChevronRight, Eye, Loader2, Plug, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CopilotPageContext } from "@/lib/copilot";
import type { Approval } from "@/lib/portal/types";
import { Composer } from "./Composer";
import { ConfirmationCard } from "./ai/ConfirmationCard";
import { ApprovalCard } from "./ops";
import { Markdown, cn, useTool } from "./ui";
import { BASE } from "@/lib/base";

type ToolPart = {
  type: string;
  toolName?: string;
  toolCallId: string;
  state: string;
  input?: Record<string, unknown>;
  output?: unknown;
  errorText?: string;
};

/** MCP tool results arrive as { content: [{ type: "text", text }] }; the text is JSON. */
function parseOutput(output: unknown): { data: unknown; isError: boolean } {
  const o = output as { content?: { type: string; text?: string }[]; isError?: boolean; structuredContent?: unknown } | undefined;
  if (o && Array.isArray(o.content)) {
    const text = o.content.map((c) => c.text ?? "").join("\n");
    try {
      return { data: o.structuredContent ?? JSON.parse(text), isError: Boolean(o.isError) };
    } catch {
      return { data: text, isError: Boolean(o.isError) };
    }
  }
  return { data: output, isError: false };
}

const SUGGESTIONS: Record<"advisor" | "investor", [string, string][]> = {
  advisor: [
    ["Onboarding queue", "Which onboardings have been stalled for more than two weeks, and what is missing for each?"],
    ["Capital calls", "Who has a capital call due next week, and is anyone at risk on liquidity?"],
    ["Client review", "Prepare a review for Erik Lindqvist"],
    ["Inbox", "Which investor messages are waiting on us? Summarise and suggest replies."],
  ],
  investor: [
    ["Unfunded commitments", "What is my unfunded commitment?"],
    ["Capital calls", "Explain my next capital call — how much, when, and what do I need to do?"],
    ["Performance", "How has Aurora Private Credit performed this year?"],
    ["Onboarding", "What is missing to finish my onboarding?"],
  ],
};

/** Friendly progress labels for the tools the copilots call most. */
const TOOL_LABELS: Record<string, [string, string]> = {
  get_my_context: ["Checking who you are", "Checked your profile"],
  get_investor_360: ["Gathering the full picture", "Gathered the full picture"],
  get_investor: ["Looking up the investor", "Looked up the investor"],
  list_investors: ["Searching investors", "Searched investors"],
  list_holdings: ["Looking at holdings", "Looked at holdings"],
  get_holding: ["Opening the holding", "Opened the holding"],
  list_transactions: ["Checking transactions", "Checked transactions"],
  list_documents: ["Searching documents", "Searched documents"],
  read_document: ["Reading the document", "Read the document"],
  get_opportunity: ["Reading the fund details", "Read the fund details"],
  list_opportunities: ["Looking at opportunities", "Looked at opportunities"],
  explain_suitability: ["Checking suitability facts", "Checked suitability facts"],
  match_opportunities: ["Matching opportunities", "Matched opportunities"],
  get_onboarding: ["Checking the onboarding", "Checked the onboarding"],
  get_liquidity_overview: ["Checking capital calls and liquidity", "Checked capital calls and liquidity"],
  find_stalled_onboardings: ["Finding stalled onboardings", "Found stalled onboardings"],
  start_agent_run: ["Starting an agent", "Started an agent"],
  run_python: ["Running Python", "Ran Python"],
};

const humanize = (name: string) => name.replace(/_/g, " ");

function contextLabel(c?: CopilotPageContext): string | null {
  if (!c) return null;
  if (c.label) return c.label;
  const ids = [c.holdingId, c.documentId, c.opportunityId, c.accountId, c.subscriptionId, c.threadId, c.transactionId, c.proposalId].filter(Boolean);
  return ids.length ? ids.join(" · ") : null;
}

/**
 * The copilot chat. `persona` only changes the wording (the server picks the persona from the signed-in role);
 * `context` tells the copilot what is on screen; `compact` is the slide-over layout. `initialPrompt` is sent once on
 * mount ("Ask AI" / "Explain" buttons, ?q= on the full page).
 */
export function CopilotChat({
  chatId,
  initialMessages,
  initialPrompt,
  onFirstMessage,
  context,
  persona = "advisor",
  compact,
  suggestions,
}: {
  chatId: string;
  initialMessages: UIMessage[];
  initialPrompt?: string;
  onFirstMessage?: () => void;
  context?: CopilotPageContext;
  persona?: "advisor" | "investor";
  compact?: boolean;
  suggestions?: [string, string][];
}) {
  const ctxRef = useRef(context);
  ctxRef.current = context;
  const transport = useMemo(() => new DefaultChatTransport({ api: `${BASE}/api/copilot`, body: () => ({ chatId, context: ctxRef.current }) }), [chatId]);
  const { messages, sendMessage, status, stop, error } = useChat({ id: chatId, messages: initialMessages, transport });
  const [input, setInput] = useState("");
  const busy = status === "submitted" || status === "streaming";
  const scrollRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  const send = (text: string) => {
    if (!text.trim() || busy) return;
    stick.current = true;
    if (messages.length === 0) onFirstMessage?.();
    sendMessage({ text: text.trim() });
    setInput("");
  };

  const sentInitial = useRef(false);
  useEffect(() => {
    if (!initialPrompt || sentInitial.current) return;
    const t = setTimeout(() => {
      sentInitial.current = true;
      send(initialPrompt);
      // The full page passes the prompt as ?q=…; drop it so a reload doesn't send it again.
      if (!compact && window.location.search.includes("q=")) window.history.replaceState(null, "", window.location.pathname);
    }, 50);
    return () => clearTimeout(t);
  }, [initialPrompt]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages, status]);

  const last = messages[messages.length - 1];
  const showThinking = busy && (!last || last.role === "user");
  const onScreen = contextLabel(context);
  const fileBase = typeof window !== "undefined" ? `${window.location.origin}${BASE}/api/ai/copilot-files/${chatId}/` : "";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        <div className={cn("mx-auto w-full max-w-3xl", compact ? "px-4 py-5" : "px-6 py-8")}>
          {messages.length === 0 && !busy ? (
            <div className={cn("text-center", compact ? "pt-6" : "pt-[10vh]")}>
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-lg bg-accent text-white">
                <Sparkles size={22} />
              </span>
              <h1 className="mt-4 leading-tight tracking-tight text-ink">{persona === "advisor" ? "Advisor Copilot" : "Ask Nordhavn AI"}</h1>
              <p className="mx-auto mt-2 max-w-lg text-[14px] text-muted">
                {persona === "advisor"
                  ? "Ask about any investor, account, onboarding, holding, capital call, subscription or message — or ask it to do the work. It uses the same tools as every agent, can hand big jobs to specialist agents and run Python for charts; anything with external or irreversible effect comes back for approval."
                  : "Ask about your portfolio, capital calls, documents or onboarding. I can prepare things for you — anything binding comes back to you to confirm. I give information, not investment advice."}
              </p>
              <div className={cn("mt-8 grid gap-2.5 text-left", !compact && "sm:grid-cols-2")}>
                {(suggestions ?? SUGGESTIONS[persona]).map(([label, p]) => (
                  <button key={label} onClick={() => send(p)} className="rounded-lg border border-line bg-white px-4 py-3 text-left text-sm transition-colors hover:border-line-strong hover:bg-subtle">
                    <span className="font-medium text-ink">{label}</span>
                    <span className="mt-0.5 line-clamp-2 block text-[13px] text-muted">{p}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-7">
              {messages.map((m) => (
                <MessageView key={m.id} message={m} streaming={busy && m.id === last?.id} persona={persona} fileBase={fileBase} />
              ))}
              {showThinking && (
                <div className="flex items-center gap-2 text-sm text-muted">
                  <Sparkles size={16} className="animate-pulse text-accent" /> Thinking…
                </div>
              )}
              {error && <div className="rounded-lg border border-danger/20 bg-danger-soft px-4 py-3 text-sm text-danger">{error.message || "Something went wrong."}</div>}
            </div>
          )}
        </div>
      </div>
      <div className="bg-gradient-to-t from-white via-white to-white/0 pt-2">
        <div className={cn("mx-auto w-full max-w-3xl pb-5", compact ? "px-4" : "px-6")}>
          {onScreen && (
            <p className="mb-1.5 inline-flex max-w-full items-center gap-1.5 rounded-full bg-subtle px-2.5 py-0.5 text-[11px] text-muted" title="The copilot knows what is on this page">
              <Eye size={11} className="shrink-0" /> <span className="truncate">Looking at: {onScreen}</span>
            </p>
          )}
          <Composer
            value={input}
            onChange={setInput}
            onSubmit={() => send(input)}
            onStop={stop}
            busy={busy}
            placeholder={persona === "advisor" ? "Ask Advisor Copilot…" : "Ask Nordhavn AI…"}
            autoFocus
            footer={persona === "advisor" ? "Sends, signatures and submissions come back for approval" : "AI can make mistakes and does not give investment advice. Anything binding needs your confirmation."}
          />
        </div>
      </div>
    </div>
  );
}

/** Sandbox file links (charts the Advisor Copilot made with Python) → the copilot files route of this chat. */
const withFiles = (text: string, fileBase: string) => (fileBase ? text.replace(/\]\(sandbox:\/?(?:work\/)?/g, `](${fileBase}`) : text);

function MessageView({ message, streaming, persona, fileBase }: { message: UIMessage; streaming: boolean; persona: "advisor" | "investor"; fileBase: string }) {
  if (message.role === "user") {
    const text = message.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] whitespace-pre-wrap rounded-lg rounded-br-md bg-subtle px-4 py-2.5 text-[15px] text-ink">{text}</div>
      </div>
    );
  }
  const parts = message.parts;
  return (
    <div className="flex gap-3.5">
      <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent text-white">
        <Sparkles size={14} />
      </span>
      <div className="min-w-0 flex-1 space-y-3">
        {parts.map((part, i) => {
          if (part.type === "text")
            return part.text ? (
              <div key={i} className={streaming && i === parts.length - 1 ? "caret" : undefined}>
                <Markdown>{withFiles(part.text, persona === "advisor" ? fileBase : "")}</Markdown>
              </div>
            ) : null;
          if (part.type === "reasoning") return part.text?.trim() ? <Reasoning key={i} text={part.text} live={streaming && i === parts.length - 1} /> : null;
          if (part.type === "dynamic-tool" || part.type.startsWith("tool-")) return <ToolCall key={i} part={part as unknown as ToolPart} persona={persona} />;
          return null;
        })}
      </div>
    </div>
  );
}

function Reasoning({ text, live }: { text: string; live: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="text-sm">
      <button onClick={() => setOpen((o) => !o)} className="inline-flex items-center gap-1.5 text-muted hover:text-ink">
        <Brain size={14} className={live ? "animate-pulse text-accent" : undefined} />
        {live ? "Thinking…" : "Thought process"}
        <ChevronRight size={14} className={cn("transition-transform", open && "rotate-90")} />
      </button>
      {open && <div className="mt-2 whitespace-pre-wrap border-l-2 border-line pl-3 text-[13px] leading-relaxed text-muted">{text}</div>}
    </div>
  );
}

function ToolCall({ part, persona }: { part: ToolPart; persona: "advisor" | "investor" }) {
  const name = part.toolName ?? part.type.replace(/^tool-/, "");
  const pending = part.state === "input-streaming" || part.state === "input-available";
  const parsed = part.state === "output-available" ? parseOutput(part.output) : null;
  const failed = part.state === "output-error" || parsed?.isError;
  const [open, setOpen] = useState(false);
  const approval = parsed && !parsed.isError && typeof parsed.data === "object" && parsed.data && (parsed.data as { pendingApproval?: boolean }).pendingApproval ? (parsed.data as { approvalId: string }).approvalId : null;
  const labels = TOOL_LABELS[name];
  const label = pending
    ? `${labels?.[0] ?? `Calling ${humanize(name)}`}…`
    : failed
      ? `${labels?.[1] ?? humanize(name)} — failed`
      : approval
        ? `${humanize(name)} → ${persona === "investor" ? "waiting for your confirmation" : "submitted for approval"}`
        : (labels?.[1] ?? humanize(name));

  return (
    <div className="text-sm">
      <button onClick={() => setOpen((o) => !o)} className="inline-flex max-w-full items-center gap-2 rounded-md border border-line bg-white py-1 pl-2 pr-3 text-[13px] text-ink-soft hover:bg-subtle">
        {pending ? <Loader2 size={14} className="animate-spin text-accent" /> : failed ? <X size={14} className="text-danger" /> : <Plug size={14} className="text-accent" />}
        <span className="truncate">{label}</span>
        <ChevronRight size={13} className={cn("shrink-0 text-faint transition-transform", open && "rotate-90")} />
      </button>
      {open && (
        <pre className="mt-2 max-h-72 overflow-auto rounded-lg border border-line bg-subtle p-3 text-xs text-ink-soft">
          {JSON.stringify({ tool: name, input: part.input, output: parsed?.data ?? part.errorText }, null, 2)}
        </pre>
      )}
      {approval && <InlineApproval id={approval} investorView={persona === "investor"} />}
    </div>
  );
}

function InlineApproval({ id, investorView }: { id: string; investorView?: boolean }) {
  const { data } = useTool<Approval[]>("list_approvals", {}, { interval: 5000 });
  const a = data?.find((x) => x.id === id);
  if (!a) return null;
  return <div className="mt-2">{investorView ? <ConfirmationCard approval={a} compact /> : <ApprovalCard approval={a} compact />}</div>;
}
