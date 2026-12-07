import "server-only";
import { scopeFor } from "./portal/access";
import { db, ready } from "./portal/db";
import { agentTools, executeTool, policyFor, toolJsonSchema } from "./portal/tools";
import type { McpPrincipal } from "./mcp-auth";

/**
 * A minimal, stateless MCP server (Streamable HTTP transport, JSON responses) over the Investor Portal tool registry.
 * Implements initialize, ping, tools/list and tools/call; resources/prompts are advertised as empty.
 * Every principal is resolved to an access scope (access.ts): an investor's API key or an investor-scoped agent run
 * only sees "all"-audience tools and only that investor's data (like vault-repo royc-mcp).
 */

const SUPPORTED = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const SERVER_INFO = { name: "investor-portal", title: "Nordhavn Investor Portal — investor & advisor portal (ROYC-style private markets)", version: "0.1.0" };

export const SERVER_INSTRUCTIONS = `The Nordhavn Investor Portal is the investor and advisor portal of Nordhavn Private Bank, a distribution partner of ROYC (the GP side, which runs closed-end feeder funds and evergreen funds — "opportunities"). Investors (client profiles, inv_…) own investment accounts (acc_…, numbers like NH-1042-01: individual, joint or entity). Accounts go through onboarding (KYC) in a GP workflow (royc or isquared-aut) and are submitted to the GP. Investors subscribe to opportunities in an account; accepted subscriptions become holdings (hld_…) with commitment, called, distributed, NAV, unfunded and a transaction history (capital calls, distributions, subscriptions, redemptions, fees). Documents (doc_…) are notices, reports, statements, KYC documents and data rooms.

Conventions:
- Start with get_my_context: it tells you who you act for and your scope. Advisors (admin scope) see every investor; an investor scope sees only that investor's accounts, holdings and documents — tools then default investorId to that investor.
- Resolve names to ids with list tools (list_investors, list_accounts, list_opportunities, list_holdings).
- Amounts carry their currency; dates are YYYY-MM-DD.
- Read tools never change anything. Draft tools create or edit working items. Commit tools (sign or submit, send invites, proposals, messages, communications) may return pendingApproval: the action is queued for a person to approve (advisor) or confirm (the investor). Treat that as success, do not retry, and say what awaits approval or confirmation.
- Never invent figures or investor data: read them from the tools. Nothing you produce is investment advice. Every action is audit-logged with your identity.`;

type Json = Record<string, unknown>;
interface RpcMessage {
  jsonrpc: "2.0";
  id?: string | number | null;
  method?: string;
  params?: Json;
}

const rpcError = (id: RpcMessage["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const rpcResult = (id: RpcMessage["id"], result: unknown) => ({ jsonrpc: "2.0", id, result });

function listTools(principal: McpPrincipal) {
  return agentTools(principal.allow, scopeFor(principal.actor)).map((t) => ({
    name: t.name,
    title: t.title,
    description: `${t.description}${t.effect === "commit" ? (policyFor(t) === "approval" ? " [Commit — requires human approval when called by an agent]" : " [Commit — applied immediately]") : t.effect === "draft" ? " [Creates/edits working items]" : ""}`,
    inputSchema: toolJsonSchema(t),
    annotations: {
      title: t.title,
      readOnlyHint: t.effect === "read",
      destructiveHint: t.effect === "commit",
      idempotentHint: t.effect === "read",
      openWorldHint: false,
    },
  }));
}

async function callTool(principal: McpPrincipal, params: Json) {
  const name = String(params?.name ?? "");
  const allowed = agentTools(principal.allow, scopeFor(principal.actor)).some((t) => t.name === name);
  if (!allowed) return { content: [{ type: "text", text: `Tool ${name} is not available to this client.` }], isError: true };
  const r = await executeTool(name, params?.arguments ?? {}, principal.actor);
  if (!r.ok) return { content: [{ type: "text", text: `Error: ${r.error}` }], isError: true };
  if ("pendingApproval" in r) {
    const payload = { pendingApproval: true, approvalId: r.approvalId, message: r.message };
    return { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload, isError: false };
  }
  const text = JSON.stringify(r.result ?? null);
  return { content: [{ type: "text", text: text.length > 60_000 ? `${text.slice(0, 60_000)}… (truncated — narrow the query)` : text }], isError: false };
}

async function handle(principal: McpPrincipal, msg: RpcMessage) {
  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;
  if (!method) return isNotification ? null : rpcError(id, -32600, "Invalid request");
  if (method.startsWith("notifications/")) return null;
  switch (method) {
    case "initialize": {
      const requested = String(params?.protocolVersion ?? "");
      return rpcResult(id, {
        protocolVersion: SUPPORTED.includes(requested) ? requested : SUPPORTED[0],
        capabilities: { tools: { listChanged: false }, resources: {}, prompts: {} },
        serverInfo: SERVER_INFO,
        instructions: SERVER_INSTRUCTIONS,
      });
    }
    case "ping":
      return rpcResult(id, {});
    case "tools/list":
      return rpcResult(id, { tools: listTools(principal) });
    case "tools/call":
      return rpcResult(id, await callTool(principal, params ?? {}));
    case "resources/list":
      return rpcResult(id, { resources: [] });
    case "resources/templates/list":
      return rpcResult(id, { resourceTemplates: [] });
    case "prompts/list":
      return rpcResult(id, { prompts: [] });
    default:
      // Includes "server/discover": answering -32601 makes modern clients fall back to initialize.
      return isNotification ? null : rpcError(id, -32601, `Method not found: ${method}`);
  }
}

export async function handleMcpPost(principal: McpPrincipal, body: unknown): Promise<Response> {
  await ready();
  void db();
  const batch = Array.isArray(body);
  const messages = (batch ? body : [body]) as RpcMessage[];
  if (!messages.length || messages.some((m) => !m || typeof m !== "object" || m.jsonrpc !== "2.0")) {
    return Response.json(rpcError(null, -32600, "Invalid JSON-RPC message"), { status: 400 });
  }
  const responses = (await Promise.all(messages.map((m) => handle(principal, m)))).filter(Boolean);
  if (!responses.length) return new Response(null, { status: 202 });
  return Response.json(batch ? responses : responses[0], { headers: { "cache-control": "no-store" } });
}
