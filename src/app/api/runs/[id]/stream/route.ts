import { investorRunView } from "@/lib/ai-runs";
import { getActiveRun, getRun } from "@/lib/runner";
import { currentSession, notFound, unauthorized } from "@/lib/session";
import type { Run } from "@/lib/types";

export const dynamic = "force-dynamic";

const TICK_MS = 80;
const KEEPALIVE_MS = 15_000;

/**
 * Server-sent events for one run:
 *   event: snapshot  data: Run                       (first message, and the final state)
 *   event: patch     data: { run fields…, events: [[index, event], …] }  (only what changed)
 *   event: end
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await currentSession();
  if (!session) return unauthorized();
  const { id } = await params;
  const initial = await getRun(id);
  // Investors may follow runs started for them (e.g. their onboarding prefill); admins see every run.
  if (!initial || (session.role === "investor" && (!session.investorId || initial.investorId !== session.investorId))) return notFound();

  // Area D: investors follow status and result only; the full log (tool calls, reasoning) stays admin-only.
  const view = <T extends Partial<Run>>(r: T): T => (session.role === "investor" ? investorRunView(r, session.user) : r);
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;
  let keepalive: ReturnType<typeof setInterval> | undefined;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (event: string, data: unknown) => {
        if (!closed) controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      const close = () => {
        if (closed) return;
        closed = true;
        clearInterval(timer);
        clearInterval(keepalive);
        try {
          controller.close();
        } catch {}
      };
      req.signal.addEventListener("abort", close);

      const entry = getActiveRun(id);
      send("snapshot", view(entry?.run ?? initial));
      if (!entry || entry.run.status !== "running") {
        send("end", {});
        return close();
      }

      let lastRev = entry.rev;
      let finishing = false;
      keepalive = setInterval(() => !closed && controller.enqueue(encoder.encode(": keepalive\n\n")), KEEPALIVE_MS);
      timer = setInterval(() => {
        if (closed || finishing) return;
        if (entry.rev !== lastRev) {
          const events: [number, Run["events"][number]][] = [];
          entry.eventRevs.forEach((rev, i) => {
            if (rev > lastRev) events.push([i, entry.run.events[i]]);
          });
          lastRev = entry.rev;
          const { events: _all, ...fields } = entry.run;
          send("patch", session.role === "investor" ? { ...view(fields), events: [] } : { ...fields, events });
        }
        if (entry.run.status !== "running") {
          // Wait for cleanup (sandbox files, final save), then send the complete final state.
          finishing = true;
          entry.done.then((run) => {
            send("snapshot", view(run));
            send("end", {});
            close();
          });
        }
      }, TICK_MS);
    },
    cancel() {
      clearInterval(timer);
      clearInterval(keepalive);
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
