"use client";

import { Code2, History, Play, Plug, Settings2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, use, useEffect, useState } from "react";
import { Composer } from "@/components/Composer";
import { RunList } from "@/components/RunList";
import { Alert, Field, Input, Pill, Select, Tabs, Textarea, useTab } from "@/components/ops";
import { AgentAvatar, Button, Card, LiveDot, Page, SectionTitle, Spinner, cn, relativeTime, startAgent, usePolling } from "@/components/ui";
import type { AgentDefinition, RunSummary } from "@/lib/types";
import { BASE } from "@/lib/base";

interface ToolInfo {
  name: string;
  title: string;
  category: string;
  description: string;
  effect: "read" | "draft" | "commit";
  audience: string;
  policy: string;
}

function AgentPage({ id }: { id: string }) {
  const [tab, setTab] = useTab<"run" | "config" | "history">("run");
  const { data: agent, refresh, error } = usePolling<AgentDefinition>(`${BASE}/api/agents/${id}`, { interval: 8000 });
  const { data: runs } = usePolling<RunSummary[]>(`${BASE}/api/runs?agentId=${id}&limit=50`, { interval: 2500 });
  if (error && !agent) return <Page><Alert>{error}</Alert></Page>;
  if (!agent) return <Spinner />;
  const running = runs?.filter((r) => r.status === "running") ?? [];
  return (
    <Page>
      <Link href="/admin/agents" className="text-[13px] text-muted hover:text-ink">← Agents</Link>
      <div className="mt-3 flex items-start gap-4">
        <AgentAvatar icon={agent.icon} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="leading-tight tracking-tight text-ink">{agent.name}</h1>
            <span className="rounded-full bg-subtle px-2 py-0.5 text-[12px] text-muted">v{agent.version}</span>
            {running.length > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-2.5 py-0.5 text-[12px] font-medium text-accent">
                <LiveDot className="h-1.5 w-1.5" /> {running.length} running
              </span>
            )}
            {!agent.enabled && <Pill tone="red">disabled</Pill>}
          </div>
          <p className="mt-1 max-w-2xl text-sm text-muted">{agent.description}</p>
        </div>
      </div>
      <Tabs
        className="mt-6"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "run", label: <><Play size={14} /> Run</> },
          { key: "config", label: <><Settings2 size={14} /> Configuration</> },
          { key: "history", label: <><History size={14} /> History</> },
        ]}
      />
      <div className="mt-6">
        {tab === "run" && <RunTab agent={agent} runs={runs} />}
        {tab === "config" && <ConfigTab agent={agent} onSaved={refresh} />}
        {tab === "history" && <HistoryTab agent={agent} />}
      </div>
    </Page>
  );
}

function RunTab({ agent, runs }: { agent: AgentDefinition; runs?: RunSummary[] }) {
  const router = useRouter();
  const [task, setTask] = useState("");
  const [starting, setStarting] = useState(false);
  const [err, setErr] = useState<string>();
  const start = async (text: string) => {
    if (!text.trim()) return;
    setStarting(true);
    setErr(undefined);
    const r = await startAgent(agent.id, text);
    setStarting(false);
    if (r.runId) router.push(`/admin/runs/${r.runId}`);
    else setErr(r.error ?? "Could not start run");
  };
  return (
    <>
      <div className="max-w-3xl">
        <Composer size="lg" value={task} onChange={setTask} onSubmit={() => start(task)} busy={starting} disabled={!agent.enabled} placeholder={`Give ${agent.name} a task…`} footer="Runs in the background — follow it live." />
        {err && <p className="mt-2 text-sm text-danger">{err}</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          {agent.starterTasks.map((t) => (
            <button key={t} onClick={() => start(t)} disabled={starting || !agent.enabled} className="inline-flex items-center gap-1.5 rounded-md border border-line bg-white px-3.5 py-1.5 text-left text-[13px] text-ink-soft transition-colors hover:border-line-strong hover:bg-subtle">
              <Play size={11} className="shrink-0 text-accent" /> {t}
            </button>
          ))}
        </div>
      </div>
      <SectionTitle className="mt-10">Runs</SectionTitle>
      <RunList runs={runs} showAgent={false} emptyText="This agent hasn't run yet." />
    </>
  );
}

function ConfigTab({ agent, onSaved }: { agent: AgentDefinition; onSaved: () => void }) {
  const { data: tools } = usePolling<ToolInfo[]>(`${BASE}/api/tools`, { interval: 0 });
  const { data: sandbox } = usePolling<{ dockerAvailable: boolean; imageReady: boolean; error?: string; image: string }>(`${BASE}/api/sandbox`, { interval: 0 });
  const [draft, setDraft] = useState(agent);
  const [summary, setSummary] = useState("");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => setDraft(agent), [agent]);
  const toggleTool = (name: string) => setDraft({ ...draft, tools: draft.tools.includes(name) ? draft.tools.filter((t) => t !== name) : [...draft.tools, name] });
  const save = async () => {
    setSaving(true);
    setMsg(null);
    const res = await fetch(`${BASE}/api/agents/${agent.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ description: draft.description, instructions: draft.instructions, tools: draft.tools, codeExecution: Boolean(draft.codeExecution), effort: draft.effort, maxSteps: draft.maxSteps, enabled: draft.enabled, summary }),
    });
    const json = await res.json();
    setSaving(false);
    setMsg(res.ok ? { ok: true, text: `Saved as v${json.agent.version}` } : { ok: false, text: json.error });
    if (res.ok) {
      setSummary("");
      onSaved();
    }
  };
  const categories = [...new Set((tools ?? []).filter((t) => t.audience !== "user").map((t) => t.category))];
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Effort">
          <Select value={draft.effort} onChange={(e) => setDraft({ ...draft, effort: e.target.value as AgentDefinition["effort"] })}>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </Select>
        </Field>
        <Field label="Max steps">
          <Input type="number" min={1} max={100} value={draft.maxSteps} onChange={(e) => setDraft({ ...draft, maxSteps: Number(e.target.value) })} />
        </Field>
        <Field label="Status">
          <Select value={draft.enabled ? "1" : "0"} onChange={(e) => setDraft({ ...draft, enabled: e.target.value === "1" })}>
            <option value="1">Enabled</option>
            <option value="0">Disabled</option>
          </Select>
        </Field>
      </div>
      <Field label="Description">
        <Input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
      </Field>
      <Card className="flex items-start gap-4 px-4 py-3">
        <Code2 size={18} className="mt-0.5 shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-ink">Code execution (Python sandbox)</p>
          <p className="mt-0.5 text-[12px] leading-relaxed text-muted">
            Adds a run_python tool: Python 3.12 with pandas, numpy, scipy, matplotlib and openpyxl in an isolated Docker container (no network, read-only, resource limits). The agent can load operations datasets
            (investors, accounts, holdings, transactions, subscriptions, opportunity NAVs) as CSV, gated by the tools checked below, and produce charts and Excel files.
          </p>
          {sandbox && (
            <p className={cn("mt-1 text-[12px]", sandbox.dockerAvailable ? "text-accent" : "text-warn")}>
              {sandbox.dockerAvailable ? (sandbox.imageReady ? "Docker available · sandbox image ready" : "Docker available · image builds on first use (a few minutes)") : sandbox.error}
            </p>
          )}
        </div>
        <button
          onClick={() => setDraft({ ...draft, codeExecution: !draft.codeExecution })}
          className={cn("relative mt-1 h-6 w-11 shrink-0 rounded-full transition-colors", draft.codeExecution ? "bg-accent" : "bg-line-strong")}
          aria-label="Toggle code execution"
        >
          <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all", draft.codeExecution ? "left-[22px]" : "left-0.5")} />
        </button>
      </Card>
      <Field label="Instructions (system prompt)">
        <Textarea rows={18} value={draft.instructions} onChange={(e) => setDraft({ ...draft, instructions: e.target.value })} className="font-mono text-[12px]" />
      </Field>
      <div>
        <p className="mb-2 text-[12px] font-medium text-ink-soft">MCP tools this agent may use ({draft.tools.length})</p>
        <div className="grid gap-3 md:grid-cols-2">
          {categories.map((cat) => (
            <Card key={cat} className="p-3">
              <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-faint">{cat}</p>
              {(tools ?? [])
                .filter((t) => t.category === cat && t.audience !== "user")
                .map((t) => (
                  <label key={t.name} className="flex cursor-pointer items-start gap-2 rounded-lg px-1.5 py-1 hover:bg-subtle" title={t.description}>
                    <input type="checkbox" checked={draft.tools.includes(t.name)} onChange={() => toggleTool(t.name)} className="mt-0.5" />
                    <span className="min-w-0 flex-1 text-[12px]">
                      <span className="font-mono text-ink">{t.name}</span>{" "}
                      <span className={cn("text-[10px]", t.effect === "commit" ? "text-warn" : t.effect === "draft" ? "text-info" : "text-faint")}>
                        {t.effect}
                        {t.effect === "commit" && t.policy === "approval" && " · approval"}
                      </span>
                    </span>
                  </label>
                ))}
            </Card>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <Input placeholder="What changed and why (version history)" value={summary} onChange={(e) => setSummary(e.target.value)} className="max-w-md" />
        <Button variant="primary" onClick={save} busy={saving}>
          Save new version
        </Button>
        {msg && <span className={cn("text-[13px]", msg.ok ? "text-accent" : "text-danger")}>{msg.text}</span>}
      </div>
      <p className="flex items-center gap-1.5 text-[12px] text-muted">
        <Plug size={12} /> Runs get a short-lived token for the Investor Portal MCP server that only exposes the tools checked above.
      </p>
    </div>
  );
}

function HistoryTab({ agent }: { agent: AgentDefinition }) {
  if (!agent.history.length) return <p className="text-sm text-muted">No changes yet — this is the original version.</p>;
  return (
    <div className="space-y-2">
      {[...agent.history].reverse().map((h) => (
        <Card key={h.version} className="px-5 py-3">
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-subtle px-2 py-0.5 text-[12px] text-muted">v{h.version}</span>
            <p className="text-sm text-ink">{h.summary}</p>
          </div>
          <p className="mt-0.5 text-[12px] text-muted">
            {h.by} · {relativeTime(h.at)}
          </p>
        </Card>
      ))}
    </div>
  );
}

export default function Page_({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense fallback={<Spinner />}>
      <AgentPage id={id} />
    </Suspense>
  );
}
