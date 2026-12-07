import "server-only";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { ToolLoopAgent, isStepCount, parsePartialJson } from "ai";
import { CODE_EXECUTION_INSTRUCTIONS, PYTHON_TOOL_NAME, createPythonTool } from "./code-tool";
import { clearAiLog } from "./ai-log";
import { scopeFor } from "./portal/access";
import { db, ready } from "./portal/db";
import { today } from "./portal/util";
import { anthropicOptions, getModel } from "./model";
import { errorMessage, loadMcpTools, type McpServerRef, type McpToolsetResult } from "./mcp";
import { mintRunToken, revokeRunToken } from "./mcp-auth";
import { BASE } from "./base";
import { appOrigin } from "./origin";
import { SandboxSession, clearSandboxes, listSessionFiles, sandboxStatus } from "./sandbox";
import type { AgentDefinition, Run, RunEvent, RunSummary } from "./types";
import { DATA_DIR } from "./users";

export interface ActiveRun {
  run: Run;
  abort: AbortController;
  done: Promise<Run>;
  dirty: boolean;
  /** Increases on every change; eventRevs[i] is the revision at which event i last changed. Used for SSE patches. */
  rev: number;
  eventRevs: number[];
}

const RUNS_DIR = path.join(DATA_DIR, "runs");
const SAFE_ID = /^[a-zA-Z0-9_-]{1,100}$/;

async function saveRun(run: Run) {
  if (!SAFE_ID.test(run.id)) throw new Error(`Invalid run id ${run.id}`);
  await fs.mkdir(RUNS_DIR, { recursive: true });
  const file = path.join(RUNS_DIR, `${run.id}.json`);
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(run, null, 1), "utf8");
  await fs.rename(tmp, file);
}

async function readRun(id: string): Promise<Run | null> {
  if (!SAFE_ID.test(id)) return null;
  try {
    return JSON.parse(await fs.readFile(path.join(RUNS_DIR, `${id}.json`), "utf8")) as Run;
  } catch {
    return null;
  }
}

async function listRunsFromDisk(): Promise<Run[]> {
  let files: string[] = [];
  try {
    files = await fs.readdir(RUNS_DIR);
  } catch {
    return [];
  }
  const runs = await Promise.all(files.filter((f) => f.endsWith(".json")).map((f) => readRun(f.slice(0, -5))));
  return runs.filter((r): r is Run => r !== null);
}

export function summarizeRun(run: Run): RunSummary {
  const { events, ...rest } = run;
  return { ...rest, toolCalls: events.filter((e) => e.type === "tool").length };
}

// Survive Next.js hot reloads in dev by keeping the registry on globalThis.
const g = globalThis as unknown as { __agentRuns?: Map<string, ActiveRun>; __agentRunFlusher?: NodeJS.Timeout };
const active: Map<string, ActiveRun> = (g.__agentRuns ??= new Map());

g.__agentRunFlusher ??= setInterval(() => {
  for (const entry of active.values()) {
    if (entry.dirty) {
      entry.dirty = false;
      saveRun(entry.run).catch(() => {});
    }
  }
}, 750);

const now = () => new Date().toISOString();
const MAX_OUTPUT_CHARS = 12_000;

function truncateOutput(value: unknown): unknown {
  const v = value as { content?: { type: string; text?: string }[]; isError?: boolean } | undefined;
  if (v && Array.isArray(v.content)) {
    const text = v.content.map((c) => (c.type === "text" ? (c.text ?? "") : `[${c.type}]`)).join("\n");
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {}
    const s = typeof parsed === "string" ? parsed : JSON.stringify(parsed, null, 2);
    return s.length > MAX_OUTPUT_CHARS ? `${s.slice(0, MAX_OUTPUT_CHARS)}\n… (truncated)` : parsed;
  }
  const json = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return json && json.length > MAX_OUTPUT_CHARS ? `${json.slice(0, MAX_OUTPUT_CHARS)}\n… (truncated)` : value;
}

export const AUTONOMY_PREAMBLE = (date: string) => `

---
Operating context:
- You are an AI agent inside the Nordhavn Investor Portal: the investor and advisor portal of Nordhavn Private Bank, a distribution partner of the GP ROYC (private markets funds). You act through the portal's MCP tools only, and every action you take is audit-logged under your name.
- Today's date is ${date}. The latest completed quarter is the one before today's quarter.
- Maker-checker: commit tools (signing or submitting subscriptions, submitting onboarding, sending invites, proposals, messages and communications) may return \`pendingApproval\` with an approvalId. That means your request is queued for a human (an advisor, or the investor's confirmation) — it is a successful outcome. Do not retry it and do not try to work around it. List what awaits approval in your final message.
- Access scope: you see exactly what the person you work for may see. If a tool says an investor or account is "not found", it may be outside your scope: do not try to guess ids.
- Never invent numbers. Read them with the tools. If data is missing or ambiguous, say so rather than guessing. Nothing you write is investment advice: state facts and suitability considerations, not recommendations to buy or sell.
- Links: write portal links as Markdown with a readable label — [Astrid Lund](/admin/accounts/acc_s0041), [Northwind II call](/admin/capital-activity) — never a bare path as the visible text.
- There is no human available during the run. Make reasonable, conservative assumptions, state them, and finish the task.
- Your final message is the deliverable shown to the user: a concise Markdown summary of what you did, what is pending approval, and any exceptions needing attention. Use tables for lists of items.`;

export function buildRunInstructions(agent: AgentDefinition, mcp: McpToolsetResult, codeExecution = false): string {
  const parts = [agent.instructions.trim()];
  if (codeExecution) parts.push(`\n\n${CODE_EXECUTION_INSTRUCTIONS().trim()}`);
  parts.push(AUTONOMY_PREAMBLE(today()));
  if (mcp.failed.length) parts.push(`\nNote: these tool servers are unavailable right now: ${mcp.failed.map((f) => f.server.name).join(", ")}. Report that you could not complete the task.`);
  if (mcp.serverInstructions.length) {
    parts.push(`\n\n<tool_server_notes>\n${mcp.serverInstructions.map((s) => `## ${s.server}\n${s.instructions}`).join("\n\n")}\n</tool_server_notes>`);
  }
  return parts.join("");
}

export function portalMcpServer(token: string): McpServerRef {
  return { id: "investor-portal", name: "Investor Portal MCP", url: `${appOrigin()}${BASE}/api/mcp`, headers: { Authorization: `Bearer ${token}` } };
}

/**
 * Start an agent run in the background. `owner` is the username the run acts for: it decides the access scope
 * (admin or investor). `opts.investorId` links the run to the investor it is about.
 */
export function startAgentRun(agent: AgentDefinition, task: string, source: Run["source"], owner: string, trigger?: Run["trigger"], opts: { investorId?: string } = {}): ActiveRun {
  const run: Run = {
    id: `run_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`,
    agentId: agent.id,
    agentName: agent.name,
    agentVersion: agent.version,
    task,
    status: "running",
    source,
    owner,
    investorId: opts.investorId,
    trigger,
    startedAt: now(),
    events: [],
    steps: 0,
  };
  const abort = new AbortController();
  const entry: ActiveRun = { run, abort, dirty: true, done: Promise.resolve(run), rev: 0, eventRevs: [] };
  active.set(run.id, entry);
  entry.done = execute(entry, agent).finally(async () => {
    await saveRun(entry.run).catch(() => {});
    setTimeout(() => active.delete(run.id), 30_000);
  });
  return entry;
}

async function execute(entry: ActiveRun, agent: AgentDefinition): Promise<Run> {
  const { run, abort } = entry;
  const bump = () => {
    entry.rev += 1;
    entry.dirty = true;
  };
  const touch = (index: number) => {
    bump();
    entry.eventRevs[index] = entry.rev;
  };
  const push = (event: RunEvent) => touch(run.events.push(event) - 1);
  const appendText = (type: "text" | "reasoning", text: string) => {
    const i = run.events.length - 1;
    const last = run.events[i];
    if (last && last.type === type) {
      last.text += text;
      touch(i);
    } else push({ type, at: now(), text });
  };
  type ToolEvent = Extract<RunEvent, { type: "tool" }>;
  const findTool = (id: string) => run.events.findIndex((e) => e.type === "tool" && e.toolCallId === id);
  const toolInputText = new Map<string, string>();

  const token = mintRunToken({
    actor: { type: "agent", id: agent.id, name: agent.name, onBehalfOf: run.owner, runId: run.id },
    allow: agent.tools.length ? agent.tools : null,
  });
  let mcp: McpToolsetResult | undefined;
  let sandbox: SandboxSession | undefined;
  try {
    const scope = scopeFor({ type: "agent", id: agent.id, name: agent.name, onBehalfOf: run.owner });
    push({ type: "log", at: now(), level: "info", message: `Connecting to the Investor Portal MCP server (${agent.tools.length || "all"} tools allowed, ${scope.kind === "admin" ? "advisor scope" : `investor scope ${scope.investorId ?? "(none)"}`})…` });
    const [loaded, sandboxReady] = await Promise.all([loadMcpTools([portalMcpServer(token)]), agent.codeExecution ? sandboxStatus() : Promise.resolve(null)]);
    mcp = loaded;
    if (sandboxReady) {
      if (sandboxReady.dockerAvailable) {
        sandbox = new SandboxSession(run.id);
        push({ type: "log", at: now(), level: "info", message: "Python sandbox available (isolated Docker container, no network)" });
      } else {
        push({ type: "log", at: now(), level: "warn", message: `Python sandbox unavailable: ${sandboxReady.error}` });
      }
    }
    for (const c of mcp.connected) push({ type: "log", at: now(), level: "info", message: `Connected to ${c.server.name} · ${c.toolCount} tools` });
    for (const f of mcp.failed) push({ type: "log", at: now(), level: "error", message: `Could not connect to ${f.server.name}: ${f.error}` });
    if (!mcp.connected.length) throw new Error("No MCP tools available — cannot run");
    if (abort.signal.aborted) throw new Error("Cancelled");

    const taskAgent = new ToolLoopAgent({
      id: agent.id,
      model: getModel({ kind: "run", id: run.id, label: `${agent.name}: ${run.task.replace(/\s+/g, " ").slice(0, 100)}`, owner: run.owner }),
      instructions: buildRunInstructions(agent, mcp, Boolean(sandbox)),
      tools: sandbox ? { ...mcp.tools, [PYTHON_TOOL_NAME]: createPythonTool(sandbox, agent.tools.length ? agent.tools : null, scope) } : mcp.tools,
      stopWhen: isStepCount(agent.maxSteps),
      maxOutputTokens: 32_000,
      providerOptions: anthropicOptions(agent.effort),
    });

    const result = await taskAgent.stream({ prompt: run.task, abortSignal: abort.signal });
    let lastStepText = "";
    const toolServers = mcp.toolServers;

    for await (const part of result.fullStream) {
      switch (part.type) {
        case "start-step":
          run.steps += 1;
          lastStepText = "";
          push({ type: "step", at: now(), step: run.steps });
          break;
        case "text-delta":
          lastStepText += part.text;
          appendText("text", part.text);
          break;
        case "reasoning-delta":
          if (part.text) appendText("reasoning", part.text);
          break;
        case "tool-input-start":
          toolInputText.set(part.id, "");
          push({ type: "tool", at: now(), toolCallId: part.id, toolName: part.toolName, server: part.toolName === PYTHON_TOOL_NAME ? "Python sandbox" : toolServers[part.toolName], input: {}, state: "input-streaming" });
          break;
        case "tool-input-delta": {
          const text = (toolInputText.get(part.id) ?? "") + part.delta;
          toolInputText.set(part.id, text);
          const i = findTool(part.id);
          if (i >= 0) {
            const { value } = await parsePartialJson(text);
            if (value && typeof value === "object") {
              (run.events[i] as ToolEvent).input = value;
              touch(i);
            }
          }
          break;
        }
        case "tool-call": {
          toolInputText.delete(part.toolCallId);
          const i = findTool(part.toolCallId);
          if (i >= 0) {
            const ev = run.events[i] as ToolEvent;
            ev.input = part.input;
            ev.state = "running";
            ev.at = now();
            touch(i);
          } else {
            push({ type: "tool", at: now(), toolCallId: part.toolCallId, toolName: part.toolName, server: part.toolName === PYTHON_TOOL_NAME ? "Python sandbox" : toolServers[part.toolName], input: part.input, state: "running" });
          }
          break;
        }
        case "tool-result":
        case "tool-error": {
          const idx = findTool(part.toolCallId);
          const ev = idx >= 0 ? (run.events[idx] as ToolEvent) : undefined;
          if (ev) {
            const out = (part as { output?: { isError?: boolean; exitCode?: number; error?: string } }).output;
            const isError =
              part.type === "tool-error" ||
              Boolean(out?.isError) ||
              (part.toolName === PYTHON_TOOL_NAME && (out?.exitCode !== 0 || Boolean(out?.error)));
            ev.output = part.type === "tool-error" ? errorMessage(part.error) : truncateOutput(part.output);
            ev.isError = isError;
            ev.state = isError ? "error" : "done";
            ev.finishedAt = now();
            touch(idx);
          }
          break;
        }
        case "finish-step":
          run.usage = {
            inputTokens: (run.usage?.inputTokens ?? 0) + (part.usage.inputTokens ?? 0),
            outputTokens: (run.usage?.outputTokens ?? 0) + (part.usage.outputTokens ?? 0),
          };
          bump();
          break;
        case "error":
          throw part.error;
        case "abort":
          throw new Error("Cancelled");
      }
    }

    run.result = lastStepText.trim() || (await result.text).trim() || "(The agent finished without a final message.)";
    run.status = "completed";
    bump();
  } catch (err) {
    if (abort.signal.aborted) {
      run.status = "cancelled";
      push({ type: "log", at: now(), level: "warn", message: "Run cancelled" });
    } else {
      run.status = "failed";
      run.error = errorMessage(err);
      push({ type: "log", at: now(), level: "error", message: run.error });
    }
  } finally {
    run.finishedAt = now();
    run.events.forEach((e, i) => {
      if (e.type === "tool" && (e.state === "running" || e.state === "input-streaming")) {
        e.state = "error";
        touch(i);
      }
    });
    revokeRunToken(token);
    await mcp?.close();
    if (sandbox) {
      await sandbox.stop();
      run.files = await listSessionFiles(run.id).catch(() => []);
      if (!run.files.length) delete run.files;
    }
    try {
      await ready();
      run.approvalsRequested = db().approvals.filter((a) => a.requestedBy.runId === run.id).length;
    } catch {}
    bump();
  }
  return run;
}

/** Delete finished runs from disk, with their AI logs and those of document reads (used by the demo reset). Refuses while runs are active. */
export async function clearRuns(): Promise<number> {
  if ([...active.values()].some((e) => e.run.status === "running")) throw new Error("Agents are still running — wait for them to finish or stop them first");
  active.clear();
  await clearAiLog(["run", "document"]);
  let files: string[] = [];
  try {
    files = await fs.readdir(RUNS_DIR);
  } catch {
    return 0;
  }
  await Promise.all(files.filter((f) => f.endsWith(".json")).map((f) => fs.rm(path.join(RUNS_DIR, f), { force: true })));
  await clearSandboxes();
  return files.length;
}

export function hasActiveRuns() {
  return [...active.values()].some((e) => e.run.status === "running");
}

export function getActiveRun(id: string): ActiveRun | undefined {
  return active.get(id);
}

export function cancelRun(id: string): boolean {
  const entry = active.get(id);
  if (!entry || entry.run.status !== "running") return false;
  entry.abort.abort();
  return true;
}

export async function getRun(id: string): Promise<Run | null> {
  const entry = active.get(id);
  if (entry) return entry.run;
  const run = await readRun(id);
  if (run && run.status === "running") {
    run.status = "interrupted";
    run.finishedAt ??= run.startedAt;
    await saveRun(run);
  }
  return run;
}

export async function listRuns(filter: { agentId?: string; status?: string; limit?: number; investorId?: string } = {}): Promise<RunSummary[]> {
  const disk = await listRunsFromDisk();
  const byId = new Map<string, Run>(disk.map((r) => [r.id, r]));
  for (const { run } of active.values()) byId.set(run.id, run);
  let runs = [...byId.values()].map((r) => (r.status === "running" && !active.has(r.id) ? { ...r, status: "interrupted" as const } : r));
  if (filter.agentId) runs = runs.filter((r) => r.agentId === filter.agentId);
  if (filter.status) runs = runs.filter((r) => r.status === filter.status);
  if (filter.investorId) runs = runs.filter((r) => r.investorId === filter.investorId);
  runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return runs.slice(0, filter.limit ?? 200).map(summarizeRun);
}

export async function waitForRun(id: string, timeoutMs: number): Promise<Run | null> {
  const entry = active.get(id);
  if (!entry) return getRun(id);
  const timeout = new Promise<null>((r) => setTimeout(() => r(null), timeoutMs));
  const finished = await Promise.race([entry.done, timeout]);
  return finished ?? entry.run;
}
