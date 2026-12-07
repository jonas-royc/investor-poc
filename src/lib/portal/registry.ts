import "server-only";
import { z } from "zod";
import { scopeFor } from "./access";
import { audit } from "./audit";
import { db, newId, nowIso, persist, ready, settings } from "./db";
import type { Actor, Approval, ApprovalPolicy } from "./types";
import { PortalError, type Ctx, type Scope } from "./util";

/**
 * The tool registry: the single source of truth for what the system can do. The UI (via /api/tools), the in-app
 * agents, the copilots and external MCP clients all call the same tools through `executeTool`, always through the
 * actor's access scope (access.ts). Area modules under ./tools/ register their tools with `def()`; ./tools.ts imports
 * them all.
 */

export type ToolEffect = "read" | "draft" | "commit";
export type ToolCategory =
  | "Investors"
  | "Accounts & onboarding"
  | "Portfolio"
  | "Opportunities"
  | "Subscriptions"
  | "Documents"
  | "Messages"
  | "Invites"
  | "Proposals"
  | "Communications"
  | "GP exchange"
  | "Notifications"
  | "Approvals & audit"
  | "Agents"
  | "AI";

/**
 * Who may call a tool:
 * - "all"   (default): everyone — people, agents, copilots and MCP clients, admin- or investor-scoped. The handler
 *           must still scope its data with the access.ts helpers.
 * - "admin": only admin-scoped actors (advisors, and agents/API clients acting for an advisor). Invisible to
 *           investor-scoped actors everywhere (tool list, MCP tools/list, agent allow-lists, copilot) and rejected by
 *           executeTool.
 * - "user":  only signed-in people in the app (never agents or MCP), e.g. deciding approvals. Investors included;
 *           call requireAdmin(ctx) in the handler when only advisors may use it.
 */
export type ToolAudience = "all" | "admin" | "user";

export interface PortalTool<S extends z.ZodObject = z.ZodObject> {
  name: string;
  title: string;
  category: ToolCategory;
  description: string;
  input: S;
  /** read: no side effects. draft: creates or edits working items. commit: has an external or irreversible effect (sign, submit, send). */
  effect: ToolEffect;
  audience?: ToolAudience;
  /** Default policy when an agent or API client calls a commit tool. */
  defaultPolicy?: ApprovalPolicy;
  /**
   * Human-readable summary for approval / confirmation cards. REQUIRED for commit tools. Return `investorId` when the
   * action concerns an investor (shown on the card; lets the investor confirm requests made by their own copilot).
   * Throw (e.g. via assertAccountAccess) on bad ids so the request fails before it is queued.
   */
  describe?: (input: z.infer<S>, ctx: Ctx) => { title: string; summary: string; investorId?: string };
  onRequest?: (input: z.infer<S>, approvalId: string) => void;
  onReject?: (input: z.infer<S>) => void;
  handler: (ctx: Ctx, input: z.infer<S>) => unknown;
  /** Runs after a successful, persisted call (automations, e.g. startAutomation). Errors are ignored. */
  after?: (ctx: Ctx, input: z.infer<S>, result: unknown) => unknown;
}

const g = globalThis as unknown as { __ipTools?: PortalTool[] };
const tools: PortalTool[] = (g.__ipTools ??= []);

export function def<S extends z.ZodObject>(t: PortalTool<S>) {
  const i = tools.findIndex((x) => x.name === t.name);
  if (i >= 0) tools[i] = t as unknown as PortalTool; // hot reload
  else tools.push(t as unknown as PortalTool);
}

// Shared schema pieces
export const zInvestorId = z.string().describe("Investor id, e.g. inv_lindqvist (see list_investors). Investors may omit it: it defaults to themselves.");
export const zAccountId = z.string().describe("Investment account id (acc_…) or account number (NH-1042-01)");
export const zOpportunityId = z.string().describe("Opportunity id, e.g. opp_aurora (see list_opportunities)");
export const zHoldingId = z.string().describe("Holding id (hld_…, see list_holdings)");
export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Date as YYYY-MM-DD");
export const zLimit = z.number().int().min(1).max(500).optional();

export function allTools(): PortalTool[] {
  return tools;
}

export function getTool(name: string): PortalTool | undefined {
  return tools.find((t) => t.name === name);
}

const visibleToScope = (t: PortalTool, scope?: Scope) => !scope || scope.kind === "admin" || t.audience !== "admin";

/**
 * Tools an agent or MCP client may see: never "user" tools; never "admin" tools for an investor scope; optionally
 * restricted to an allow-list.
 */
export function agentTools(allow?: string[] | null, scope?: Scope): PortalTool[] {
  return tools.filter((t) => t.audience !== "user" && visibleToScope(t, scope) && (!allow || allow.includes(t.name)));
}

export function policyFor(t: PortalTool): ApprovalPolicy {
  if (t.effect !== "commit") return "auto";
  return settings().approvalPolicy[t.name] ?? t.defaultPolicy ?? "approval";
}

export function fourEyesFor(t: PortalTool): boolean {
  return t.effect === "commit" && t.audience !== "user" && settings().fourEyesForPeople[t.name] === true;
}

/** The tool catalog, filtered to what the given scope may see. */
export function toolCatalog(scope?: Scope) {
  return tools
    .filter((t) => visibleToScope(t, scope))
    .map((t) => ({
      name: t.name,
      title: t.title,
      category: t.category,
      description: t.description,
      effect: t.effect,
      audience: t.audience ?? "all",
      policy: policyFor(t),
      fourEyes: fourEyesFor(t),
      defaultPolicy: t.effect === "commit" ? (t.defaultPolicy ?? "approval") : undefined,
    }));
}

export function toolJsonSchema(t: PortalTool): Record<string, unknown> {
  const schema = z.toJSONSchema(t.input, { io: "input" }) as Record<string, unknown>;
  delete schema.$schema;
  return schema;
}

export type ToolResult =
  | { ok: true; result: unknown }
  | { ok: true; pendingApproval: true; approvalId: string; message: string }
  | { ok: false; error: string };

function formatZodError(err: z.ZodError) {
  return err.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
}

/**
 * Execute a tool as an actor.
 * - The access scope is resolved from the actor (scopeFor) and passed to the handler as ctx.scope.
 * - "admin" tools are rejected for investor-scoped actors; "user" tools for non-people.
 * - Agents and API clients calling a commit tool whose policy is "approval" get an approval request instead
 *   (maker-checker / investor confirmation); a person decides it in Approvals (admins) or Confirmations (investors).
 * - People act directly, unless four-eyes is switched on for that tool: then their request waits for a second person.
 * - Synchronous handlers are transactional: if they throw, every in-memory change is rolled back.
 */
export async function executeTool(name: string, rawInput: unknown, actor: Actor, opts: { approvedBy?: Actor } = {}): Promise<ToolResult> {
  await ready();
  const t = getTool(name);
  if (!t) return { ok: false, error: `Unknown tool ${name}` };
  const scope = scopeFor(actor);
  if (t.audience === "user" && actor.type !== "user") return { ok: false, error: `${name} can only be used by a signed-in person in the app` };
  if (t.audience === "admin" && scope.kind !== "admin") return { ok: false, error: `${name} is not available to investors` };
  const parsed = t.input.safeParse(rawInput ?? {});
  if (!parsed.success) return { ok: false, error: `Invalid input: ${formatZodError(parsed.error)}` };
  const input = parsed.data as Record<string, unknown>;
  const ctx: Ctx = { actor, approvedBy: opts.approvedBy, scope };

  if (t.effect === "commit" && !opts.approvedBy) {
    if (actor.type !== "user" && policyFor(t) === "approval") return requestApproval(t, input, ctx);
    if (actor.type === "user" && fourEyesFor(t)) return requestApproval(t, input, ctx);
  }

  const s = db();
  const snapshot = t.effect === "read" ? null : structuredClone(s);
  try {
    let result = t.handler(ctx, input);
    if (result instanceof Promise) result = await result;
    if (t.effect !== "read") persist();
    if (t.after) {
      try {
        // A copilot/agent request that a person confirmed or approved is that person's action for automations: it
        // fires event agents (Subscription Check, Inbox Triage, Pre-check…). Only autonomous agent actions do not (loop guard).
        const afterCtx = opts.approvedBy?.type === "user" && actor.type !== "user" ? { ...ctx, actor: opts.approvedBy } : ctx;
        await t.after(afterCtx, input, result);
      } catch {}
    }
    return { ok: true, result };
  } catch (err) {
    if (snapshot) Object.assign(s, snapshot);
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function requestApproval(t: PortalTool, input: Record<string, unknown>, ctx: Ctx): ToolResult {
  const s = db();
  const snapshot = structuredClone(s);
  const { actor } = ctx;
  try {
    // Validate as far as possible before queueing: describe() reads the entities (through the scope) and throws on bad ids.
    const d = t.describe?.(input as never, ctx) ?? { title: t.title, summary: JSON.stringify(input).slice(0, 300) };
    const investorScoped = ctx.scope.kind === "investor";
    const investorId = investorScoped ? (ctx.scope as { investorId: string | null }).investorId ?? undefined : d.investorId;
    const dup = s.approvals.find((a) => a.status === "pending" && a.toolName === t.name && JSON.stringify(a.input) === JSON.stringify(input) && a.requestedBy.onBehalfOf === actor.onBehalfOf);
    if (dup) return { ok: true, pendingApproval: true, approvalId: dup.id, message: `An identical request is already awaiting ${dup.investorConfirmable ? "confirmation" : "approval"} (${dup.id}).` };
    const approval: Approval = {
      id: newId("apr"),
      toolName: t.name,
      title: d.title,
      summary: d.summary,
      investorId,
      investorConfirmable: investorScoped || undefined,
      input,
      requestedBy: actor,
      requestedAt: nowIso(),
      status: "pending",
    };
    t.onRequest?.(input as never, approval.id);
    s.approvals.push(approval);
    const who = `${actor.name}${actor.type === "agent" ? " (AI)" : actor.type === "api" ? " (API)" : ""}`;
    s.notifications.push({
      id: newId("ntf"),
      audience: "admin",
      investorId,
      type: "APPROVAL_REQUESTED",
      title: `${investorScoped ? "Investor confirmation pending" : "Approval requested"}: ${approval.title}`,
      body: `${who} · ${approval.summary.slice(0, 140)}`,
      href: "/admin/approvals",
      createdAt: approval.requestedAt,
      readBy: actor.type === "user" ? [actor.id] : [],
    });
    if (investorScoped && investorId) {
      s.notifications.push({
        id: newId("ntf"),
        audience: "investor",
        investorId,
        type: "CONFIRMATION_REQUESTED",
        title: `Please confirm: ${approval.title}`,
        body: approval.summary.slice(0, 200),
        href: "/confirmations",
        createdAt: approval.requestedAt,
        readBy: [],
      });
    }
    audit(ctx, "approval.request", "approval", approval.id, investorId, `${investorScoped ? "Prepared for confirmation" : "Requested approval"}: ${approval.title}`, undefined, { feed: false });
    persist();
    return {
      ok: true,
      pendingApproval: true,
      approvalId: approval.id,
      message: investorScoped
        ? `Prepared for confirmation: "${approval.title}". Nothing has been done yet — it takes effect once the investor (or their advisor) confirms it under Confirmations. Do not retry.`
        : actor.type === "user"
          ? `Waiting for a second approver: "${approval.title}". It takes effect once another advisor approves it under Approvals.`
          : `Submitted for approval (maker-checker): "${approval.title}". It takes effect once a person approves it in the Approvals queue. Do not retry.`,
    };
  } catch (err) {
    Object.assign(s, snapshot);
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Approvals the scope may see: admins all; investors only the confirmable requests that concern them. */
export function approvalVisible(scope: Scope, a: Approval): boolean {
  if (scope.kind === "admin") return true;
  return Boolean(a.investorConfirmable && scope.investorId && a.investorId === scope.investorId);
}

export async function decideApproval(ctx: Ctx, approvalId: string, decision: "approve" | "reject", comment?: string) {
  const s = db();
  const a = s.approvals.find((x) => x.id === approvalId);
  if (!a || !approvalVisible(ctx.scope, a)) throw new PortalError(`No approval ${approvalId}`);
  if (a.status !== "pending") throw new PortalError(`Request is already ${a.status}`);
  if (ctx.actor.type !== "user") throw new PortalError("Only a person can decide approval requests");
  if (a.requestedBy.type === "user" && a.requestedBy.id === ctx.actor.id) throw new PortalError("You cannot approve your own request (four-eyes principle)");
  if (a.requestedBy.type === "agent" && a.requestedBy.onBehalfOf === ctx.actor.id && decision === "approve" && settings().fourEyesForPeople[a.toolName])
    throw new PortalError("Four-eyes applies: an agent acting for you cannot be approved by you");
  const t = getTool(a.toolName);
  if (!t) throw new PortalError(`Unknown tool ${a.toolName}`);
  const verb = a.investorConfirmable ? "Confirmed" : "Approved";
  a.decidedBy = ctx.actor;
  a.decidedAt = nowIso();
  a.comment = comment;
  if (decision === "reject") {
    a.status = "rejected";
    try {
      t.onReject?.(a.input as never);
    } catch {}
    audit(ctx, "approval.reject", "approval", a.id, a.investorId, `${a.investorConfirmable ? "Declined" : "Rejected"}: ${a.title}${comment ? ` — ${comment}` : ""}`, undefined, { feed: false });
    return a;
  }
  // Execute as the requesting actor, with the approver recorded on the action and its audit events.
  const r = await executeTool(a.toolName, a.input, a.requestedBy, { approvedBy: ctx.actor });
  const fresh = db().approvals.find((x) => x.id === approvalId)!;
  fresh.decidedBy = ctx.actor;
  fresh.decidedAt = nowIso();
  fresh.comment = comment;
  if (r.ok && "result" in r) {
    fresh.status = "approved";
    fresh.result = r.result;
    audit(ctx, "approval.approve", "approval", fresh.id, fresh.investorId, `${verb}: ${fresh.title}`, undefined, { feed: false });
  } else {
    fresh.status = "failed";
    fresh.error = r.ok ? "Unexpected approval loop" : r.error;
    try {
      t.onReject?.(fresh.input as never);
    } catch {}
    audit(ctx, "approval.failed", "approval", fresh.id, fresh.investorId, `${verb} but failed: ${fresh.title} — ${fresh.error}`, undefined, { feed: false });
  }
  return fresh;
}

/** Throw a readable error when an entity is missing. */
export function must<T>(x: T | undefined | null, what: string): T {
  if (x === undefined || x === null) throw new PortalError(`${what} not found`);
  return x;
}
