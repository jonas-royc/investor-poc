"use client";

import { ExternalLink, Loader2, RefreshCw, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { usePortalContext } from "@/components/portal";
import { Button, Markdown, cn, relativeTime, useTool } from "@/components/ui";
import { BASE } from "@/lib/base";
import { useRunStatus } from "./useRunStatus";

export type AiSummaryKind = "investor" | "document" | "dashboard" | "portfolio";

interface CachedSummary {
  at: string;
  text: string;
  runId?: string;
  /** Who asked for it (document summaries); absent for automations. */
  byName?: string;
}

const TITLES: Record<AiSummaryKind, string> = {
  dashboard: "AI briefing",
  investor: "AI summary",
  document: "AI summary",
  portfolio: "AI insight",
};

const SUBTITLES: Record<AiSummaryKind, string> = {
  dashboard: "What needs attention across your book today",
  investor: "What changed and what needs attention",
  document: "Plain-language explanation of this document",
  portfolio: "What's happening in your portfolio",
};

const EMPTY: Record<AiSummaryKind, string> = {
  dashboard: "No briefing yet today. Generate one to see what needs attention across onboardings, capital calls, messages and approvals.",
  investor: "No AI summary yet for this investor. Generate one to see what changed and what needs attention.",
  document: "No AI summary yet. Generate a plain-language explanation of this document.",
  portfolio: "Get a short, plain-language overview of what's happening in your portfolio and anything that needs your attention.",
};

/**
 * A cached AI summary with "Regenerate" (SPEC §8.3). The summary is written by an agent run and cached on the record
 * (investor.aiSummary, document.aiSummary) or as the latest run result (dashboard briefing, investor home insight).
 * While the agent writes, the card shows live status; advisors get a link to the run.
 *
 *   <AiSummaryCard kind="dashboard" />                          // admin dashboard
 *   <AiSummaryCard kind="investor" id={investor.id} />          // admin investor page
 *   <AiSummaryCard kind="portfolio" id={investorId} />          // investor home (pass usePortalContext().investorId)
 *   <AiSummaryCard kind="document" id={doc.id} compact />       // document viewer
 *
 * `autoGenerate` writes the first summary automatically when none exists (off by default: each run costs a model call).
 */
export function AiSummaryCard({
  kind,
  id,
  title,
  subtitle,
  emptyText,
  compact,
  autoGenerate,
  className,
  staleAfterHours,
  readOnly,
}: {
  kind: AiSummaryKind;
  id?: string;
  title?: string;
  subtitle?: string;
  emptyText?: string;
  compact?: boolean;
  autoGenerate?: boolean;
  className?: string;
  /** Show a "may be out of date" hint after this many hours (default 24; documents never go stale). */
  staleAfterHours?: number;
  /** Hide Generate / Regenerate (e.g. a shared fund document seen by an investor: only advisors write its summary). */
  readOnly?: boolean;
}) {
  const { isAdmin, isImpersonating } = usePortalContext();
  const needsId = kind === "investor" || kind === "document";
  const { data, refresh, error } = useTool<CachedSummary | null>(needsId && !id ? null : "get_ai_summary", { kind, id }, { interval: 0 });
  const [runId, setRunId] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const run = useRunStatus(runId);
  const running = Boolean(runId) && (!run || run.status === "running");
  const auto = useRef(false);

  const generate = async () => {
    setStartError(null);
    const r = await fetch(`${BASE}/api/ai/summary`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, id }) });
    const j = (await r.json().catch(() => ({}))) as { runId?: string; error?: string };
    if (!r.ok || !j.runId) setStartError(j.error ?? "Could not start the AI");
    else setRunId(j.runId);
  };

  useEffect(() => {
    if (run && run.status !== "running") {
      refresh();
      if (run.status !== "completed") setStartError(run.error ?? `The AI run ${run.status}`);
      const t = setTimeout(() => setRunId(null), 400);
      return () => clearTimeout(t);
    }
  }, [run?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (autoGenerate && data === null && !auto.current && !runId) {
      auto.current = true;
      void generate();
    }
  }, [autoGenerate, data]); // eslint-disable-line react-hooks/exhaustive-deps

  const stale = data && kind !== "document" && Date.now() - new Date(data.at).getTime() > (staleAfterHours ?? 24) * 3600_000;
  const showRunLink = isAdmin && !isImpersonating;
  const loading = data === undefined && !error;

  return (
    <div className={cn("relative overflow-hidden rounded-lg border border-primary-200 bg-gradient-to-br from-primary-100/60 to-white", className)}>
      <div className={cn("flex items-start gap-3", compact ? "px-4 pt-3" : "px-5 pt-4")}>
        <span className={cn("inline-flex shrink-0 items-center justify-center rounded-md bg-accent text-white", compact ? "h-6 w-6" : "h-7 w-7")}>
          <Sparkles size={compact ? 12 : 14} />
        </span>
        <div className="min-w-0 flex-1">
          <p className={cn("font-semibold text-gray-800", compact ? "text-[13px]" : "text-sm")}>{title ?? TITLES[kind]}</p>
          {!compact && <p className="text-[12px] text-gray-600">{subtitle ?? SUBTITLES[kind]}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {data?.runId && showRunLink && !running && (
            <Link href={`/admin/runs/${data.runId}`} className="inline-flex items-center gap-1 text-[11px] text-muted hover:text-ink" title="Open the agent run">
              <ExternalLink size={11} /> run
            </Link>
          )}
          {(data || running) && !readOnly && (
            <Button size="xs" variant="ghost" onClick={generate} busy={running} title="Regenerate with AI">
              {!running && <RefreshCw size={12} />} {running ? "Writing…" : "Regenerate"}
            </Button>
          )}
        </div>
      </div>
      <div className={cn(compact ? "px-4 pb-3 pt-2" : "px-5 pb-4 pt-3")}>
        {loading ? (
          <div className="space-y-2">
            <div className="h-3 w-3/4 animate-pulse rounded bg-primary-200/60" />
            <div className="h-3 w-2/3 animate-pulse rounded bg-primary-200/60" />
          </div>
        ) : running && !data ? (
          <p className="inline-flex items-center gap-2 text-[13px] text-muted">
            <Loader2 size={13} className="animate-spin text-accent" /> {run?.agentName ?? "The AI"} is reading the data{run?.steps ? ` · step ${run.steps}` : ""}…
            {showRunLink && runId && (
              <Link href={`/admin/runs/${runId}`} className="text-accent hover:underline">
                follow live
              </Link>
            )}
          </p>
        ) : data ? (
          <>
            <Markdown className={cn("prose-sm text-[13.5px] prose-p:my-1 prose-ul:my-1 prose-li:my-0.5", running && "opacity-60")}>{data.text}</Markdown>
            <p className="mt-2 text-[11px] text-faint">
              Generated {relativeTime(data.at)} by AI from portal data{data.byName ? ` · requested by ${data.byName}` : ""}{stale ? " · may be out of date" : ""} · can contain mistakes{kind === "portfolio" || kind === "document" ? " · not investment advice" : ""}
            </p>
          </>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-xl text-[13px] text-gray-600">{readOnly ? "No summary yet. Your advisor publishes plain-language summaries of fund documents; you can ask the assistant about this document meanwhile." : (emptyText ?? EMPTY[kind])}</p>
            {!readOnly && (
              <Button size="sm" variant="primary" onClick={generate} busy={running}>
                <Sparkles size={13} /> Generate
              </Button>
            )}
          </div>
        )}
        {(startError || error) && <p className="mt-2 text-[12px] text-danger">{startError ?? error}</p>}
      </div>
    </div>
  );
}
