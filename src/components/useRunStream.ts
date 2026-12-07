"use client";

import { useEffect, useState } from "react";
import type { Run } from "@/lib/types";
import { BASE } from "@/lib/base";

type Patch = Omit<Run, "events"> & { events: [number, Run["events"][number]][] };

/**
 * Live run state over server-sent events (/api/runs/[id]/stream): a snapshot first, then small patches
 * with only the events that changed. Falls back to a plain fetch and reconnects if the stream drops.
 */
export function useRunStream(id: string) {
  const [run, setRun] = useState<Run>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let es: EventSource | null = null;
    let finished = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    setRun(undefined);
    setError(undefined);

    const connect = () => {
      es = new EventSource(`${BASE}/api/runs/${id}/stream`);
      es.addEventListener("snapshot", (e) => setRun(JSON.parse((e as MessageEvent).data)));
      es.addEventListener("patch", (e) => {
        const patch = JSON.parse((e as MessageEvent).data) as Patch;
        setRun((prev) => {
          if (!prev) return prev;
          const events = prev.events.slice();
          for (const [i, ev] of patch.events) events[i] = ev;
          const { events: _changed, ...fields } = patch;
          return { ...prev, ...fields, events };
        });
      });
      es.addEventListener("end", () => {
        finished = true;
        es?.close();
      });
      es.onerror = () => {
        es?.close();
        if (finished) return;
        fetch(`${BASE}/api/runs/${id}`, { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : Promise.reject(new Error("Run not found"))))
          .then((r: Run) => {
            setRun(r);
            if (r.status === "running") retry = setTimeout(connect, 1500);
          })
          .catch((err) => setError(String(err.message ?? err)));
      };
    };
    connect();
    return () => {
      finished = true;
      es?.close();
      clearTimeout(retry);
    };
  }, [id]);

  return { run, error };
}
