"use client";

import { Activity, CheckCheck, ChevronRight, Wrench, Zap } from "lucide-react";
import Link from "next/link";
import type { AgentDefinition, RunSummary } from "@/lib/types";
import { useInvestors } from "./ops";
import { AgentAvatar, EmptyState, LiveDot, StatusBadge, cn, duration, relativeTime, usePolling, useTicker } from "./ui";
import { BASE } from "@/lib/base";

const SOURCE_LABEL: Record<RunSummary["source"], string | null> = { user: null, automation: "automation", copilot: "copilot", agent: "delegated by copilot/agent", api: "API" };

export function RunList({ runs, showAgent = true, emptyText = "No runs yet. Give an agent a task to see it here." }: { runs: RunSummary[] | undefined; showAgent?: boolean; emptyText?: string }) {
  const { data: agents } = usePolling<AgentDefinition[]>(`${BASE}/api/agents`, { interval: 0 });
  const investors = useInvestors();
  useTicker(runs?.some((r) => r.status === "running") ?? false);
  if (!runs) {
    return (
      <div className="space-y-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-[64px] animate-pulse rounded-lg bg-subtle" />
        ))}
      </div>
    );
  }
  if (runs.length === 0) return <EmptyState icon={Activity} title="No runs">{emptyText}</EmptyState>;
  const iconFor = (id: string) => agents?.find((a) => a.id === id)?.icon;
  return (
    <div className="overflow-hidden rounded-lg border border-line bg-white">
      {runs.map((run, i) => (
        <Link
          key={run.id}
          href={`/admin/runs/${run.id}`}
          className={cn("group flex items-center gap-4 px-4 py-3 transition-colors hover:bg-subtle", i > 0 && "border-t border-line", run.status === "running" && "bg-accent-soft/30")}
        >
          {showAgent && <AgentAvatar icon={iconFor(run.agentId)} />}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
              {showAgent && <span className="font-medium text-ink">{run.agentName}</span>}
              {showAgent && <span className="text-faint">·</span>}
              <span>{relativeTime(run.startedAt)}</span>
              <span className="text-faint">by {run.owner}</span>
              {run.investorId && (
                <span className="inline-flex items-center rounded-full bg-accent-soft px-1.5 py-px text-[11px] text-accent">{investors?.find((x) => x.id === run.investorId)?.name ?? run.investorId}</span>
              )}
              {SOURCE_LABEL[run.source] && (
                <span className="inline-flex items-center gap-1 rounded-full bg-subtle px-1.5 py-px text-[11px]">
                  <Zap size={10} /> {SOURCE_LABEL[run.source]}
                </span>
              )}
              {(run.approvalsRequested ?? 0) > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-warn-soft px-1.5 py-px text-[11px] text-warn">
                  <CheckCheck size={10} /> {run.approvalsRequested} approval{run.approvalsRequested === 1 ? "" : "s"}
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-sm text-ink-soft">{run.trigger?.label ? `${run.trigger.label} — ` : ""}{run.task}</p>
          </div>
          <div className="hidden shrink-0 items-center gap-4 text-xs text-muted sm:flex">
            <span className="inline-flex items-center gap-1" title="Tool calls">
              <Wrench size={12} /> {run.toolCalls}
            </span>
            <span className="w-14 text-right tabular-nums">{duration(run.startedAt, run.finishedAt)}</span>
          </div>
          <div className="flex w-[118px] shrink-0 justify-end">
            {run.status === "running" ? (
              <span className="inline-flex items-center gap-2 rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-medium text-accent">
                <LiveDot className="h-1.5 w-1.5" /> Running · {run.steps}
              </span>
            ) : (
              <StatusBadge status={run.status} />
            )}
          </div>
          <ChevronRight size={16} className="shrink-0 text-faint group-hover:text-muted" />
        </Link>
      ))}
    </div>
  );
}
