"use client";

import { useEffect, useState } from "react";
import { BASE } from "@/lib/base";
import type { RunStatus } from "@/lib/types";

export interface RunStatusView {
  id: string;
  agentName?: string;
  status: RunStatus;
  steps?: number;
  result?: string;
  error?: string;
  startedAt?: string;
  finishedAt?: string;
}

/** Follow a run by polling /api/runs/<id> (investors get the result view only). Stops when the run is finished. */
export function useRunStatus(runId: string | null | undefined, intervalMs = 2000) {
  const [run, setRun] = useState<RunStatusView | null>(null);
  useEffect(() => {
    setRun(null);
    if (!runId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const r = await fetch(`${BASE}/api/runs/${runId}`, { cache: "no-store" });
        if (r.ok) {
          const j = (await r.json()) as RunStatusView & { events?: unknown };
          if (!cancelled) setRun({ id: j.id, agentName: j.agentName, status: j.status, steps: j.steps, result: j.result, error: j.error, startedAt: j.startedAt, finishedAt: j.finishedAt });
          if (j.status !== "running") return;
        }
      } catch {}
      if (!cancelled) timer = setTimeout(load, intervalMs);
    };
    load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [runId, intervalMs]);
  return run;
}
