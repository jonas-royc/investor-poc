import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { wrapLanguageModel, type LanguageModelMiddleware } from "ai";
import type { AiCallRecord, AiCallResponse, AiCallSummary, AiConversationMeta, AiLogKind, AiResponseBlock } from "./types";
import { DATA_DIR } from "./users";

/**
 * The AI interaction log: every model call the app makes (agent runs, Copilot chats, document reads) is recorded with
 * the exact request body sent to the provider and the response it streamed back, for audit and for improving agents.
 *
 * Storage: one append-only JSONL file per conversation in `data/ai-log/<kind>/`, plus a small `.meta.json` with
 * counters. Requests repeat the whole conversation on every call, so a call is stored against the call before it:
 * top-level fields that did not change (system prompt, tool definitions…) are listed in `base.same`, and when the
 * earlier messages are unchanged only the new ones are stored (`base.messagesPrefix`). Reading resolves this back
 * into full requests. Large base64 payloads (PDFs, images) are replaced by their size and SHA-256: the files
 * themselves are kept in the file store.
 */

export interface AiLogContext {
  kind: AiLogKind;
  id: string;
  label?: string;
  owner?: string;
}

type Model = Parameters<typeof wrapLanguageModel>[0]["model"];
type WrapStream = NonNullable<LanguageModelMiddleware["wrapStream"]>;
type StreamResult = Awaited<ReturnType<WrapStream>>;
type StreamPart = StreamResult["stream"] extends ReadableStream<infer P> ? P : never;
type GenerateResult = Awaited<ReturnType<NonNullable<LanguageModelMiddleware["wrapGenerate"]>>>;

const LOG_DIR = path.join(DATA_DIR, "ai-log");
const KINDS: AiLogKind[] = ["run", "chat", "document", "other"];
const MAX_INLINE_BASE64 = 2_000;

const contextStore = new AsyncLocalStorage<AiLogContext>();

/** Run `fn` with an AI log context: model calls made inside it (without an explicit context) are logged under it. */
export function withAiLogContext<T>(ctx: AiLogContext, fn: () => T): T {
  return contextStore.run(ctx, fn);
}

export function currentAiLogContext(): AiLogContext | undefined {
  return contextStore.getStore();
}

const fileId = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 150);
const conversationPath = (kind: AiLogKind, id: string, ext: "jsonl" | "meta.json") => path.join(LOG_DIR, kind, `${fileId(id)}.${ext}`);

// ---------- writing ----------

interface StoredCall extends AiCallSummary {
  url?: string;
  request: unknown;
  base?: { seq: number; same: string[]; messagesPrefix?: number };
  response?: AiCallResponse;
}

interface ConversationState {
  meta?: AiConversationMeta;
  /** The last call's full (resolved) request, to store the next one against. */
  last?: { seq: number; body: Record<string, unknown> };
  chain: Promise<void>;
  touchedAt: number;
}

const g = globalThis as unknown as { __aiLog?: Map<string, ConversationState> };
const conversations: Map<string, ConversationState> = (g.__aiLog ??= new Map());

function stateFor(ctx: AiLogContext): ConversationState {
  const key = `${ctx.kind}/${fileId(ctx.id)}`;
  let s = conversations.get(key);
  if (!s) {
    s = { chain: Promise.resolve(), touchedAt: Date.now() };
    conversations.set(key, s);
    // Keep the in-memory state bounded: drop the least recently used idle conversations.
    if (conversations.size > 200) {
      const idle = [...conversations.entries()].sort((a, b) => a[1].touchedAt - b[1].touchedAt).slice(0, 50);
      for (const [k] of idle) if (k !== key) conversations.delete(k);
    }
  }
  s.touchedAt = Date.now();
  return s;
}

async function readJson<T>(file: string): Promise<T | undefined> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as T;
  } catch {
    return undefined;
  }
}

async function writeJsonAtomic(file: string, value: unknown) {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(value), "utf8");
  await fs.rename(tmp, file);
}

/** A JSON copy of the request body with large base64 payloads replaced by their size and hash. */
function redactBody(body: unknown): Record<string, unknown> {
  if (body === undefined) return {};
  const json = JSON.stringify(body, (_key, value) => {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const v = value as Record<string, unknown>;
      if (v.type === "base64" && typeof v.data === "string" && v.data.length > MAX_INLINE_BASE64) {
        const bytes = Math.floor((v.data.length * 3) / 4);
        const sha256 = createHash("sha256").update(Buffer.from(v.data, "base64")).digest("hex");
        return { ...v, data: `[base64 omitted from the log: ${bytes} bytes, sha256 ${sha256}]` };
      }
    }
    if (value instanceof Uint8Array) return `[binary omitted from the log: ${value.byteLength} bytes]`;
    return value;
  });
  const parsed = JSON.parse(json ?? "{}") as unknown;
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : { body: parsed };
}

/** Store `body` against the previous call: unchanged top-level fields are referenced, unchanged leading messages skipped. */
function compact(body: Record<string, unknown>, last: ConversationState["last"]): Pick<StoredCall, "request" | "base"> & { newMessages: number } {
  const messages = Array.isArray(body.messages) ? (body.messages as unknown[]) : undefined;
  if (!last) return { request: body, newMessages: messages?.length ?? 0 };
  const same: string[] = [];
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (key === "messages") continue;
    const s = JSON.stringify(value);
    if (s.length > 200 && key in last.body && JSON.stringify(last.body[key]) === s) same.push(key);
    else out[key] = value;
  }
  let messagesPrefix: number | undefined;
  let newMessages = messages?.length ?? 0;
  if (messages) {
    const prev = Array.isArray(last.body.messages) ? (last.body.messages as unknown[]) : [];
    const isPrefix = prev.length > 0 && prev.length <= messages.length && prev.every((m, i) => JSON.stringify(m) === JSON.stringify(messages[i]));
    if (isPrefix) {
      messagesPrefix = prev.length;
      out.messages = messages.slice(prev.length);
      newMessages = messages.length - prev.length;
    } else out.messages = messages;
  }
  if (!same.length && messagesPrefix === undefined) return { request: body, newMessages };
  return { request: out, base: { seq: last.seq, same, messagesPrefix }, newMessages };
}

const isAbort = (err: unknown) => {
  const e = err as { name?: string; message?: string } | undefined;
  return e?.name === "AbortError" || e?.name === "ResponseAborted" || /operation was aborted/i.test(e?.message ?? "");
};

/** When the provider gave no request body (it failed before sending), keep the call as the SDK passed it. */
function sdkRequest(params: unknown): unknown {
  const { abortSignal: _a, headers: _h, ...rest } = (params ?? {}) as Record<string, unknown>;
  return { note: "The provider failed before sending; this is the call as the AI SDK passed it to the provider.", ...rest };
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return typeof err === "string" ? err : JSON.stringify(err);
}

function tryParse(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

interface Pending {
  ctx: AiLogContext;
  at: string;
  started: number;
  provider: string;
  model: string;
  url?: string;
  body: unknown;
  response?: AiCallResponse;
  status: StoredCall["status"];
  error?: string;
}

function preview(response?: AiCallResponse): string | undefined {
  if (!response) return undefined;
  const tools = response.content.filter((b): b is Extract<AiResponseBlock, { type: "tool-call" }> => b.type === "tool-call").map((b) => b.toolName);
  const text = response.content
    .filter((b) => b.type === "text")
    .map((b) => (b as { text: string }).text)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  const parts = [text && (text.length > 140 ? `${text.slice(0, 140)}…` : text), tools.length ? `→ ${tools.join(", ")}` : ""].filter(Boolean);
  return parts.join(" ") || undefined;
}

const tokenCount = (v: unknown): number | undefined => {
  if (typeof v === "number") return v;
  if (v && typeof v === "object" && typeof (v as { total?: unknown }).total === "number") return (v as { total: number }).total;
  return undefined;
};

function record(p: Pending) {
  const state = stateFor(p.ctx);
  state.chain = state.chain
    .then(async () => {
      const dir = path.join(LOG_DIR, p.ctx.kind);
      await fs.mkdir(dir, { recursive: true });
      const metaFile = conversationPath(p.ctx.kind, p.ctx.id, "meta.json");
      state.meta ??= await readJson<AiConversationMeta>(metaFile);
      const body = redactBody(p.body);
      const seq = (state.meta?.calls ?? 0) + 1;
      const { request, base, newMessages } = compact(body, state.last);
      const usage = p.response?.usage as { inputTokens?: unknown; outputTokens?: unknown } | undefined;
      const inputTokens = tokenCount(usage?.inputTokens);
      const outputTokens = tokenCount(usage?.outputTokens);
      const finishedAt = new Date().toISOString();
      const call: StoredCall = {
        seq,
        at: p.at,
        finishedAt,
        durationMs: Date.now() - p.started,
        provider: p.provider,
        model: p.model,
        status: p.status,
        error: p.error,
        finishReason: p.response?.finishReason?.unified,
        inputTokens,
        outputTokens,
        messages: Array.isArray(body.messages) ? body.messages.length : 0,
        newMessages,
        tools: Array.isArray(body.tools) ? body.tools.length : 0,
        preview: preview(p.response),
        url: p.url,
        request,
        base,
        response: p.response,
      };
      await fs.appendFile(conversationPath(p.ctx.kind, p.ctx.id, "jsonl"), `${JSON.stringify(call)}\n`, "utf8");
      if (Object.keys(body).length) state.last = { seq, body };
      const prev = state.meta;
      state.meta = {
        kind: p.ctx.kind,
        id: p.ctx.id,
        label: prev?.label ?? p.ctx.label ?? firstUserText(body),
        owner: prev?.owner ?? p.ctx.owner,
        firstAt: prev?.firstAt ?? p.at,
        lastAt: finishedAt,
        calls: seq,
        errors: (prev?.errors ?? 0) + (p.status === "error" ? 1 : 0),
        inputTokens: (prev?.inputTokens ?? 0) + (inputTokens ?? 0),
        outputTokens: (prev?.outputTokens ?? 0) + (outputTokens ?? 0),
        model: p.response?.modelId ?? p.model,
      };
      await writeJsonAtomic(metaFile, state.meta);
    })
    .catch((err) => {
      // Never let logging break a model call; the next call is stored in full.
      state.last = undefined;
      state.meta = undefined;
      console.error(`[ai-log] could not record a call for ${p.ctx.kind}/${p.ctx.id}:`, err);
    });
}

function firstUserText(body: Record<string, unknown>): string | undefined {
  const messages = Array.isArray(body.messages) ? (body.messages as { role?: string; content?: unknown }[]) : [];
  const user = messages.find((m) => m.role === "user");
  if (!user) return undefined;
  const text = typeof user.content === "string" ? user.content : Array.isArray(user.content) ? (user.content as { type?: string; text?: string }[]).find((b) => b.type === "text")?.text : undefined;
  return text?.replace(/\s+/g, " ").trim().slice(0, 120) || undefined;
}

/** Assembles the streamed parts into the response the model gave. */
class ResponseAccumulator {
  response: AiCallResponse = { content: [] };
  error?: string;
  private open = new Map<string, { text: string; providerMetadata?: unknown }>();

  private block(kind: "text" | "reasoning", id: string) {
    const key = `${kind}:${id}`;
    let b = this.open.get(key);
    if (!b) {
      b = { type: kind, text: "" } as { type: string; text: string };
      this.open.set(key, b);
      this.response.content.push(b as AiResponseBlock);
    }
    return b;
  }

  add(part: StreamPart) {
    const p = part as { type: string; [key: string]: unknown };
    switch (p.type) {
      case "stream-start":
        if (Array.isArray(p.warnings) && p.warnings.length) this.response.warnings = p.warnings;
        break;
      case "response-metadata":
        if (p.id) this.response.id = String(p.id);
        if (p.modelId) this.response.modelId = String(p.modelId);
        if (p.timestamp) this.response.timestamp = p.timestamp instanceof Date ? p.timestamp.toISOString() : String(p.timestamp);
        break;
      case "text-start":
      case "reasoning-start":
        this.block(p.type === "text-start" ? "text" : "reasoning", String(p.id));
        break;
      case "text-delta":
      case "reasoning-delta": {
        const b = this.block(p.type === "text-delta" ? "text" : "reasoning", String(p.id));
        b.text += String(p.delta ?? "");
        if (p.providerMetadata) b.providerMetadata = { ...(b.providerMetadata as object), ...(p.providerMetadata as object) };
        break;
      }
      case "text-end":
      case "reasoning-end": {
        const b = this.block(p.type === "text-end" ? "text" : "reasoning", String(p.id));
        if (p.providerMetadata) b.providerMetadata = { ...(b.providerMetadata as object), ...(p.providerMetadata as object) };
        if (Array.isArray(p.citations) && p.citations.length) (b as { citations?: unknown }).citations = p.citations;
        break;
      }
      case "tool-call":
        this.response.content.push({ type: "tool-call", toolCallId: String(p.toolCallId), toolName: String(p.toolName), input: tryParse(p.input), ...(p.providerExecuted ? { providerExecuted: true } : {}) });
        break;
      case "finish":
        this.response.finishReason = p.finishReason as AiCallResponse["finishReason"];
        this.response.usage = p.usage;
        if (p.providerMetadata) this.response.providerMetadata = p.providerMetadata;
        break;
      case "error":
        this.error = errorMessage(p.error);
        break;
      case "custom":
        (this.response.events ??= []).push(p);
        break;
      case "tool-input-start":
      case "tool-input-delta":
      case "tool-input-end":
      case "raw":
      case "ping":
        break;
      default:
        // Provider-executed results, sources, files…: keep them as they came (binary data is omitted on write).
        this.response.content.push(JSON.parse(JSON.stringify(p, (_k, v) => (v instanceof Uint8Array ? `[binary omitted from the log: ${v.byteLength} bytes]` : v))) as AiResponseBlock);
    }
  }
}

function requestIdFrom(headers: Record<string, string | undefined> | undefined): string | undefined {
  return headers?.["request-id"] ?? headers?.["x-request-id"] ?? undefined;
}

function aiLogMiddleware(explicit?: AiLogContext): LanguageModelMiddleware {
  const resolveCtx = (): AiLogContext => explicit ?? contextStore.getStore() ?? { kind: "other", id: `other-${new Date().toISOString().slice(0, 10)}`, label: "Model calls outside runs, chats and document reads" };
  return {
    wrapStream: async ({ doStream, model, params }) => {
      const ctx = resolveCtx();
      const pending: Pending = { ctx, at: new Date().toISOString(), started: Date.now(), provider: model.provider, model: model.modelId, body: undefined, status: "ok" };
      let result: StreamResult;
      try {
        result = await doStream();
      } catch (err) {
        pending.status = isAbort(err) ? "aborted" : "error";
        pending.error = errorMessage(err);
        pending.body = (err as { requestBodyValues?: unknown }).requestBodyValues ?? sdkRequest(params);
        pending.url = (err as { url?: string }).url;
        record(pending);
        throw err;
      }
      pending.body = result.request?.body;
      pending.url = result.request?.url;
      const acc = new ResponseAccumulator();
      acc.response.requestId = requestIdFrom(result.response?.headers);
      let done = false;
      const finish = (status: StoredCall["status"], error?: string) => {
        if (done) return;
        done = true;
        pending.response = acc.response;
        pending.status = acc.error ? "error" : status;
        pending.error = acc.error ?? error;
        record(pending);
      };
      // `cancel` (Node 22) runs when the consumer aborts or the provider stream fails; TS's lib does not declare it yet.
      const transformer: Transformer<StreamPart, StreamPart> & { cancel?: (reason: unknown) => void } = {
        transform(part, controller) {
          try {
            acc.add(part);
          } catch {}
          controller.enqueue(part);
        },
        flush() {
          finish("ok");
        },
        cancel(reason) {
          finish(reason === undefined || isAbort(reason) ? "aborted" : "error", reason === undefined ? "The stream was cancelled" : errorMessage(reason));
        },
      };
      const stream = result.stream.pipeThrough(new TransformStream<StreamPart, StreamPart>(transformer));
      return { ...result, stream };
    },
    wrapGenerate: async ({ doGenerate, model, params }) => {
      const ctx = resolveCtx();
      const pending: Pending = { ctx, at: new Date().toISOString(), started: Date.now(), provider: model.provider, model: model.modelId, body: undefined, status: "ok" };
      let result: GenerateResult;
      try {
        result = await doGenerate();
      } catch (err) {
        pending.status = isAbort(err) ? "aborted" : "error";
        pending.error = errorMessage(err);
        pending.body = (err as { requestBodyValues?: unknown }).requestBodyValues ?? sdkRequest(params);
        record(pending);
        throw err;
      }
      const acc = new ResponseAccumulator();
      acc.response.content = (result.content as unknown as { type: string; [key: string]: unknown }[]).map((c) =>
        c.type === "tool-call"
          ? { type: "tool-call", toolCallId: String(c.toolCallId), toolName: String(c.toolName), input: tryParse(c.input) }
          : (JSON.parse(JSON.stringify(c, (_k, v) => (v instanceof Uint8Array ? `[binary omitted from the log: ${v.byteLength} bytes]` : v))) as AiResponseBlock),
      );
      acc.response.finishReason = result.finishReason as AiCallResponse["finishReason"];
      acc.response.usage = result.usage;
      acc.response.providerMetadata = result.providerMetadata;
      acc.response.id = result.response?.id;
      acc.response.modelId = result.response?.modelId;
      acc.response.requestId = requestIdFrom(result.response?.headers);
      pending.body = result.request?.body;
      pending.response = acc.response;
      record(pending);
      return result;
    },
  };
}

/** The model with every call recorded in the AI log (under `ctx`, else the current `withAiLogContext`, else "other"). */
export function withAiLog(model: Model, ctx?: AiLogContext) {
  return wrapLanguageModel({ model, middleware: aiLogMiddleware(ctx) });
}

// ---------- reading ----------

function resolve(call: StoredCall, previous: Map<number, Record<string, unknown>>): Record<string, unknown> {
  const req = (call.request ?? {}) as Record<string, unknown>;
  if (!call.base) return req;
  const { seq, same, messagesPrefix } = call.base;
  const prev = previous.get(seq) ?? {};
  const value = (key: string) => {
    if (same.includes(key)) return prev[key];
    if (key === "messages" && messagesPrefix !== undefined) return [...((prev.messages as unknown[] | undefined) ?? []).slice(0, messagesPrefix), ...((req.messages as unknown[] | undefined) ?? [])];
    return req[key];
  };
  // The provider's field order: the earlier call's fields first, then any this call added.
  const keys = [...Object.keys(prev).filter((k) => same.includes(k) || k in req), ...Object.keys(req).filter((k) => !(k in prev))];
  return Object.fromEntries(keys.map((k) => [k, value(k)]));
}

async function readCalls(kind: AiLogKind, id: string): Promise<StoredCall[]> {
  let text: string;
  try {
    text = await fs.readFile(conversationPath(kind, id, "jsonl"), "utf8");
  } catch {
    return [];
  }
  const calls: StoredCall[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      calls.push(JSON.parse(line) as StoredCall);
    } catch {}
  }
  return calls;
}

const isKind = (k: string): k is AiLogKind => (KINDS as string[]).includes(k);

export async function getAiConversation(kind: string, id: string): Promise<{ meta?: AiConversationMeta; calls: AiCallSummary[] } | null> {
  if (!isKind(kind)) return null;
  const [meta, calls] = await Promise.all([readJson<AiConversationMeta>(conversationPath(kind, id, "meta.json")), readCalls(kind, id)]);
  return {
    meta,
    calls: calls.map(({ request: _r, base: _b, response: _s, url: _u, ...summary }) => summary),
  };
}

/** One call with its full request (resolved against the calls before it) and response. */
export async function getAiCall(kind: string, id: string, seq: number): Promise<AiCallRecord | null> {
  if (!isKind(kind)) return null;
  const calls = await readCalls(kind, id);
  const resolved = new Map<number, Record<string, unknown>>();
  for (const call of calls) {
    const request = resolve(call, resolved);
    resolved.set(call.seq, request);
    if (call.seq === seq) {
      const { base: _b, ...rest } = call;
      return { ...rest, request };
    }
  }
  return null;
}

export async function listAiConversations(kinds: AiLogKind[] = KINDS): Promise<AiConversationMeta[]> {
  const metas: AiConversationMeta[] = [];
  for (const kind of kinds) {
    let files: string[] = [];
    try {
      files = await fs.readdir(path.join(LOG_DIR, kind));
    } catch {
      continue;
    }
    const found = await Promise.all(files.filter((f) => f.endsWith(".meta.json")).map((f) => readJson<AiConversationMeta>(path.join(LOG_DIR, kind, f))));
    metas.push(...found.filter((m): m is AiConversationMeta => Boolean(m)));
  }
  return metas.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}

/** Delete the logs of some kinds (demo reset: runs and document reads go with the data they belong to). */
export async function clearAiLog(kinds: AiLogKind[]) {
  for (const kind of kinds) {
    await fs.rm(path.join(LOG_DIR, kind), { recursive: true, force: true });
    for (const key of [...conversations.keys()]) if (key.startsWith(`${kind}/`)) conversations.delete(key);
  }
}
