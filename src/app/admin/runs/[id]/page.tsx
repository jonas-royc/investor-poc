"use client";

import {
  AlertTriangle,
  ArrowLeft,
  Code2,
  Download,
  FileText,
  ImageIcon,
  Brain,
  Check,
  ChevronRight,
  Copy,
  Info,
  Loader2,
  Plug,
  RotateCcw,
  Sparkles,
  Square,
  Wand2,
  X,
} from "lucide-react";
import Link from "next/link";
import { use, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AiConversationSection } from "@/components/AiCallLog";
import { ApprovalCard, useInvestors } from "@/components/ops";
import { AgentAvatar, Button, Card, LinkButton, LiveDot, Markdown, StatusBadge, cn, duration, runFileUrl, usePolling, useTicker, useTool } from "@/components/ui";
import { useRunStream } from "@/components/useRunStream";
import type { Approval } from "@/lib/portal/types";
import type { AgentDefinition, Run, RunEvent } from "@/lib/types";
import { BASE } from "@/lib/base";

export default function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { run, error } = useRunStream(id);
  const { data: agent } = usePolling<AgentDefinition>(run ? `${BASE}/api/agents/${run.agentId}` : null, { interval: 60_000 });
  const { data: approvals } = useTool<Approval[]>("list_approvals", {}, { interval: 4000 });
  const investors = useInvestors();
  useTicker(run?.status === "running");

  const bottomRef = useRef<HTMLDivElement>(null);
  const eventCount = run?.events.length ?? 0;
  useEffect(() => {
    if (run?.status === "running") bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [eventCount, run?.status]);

  // While running we follow the activity at the bottom; once the run ends, jump back up to the outcome
  // (result, or the error / approval requests above it). Only when we watched it finish, not on opening an old run.
  const outcomeRef = useRef<HTMLDivElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const wasRunning = useRef(false);
  useEffect(() => {
    if (!run) return;
    if (run.status === "running") {
      wasRunning.current = true;
      return;
    }
    if (!wasRunning.current) return;
    wasRunning.current = false;
    (resultRef.current ?? outcomeRef.current)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [run?.status]);

  if (error && !run) {
    return (
      <div className="mx-auto max-w-4xl px-8 py-10 text-sm text-muted">
        Run not found. <Link className="text-accent" href="/admin/runs">Back to runs</Link>
      </div>
    );
  }
  if (!run) {
    return (
      <div className="flex h-[60vh] items-center justify-center text-muted">
        <Loader2 className="animate-spin" size={20} />
      </div>
    );
  }

  const cancel = async () => {
    await fetch(`${BASE}/api/runs/${run.id}/cancel`, { method: "POST" });
  };
  const runAgain = async () => {
    const res = await fetch(`${BASE}/api/ai/run`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: run.agentId, task: run.task, investorId: run.investorId, refId: run.trigger?.refId, label: run.trigger?.label }),
    });
    const { runId } = await res.json();
    if (runId) router.push(`/admin/runs/${runId}`);
  };
  const requested = (approvals ?? []).filter((x) => x.requestedBy.runId === run.id);
  const toolCalls = run.events.filter((e) => e.type === "tool").length;

  return (
    <div className="mx-auto w-full max-w-4xl px-8 py-8">
      <Link href="/admin/runs" className="inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink">
        <ArrowLeft size={14} /> All runs
      </Link>

      <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3.5">
          <AgentAvatar icon={agent?.icon} size="lg" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {agent ? (
                <Link href={`/admin/agents/${run.agentId}`} className="font-heading text-[2.125rem] font-bold leading-tight tracking-tight text-ink hover:underline">
                  {run.agentName}
                </Link>
              ) : (
                <span className="font-heading text-[2.125rem] font-bold leading-tight tracking-tight text-ink">{run.agentName}</span>
              )}
              <StatusBadge status={run.status} />

            </div>
            <p className="mt-1 text-[13px] text-muted">
              v{run.agentVersion} · for {run.owner} · {run.source}{run.trigger?.label ? ` (${run.trigger.label})` : ""} · {new Date(run.startedAt).toLocaleString()} · {duration(run.startedAt, run.finishedAt)} ·{" "}
              {run.steps} step{run.steps === 1 ? "" : "s"} · {toolCalls} tool call{toolCalls === 1 ? "" : "s"}
              {run.usage?.inputTokens ? ` · ${(run.usage.inputTokens / 1000).toFixed(1)}k in / ${((run.usage.outputTokens ?? 0) / 1000).toFixed(1)}k out` : ""}
            </p>
            {run.investorId && (
              <p className="mt-1 text-[13px]">
                <Link href={`/admin/investors/${run.investorId}`} className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[12px] text-accent hover:underline">
                  Investor: {investors?.find((x) => x.id === run.investorId)?.name ?? run.investorId}
                </Link>
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-col items-end gap-2">
          <div className="flex items-center gap-2">
            {run.status === "running" ? (
              <Button onClick={cancel} variant="danger" size="sm">
                <Square size={12} fill="currentColor" /> Stop
              </Button>
            ) : (
              agent && (
                <>
                  <Button onClick={runAgain} size="sm">
                    <RotateCcw size={13} /> Run again
                  </Button>
                  <LinkButton href={`/admin/agents/${run.agentId}?tab=config`} variant="primary" size="sm">
                    <Wand2 size={13} /> Tune agent
                  </LinkButton>
                </>
              )
            )}
          </div>
        </div>
      </div>

      <Card className="mt-6 px-5 py-4">
        <p className="text-[11px] font-medium uppercase tracking-wider text-faint">Task</p>
        <p className="mt-1.5 whitespace-pre-wrap text-[15px] text-ink">{run.task}</p>
      </Card>

      <div ref={outcomeRef} className="scroll-mt-6" />
      {run.status === "failed" && run.error && (
        <div className="mt-4 flex gap-2.5 rounded-lg border border-danger/20 bg-danger-soft px-5 py-4 text-sm text-danger">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span className="break-words">{run.error}</span>
        </div>
      )}

      {requested.length > 0 && (
        <section className="mt-4 space-y-2">
          <p className="text-[13px] font-medium text-ink">Approval requests from this run</p>
          {requested.map((a) => (
            <ApprovalCard key={a.id} approval={a} compact />
          ))}
        </section>
      )}

      {run.result && run.status === "completed" && (
        <div ref={resultRef} className="scroll-mt-6">
          <ResultCard result={run.result} runId={run.id} />
        </div>
      )}
      {run.files && run.files.length > 0 && <FilesCard runId={run.id} files={run.files} />}

      <section className="mt-8">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-medium text-ink">
          {run.status === "running" && <LiveDot />} Activity
        </h2>
        <Timeline events={run.events} running={run.status === "running"} runId={run.id} />
      </section>

      <AiConversationSection kind="run" id={run.id} live={run.status === "running"} hint={`${run.steps} step${run.steps === 1 ? "" : "s"}`} />
      <div ref={bottomRef} />
    </div>
  );
}

function ResultCard({ result, runId }: { result: string; runId: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Card className="mt-4 overflow-hidden">
      <div className="flex items-center justify-between border-b border-line bg-subtle/60 px-5 py-2.5">
        <p className="flex items-center gap-2 text-[13px] font-medium text-ink">
          <Sparkles size={14} className="text-accent" /> Result
        </p>
        <button
          onClick={() => {
            navigator.clipboard.writeText(result);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] text-muted hover:bg-hover hover:text-ink"
        >
          {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <div className="px-6 py-5">
        <Markdown runId={runId}>{result}</Markdown>
      </div>
    </Card>
  );
}

function Timeline({ events, running, runId }: { events: RunEvent[]; running: boolean; runId: string }) {
  if (events.length === 0) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted">
        <Loader2 size={14} className="animate-spin" /> Starting…
      </div>
    );
  }
  return (
    <ol className="relative space-y-3 border-l border-line pl-6">
      {events.map((event, i) => (
        <li key={i} className="relative">
          <EventView event={event} live={running && i === events.length - 1} runId={runId} />
        </li>
      ))}
      {running && (
        <li className="relative">
          <Dot className="bg-accent text-white">
            <Loader2 size={10} className="animate-spin" />
          </Dot>
          <p className="text-[13px] text-muted">Working…</p>
        </li>
      )}
    </ol>
  );
}

function Dot({ className, children }: { className?: string; children?: React.ReactNode }) {
  return (
    <span className={cn("absolute -left-[33px] top-0.5 inline-flex h-[18px] w-[18px] items-center justify-center rounded-full ring-4 ring-white", className)}>
      {children}
    </span>
  );
}

function EventView({ event, live, runId }: { event: RunEvent; live: boolean; runId: string }) {
  const [open, setOpen] = useState(false);
  switch (event.type) {
    case "log":
      return (
        <>
          <Dot className={event.level === "info" ? "bg-subtle text-muted" : event.level === "warn" ? "bg-warn-soft text-warn" : "bg-danger-soft text-danger"}>
            {event.level === "info" ? <Info size={10} /> : <AlertTriangle size={10} />}
          </Dot>
          <p className={cn("text-[13px]", event.level === "info" ? "text-muted" : event.level === "warn" ? "text-warn" : "text-danger")}>
            {event.message}
          </p>
        </>
      );
    case "step":
      return (
        <>
          <Dot className="bg-white text-[9px] font-semibold text-muted ring-1 ring-line">{event.step}</Dot>
          <p className="text-[11px] font-medium uppercase tracking-wider text-faint">Step {event.step}</p>
        </>
      );
    case "reasoning":
      return (
        <>
          <Dot className="bg-subtle text-muted">
            <Brain size={10} />
          </Dot>
          <button onClick={() => setOpen((o) => !o)} className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink">
            {live ? "Thinking…" : "Thought process"}
            <ChevronRight size={13} className={cn("transition-transform", open && "rotate-90")} />
          </button>
          {(open || live) && <p className="mt-1.5 whitespace-pre-wrap text-[13px] leading-relaxed text-muted">{event.text}</p>}
        </>
      );
    case "text":
      return (
        <>
          <Dot className="bg-accent-soft text-accent">
            <Sparkles size={10} />
          </Dot>
          <div className={cn("rounded-lg bg-white", live && "caret")}>
            <Markdown className="text-[14px]" runId={runId}>{event.text}</Markdown>
          </div>
        </>
      );
    case "tool":
      if (event.toolName === "run_python") return <PythonCell event={event} runId={runId} />;
      return (
        <>
          <Dot
            className={
              event.state === "running" || event.state === "input-streaming"
                ? "bg-accent text-white"
                : event.state === "error"
                  ? "bg-danger-soft text-danger"
                  : "bg-accent-soft text-accent"
            }
          >
            {event.state === "running" || event.state === "input-streaming" ? (
              <Loader2 size={10} className="animate-spin" />
            ) : event.state === "error" ? (
              <X size={10} />
            ) : (
              <Check size={10} />
            )}
          </Dot>
          <div className="rounded-lg border border-line bg-white">
            <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left">
              <Plug size={13} className="shrink-0 text-accent" />
              <span className="font-mono text-[13px] text-ink">{event.toolName}</span>
              {event.server && <span className="text-[12px] text-faint">· {event.server}</span>}
              <span className="ml-1 min-w-0 flex-1 truncate text-[12px] text-muted">{summarizeInput(event.input)}</span>
              {event.finishedAt && (
                <span className="shrink-0 text-[11px] tabular-nums text-faint">{duration(event.at, event.finishedAt)}</span>
              )}
              <ChevronRight size={14} className={cn("shrink-0 text-faint transition-transform", open && "rotate-90")} />
            </button>
            {open && (
              <div className="space-y-3 border-t border-line px-3.5 py-3">
                <div>
                  <p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-faint">Input</p>
                  <pre className="max-h-60 overflow-auto rounded-lg bg-subtle p-2.5 text-[12px] text-ink-soft">
                    {JSON.stringify(event.input, null, 2)}
                  </pre>
                </div>
                {event.output !== undefined && (
                  <div>
                    <p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-faint">{event.isError ? "Error" : "Output"}</p>
                    <pre
                      className={cn(
                        "max-h-96 overflow-auto whitespace-pre-wrap rounded-lg p-2.5 text-[12px]",
                        event.isError ? "bg-danger-soft text-danger" : "bg-subtle text-ink-soft",
                      )}
                    >
                      {typeof event.output === "string" ? event.output : JSON.stringify(event.output, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      );
  }
}

const formatBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`);

function FilesCard({ runId, files }: { runId: string; files: NonNullable<Run["files"]> }) {
  const images = files.filter((f) => f.mediaType.startsWith("image/"));
  const others = files.filter((f) => !f.mediaType.startsWith("image/"));
  return (
    <Card className="mt-4 px-5 py-4">
      <p className="mb-3 flex items-center gap-2 text-[13px] font-medium text-ink">
        <ImageIcon size={14} className="text-accent" /> Charts & files from the Python sandbox
      </p>
      {images.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {images.map((f) => (
            <a key={f.path} href={runFileUrl(runId, f.path)} target="_blank" rel="noreferrer" className="group block overflow-hidden rounded-lg border border-line">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={runFileUrl(runId, f.path)} alt={f.path} className="aspect-[16/10] w-full bg-white object-contain" />
              <span className="block border-t border-line px-3 py-1.5 font-mono text-[11px] text-muted group-hover:text-ink">{f.path}</span>
            </a>
          ))}
        </div>
      )}
      {others.length > 0 && (
        <div className={cn("flex flex-wrap gap-2", images.length > 0 && "mt-3")}>
          {others.map((f) => (
            <a
              key={f.path}
              href={runFileUrl(runId, f.path)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md border border-line px-3 py-1 text-[12px] text-ink-soft hover:bg-subtle"
            >
              <Download size={12} /> {f.path} <span className="text-faint">{formatBytes(f.size)}</span>
            </a>
          ))}
        </div>
      )}
    </Card>
  );
}

type ToolEvent = Extract<RunEvent, { type: "tool" }>;
interface PythonOutput {
  exitCode: number;
  timedOut?: boolean;
  stdout?: string;
  stderr?: string;
  error?: string;
  files?: { path: string; size: number; mediaType: string }[];
}

/** A notebook-style cell: the code (streams in while the model writes it), then output and produced images. */
function PythonCell({ event, runId }: { event: ToolEvent; runId: string }) {
  const [codeOpen, setCodeOpen] = useState(true);
  const input = (event.input ?? {}) as { code?: string; files?: { path: string }[] };
  const out = (typeof event.output === "object" ? event.output : undefined) as PythonOutput | undefined;
  const writing = event.state === "input-streaming";
  const executing = event.state === "running";
  const images = out?.files?.filter((f) => f.mediaType.startsWith("image/")) ?? [];
  const otherFiles = out?.files?.filter((f) => !f.mediaType.startsWith("image/")) ?? [];
  const codeRef = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (writing && codeRef.current) codeRef.current.scrollTop = codeRef.current.scrollHeight;
  }, [input.code, writing]);

  return (
    <>
      <Dot className={writing || executing ? "bg-accent text-white" : event.state === "error" ? "bg-danger-soft text-danger" : "bg-accent-soft text-accent"}>
        {writing || executing ? <Loader2 size={10} className="animate-spin" /> : event.state === "error" ? <X size={10} /> : <Code2 size={10} />}
      </Dot>
      <div className="overflow-hidden rounded-lg border border-line bg-white">
        <button onClick={() => setCodeOpen((o) => !o)} className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left">
          <Code2 size={14} className="shrink-0 text-accent" />
          <span className="text-[13px] font-medium text-ink">Python</span>
          <span className="text-[12px] text-faint">· isolated sandbox</span>
          <span className="ml-1 min-w-0 flex-1 truncate text-[12px] text-muted">
            {writing
              ? "Writing code…"
              : executing
                ? "Running…"
                : out
                  ? out.error
                    ? out.error
                    : `exit ${out.exitCode}${out.timedOut ? " (timed out)" : ""}${out.files?.length ? ` · ${out.files.length} file${out.files.length === 1 ? "" : "s"}` : ""}`
                  : ""}
          </span>
          {event.finishedAt && <span className="shrink-0 text-[11px] tabular-nums text-faint">{duration(event.at, event.finishedAt)}</span>}
          <ChevronRight size={14} className={cn("shrink-0 text-faint transition-transform", codeOpen && "rotate-90")} />
        </button>
        {codeOpen && (
          <div className="border-t border-line">
            {input.files && input.files.length > 0 && (
              <div className="flex flex-wrap gap-1.5 border-b border-line bg-subtle/60 px-3.5 py-2">
                <span className="text-[11px] text-faint">Input files:</span>
                {input.files.map((f, i) => (
                  <span key={i} className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 font-mono text-[11px] text-ink-soft">
                    <FileText size={10} /> {f.path}
                  </span>
                ))}
              </div>
            )}
            <pre
              ref={codeRef}
              className={cn("max-h-80 overflow-auto bg-subtle px-4 py-3 font-mono text-[12.5px] leading-relaxed text-ink", writing && "caret")}
            >
              {input.code ?? ""}
            </pre>
          </div>
        )}
        {out && (out.stdout || out.stderr || out.error) && (
          <div className="border-t border-line px-3.5 py-3">
            <p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-faint">Output</p>
            {out.stdout && <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-subtle p-2.5 font-mono text-[12px] text-ink-soft">{out.stdout}</pre>}
            {(out.stderr || out.error) && (
              <pre
                className={cn(
                  "mt-2 max-h-60 overflow-auto whitespace-pre-wrap rounded-lg p-2.5 font-mono text-[12px]",
                  out.exitCode !== 0 || out.error ? "bg-danger-soft text-danger" : "bg-subtle text-muted",
                )}
              >
                {out.error ?? out.stderr}
              </pre>
            )}
          </div>
        )}
        {images.length > 0 && (
          <div className="grid gap-3 border-t border-line p-3.5 sm:grid-cols-2">
            {images.map((f) => (
              <a key={f.path} href={runFileUrl(runId, f.path)} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-line">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={runFileUrl(runId, f.path)} alt={f.path} className="w-full bg-white" />
              </a>
            ))}
          </div>
        )}
        {otherFiles.length > 0 && (
          <div className="flex flex-wrap gap-2 border-t border-line px-3.5 py-2.5">
            {otherFiles.map((f) => (
              <a key={f.path} href={runFileUrl(runId, f.path)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-0.5 text-[12px] text-ink-soft hover:bg-subtle">
                <Download size={11} /> {f.path}
              </a>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

function summarizeInput(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  return Object.entries(input as Record<string, unknown>)
    .map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)
    .join(" · ")
    .slice(0, 160);
}
