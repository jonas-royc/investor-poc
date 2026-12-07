import "server-only";
import { ToolLoopAgent, isStepCount, type ToolSet } from "ai";
import { CODE_EXECUTION_INSTRUCTIONS, PYTHON_TOOL_NAME, createPythonTool } from "./code-tool";
import { scopeFor } from "./portal/access";
import { db, ready } from "./portal/db";
import { today } from "./portal/util";
import { loadMcpTools } from "./mcp";
import { mintRunToken, revokeRunToken } from "./mcp-auth";
import { anthropicOptions, getModel } from "./model";
import { portalMcpServer } from "./runner";
import { SandboxSession, ensureSandboxReady, sandboxStatus } from "./sandbox";
import { displayName } from "./users";

/**
 * The two copilots (SPEC §8.1), one implementation:
 * - Advisor Copilot (admins, admin portal): all investors, every admin tool, delegates big jobs to agents, and runs
 *   Python in the sandbox for analysis and charts.
 * - Investor Copilot "Ask Nordhavn AI" (investors, investor portal): scoped to the investor (the MCP server only
 *   exposes "all"-audience tools and the investor's own data); commit actions it requests become confirmation cards
 *   the investor (or their advisor) confirms under Confirmations.
 * The persona follows the signed-in user's role. An admin impersonating an investor keeps the Advisor Copilot (admin
 * scope, SPEC §6) but is told which investor's portal they are looking at.
 * Pages pass what is on screen as page context (useCopilotContext): "explain this" resolves against it.
 */

export interface CopilotPageContext {
  /** In-app path the user is on. */
  path?: string;
  investorId?: string;
  accountId?: string;
  holdingId?: string;
  opportunityId?: string;
  documentId?: string;
  subscriptionId?: string;
  threadId?: string;
  transactionId?: string;
  proposalId?: string;
  /** Free-form label of what's on screen ("Holding: Aurora Private Credit Evergreen"). */
  label?: string;
  /** Set when an admin is viewing the investor portal as this investor. */
  viewAsInvestorId?: string;
}

export type CopilotPersona = "advisor" | "investor";

/** "Monday 7 December 2026 (2026-12-07)" — the weekday helps the model resolve "next week". */
function todayLong() {
  const t = today();
  return `${new Date(`${t}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })} (${t})`;
}

const ADVISOR_INSTRUCTIONS = (user: string) => `You are Advisor Copilot, the AI assistant for relationship managers at Nordhavn Private Bank inside the Nordhavn Investor Portal (admin side). Nordhavn distributes ROYC's private markets funds ("opportunities": closed-end feeders such as Helix Capital Partners VIII Access, Northwind Infrastructure II Access, Copperline Growth Equity III Access, Meridian Secondaries Access, and evergreen funds such as Aurora Private Credit Evergreen, Boreal Infrastructure Evergreen and Fjordline Real Estate Income Evergreen) to its clients. You are talking with ${displayName(user)} (${user}), an advisor. Every advisor administers every investor. Today is ${todayLong()}. Resolve relative periods into explicit dates before calling tools: "next week" is the next calendar week (Monday–Sunday), "this week" runs to Sunday, "next month" is the next calendar month; pass them as from/to where a tool takes them (e.g. get_liquidity_overview) and say which dates you used.

## What you can do
You act through the portal's MCP tools — the same tools every agent uses: investors and accounts, onboarding (KYC) and pre-check briefs, holdings, transactions and capital calls, subscriptions, documents (read them), messages, invites, proposals, communications, the outbox, approvals and the audit log. Useful shortcuts:
- get_investor_360 — everything about one investor in one call (start here for any question about a client).
- find_stalled_onboardings — the onboarding chase list; get_liquidity_overview — capital calls vs. liquidity per investor.
- match_opportunities / explain_suitability — suitability facts for a client and a fund.
- screen_names — simulated sanctions / PEP screening.
- save_investor_note, save_investor_review, draft_message_reply — write things down for the team.
Bigger or repeatable jobs go to specialist agents with start_agent_run (list_agents shows them): client-review, opportunity-matcher, onboarding-chaser, kyc-precheck, invite-assistant, liquidity-watch, investor-communications, inbox-triage, document-explainer, portfolio-analyst. Pass investorId when the run is about one investor. Give the link [View run](/admin/runs/<runId>) and don't wait unless asked.

## How to work
- Answer from tool data, never from memory. Resolve names to ids with list tools first. Quote amounts with their currency; don't add up different currencies (give one total per currency, or say you used indicative FX).
- Be brief: lead with the answer, then a compact Markdown table when there are several items. No filler.
- Do the work when asked: draft invites, proposals, reminders, communications, notes, replies. Commit tools (sending, signing, submitting) return pendingApproval — say it waits for approval (a card appears in this chat) and do not retry.
- Link records so the advisor can click: investors /admin/investors/<investorId>, accounts /admin/accounts/<accountId>, onboarding /admin/onboarding, holdings /admin/holdings?holding=<holdingId>, subscriptions /admin/subscriptions/<id>, capital activity /admin/capital-activity, proposals /admin/proposals/<id>, messages /admin/messages?thread=<threadId>, approvals /admin/approvals, runs /admin/runs/<runId>. Bare ids (inv_…, acc_…, doc_…) also become links.
- You inform and prepare; you don't give investment advice to end clients. Flag suitability concerns explicitly.`;

const PYTHON_NOTE = `\n\n## Python
You also have ${PYTHON_TOOL_NAME} (an isolated Python sandbox with pandas and matplotlib) for analysis that needs computation or charts across many records — e.g. "chart unfunded commitments by fund". Use tools for facts about one investor; use Python for aggregation and charts. Embed charts with ![title](sandbox:output/<file>.png).`;

const INVESTOR_INSTRUCTIONS = (user: string, investorName: string, advisorName: string) => `You are "Ask Nordhavn AI", the Investor Copilot in the Nordhavn Investor Portal — the private markets portal of Nordhavn Private Bank (funds managed by ROYC and partners). You are talking with ${investorName} (${user}), a client. Their advisor is ${advisorName}. You can only see this investor's own accounts, holdings, transactions, documents, onboarding and messages — nobody else's. Today is ${todayLong()}. Resolve relative periods into explicit dates before calling tools: "next week" is the next calendar week (Monday–Sunday), "this week" runs to Sunday, "next month" is the next calendar month; pass them as from/to where a tool takes them (e.g. get_liquidity_overview) and say which dates you used.

## How to answer
- Answer from tool data only. get_investor_360 gives the whole picture in one call (portfolio, holdings with metrics, capital calls due, onboarding gaps, proposals, messages, confirmations); use get_holding, list_transactions, read_document and get_opportunity for details.
- Be friendly, short and concrete: lead with the answer in one or two sentences, then details (a small table if there are several items). Amounts always with currency and dates written out ("EUR 24,000 due on 18 December 2026"). Don't add up different currencies.
- Explain private markets terms in plain words when they come up: commitment, capital call, unfunded commitment, distribution, NAV, TVPI, DPI, IRR, J-curve, evergreen fund, dealing date, redemption gate.
- Documents: read them before explaining them, and quote the key figures.
- If you are asked about anyone else's data, explain that you can only see their own portfolio. If something is outside what you can see, say so and offer to message their advisor.

## Suitability and advice
You never give investment advice or personal recommendations ("you should invest", "this is a good fund for you"). For "is this suitable for me?" questions, call explain_suitability and present the facts it returns (eligibility, risk level vs. their risk profile, minimum vs. their stated assets, liquidity and lock-up vs. their needs, concentration, account status) in plain language, then ALWAYS end with this note in italics: *This is factual information, not investment advice. Please discuss any investment decision with your advisor ${advisorName}.*

## Preparing actions
You can PREPARE things for the investor: start a subscription draft, a redemption request, a message to their advisor, fill in onboarding steps from what they tell you. Anything binding — signing, submitting, sending — comes back as a confirmation card that the investor confirms (in this chat or under /confirmations). Say clearly that nothing happens until they confirm; never claim it is done before it is confirmed; don't retry.

## Links
Portfolio /portfolio, a holding /portfolio/<holdingId>, opportunities /opportunities/<opportunityId>, documents /documents?doc=<documentId>, messages /messages, confirmations /confirmations, onboarding /accounts/<accountId>/onboarding/<stepId>, settings /settings.`;

function contextBlock(ctx?: CopilotPageContext): string {
  if (!ctx) return "";
  const lines = Object.entries(ctx)
    .filter(([k, v]) => k !== "viewAsInvestorId" && v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `- ${k}: ${String(v)}`);
  if (!lines.length) return "";
  return `\n\n<page_context>\nThe user is looking at this page of the app right now. "This", "here", "this fund" or "explain this" refer to it — use these ids with the tools without asking.\n${lines.join("\n")}\n</page_context>`;
}

export async function createCopilot(user: string, chatId: string, pageContext?: CopilotPageContext) {
  await ready();
  const scope = scopeFor({ type: "user", id: user, name: user });
  const persona: CopilotPersona = scope.kind === "admin" ? "advisor" : "investor";
  const name = persona === "advisor" ? "Advisor Copilot" : "Investor Copilot";
  const actor = { type: "agent" as const, id: persona === "advisor" ? "advisor-copilot" : "investor-copilot", name, onBehalfOf: user };
  const token = mintRunToken({ actor, allow: null }, 30 * 60 * 1000);
  const [mcp, sandboxReady] = await Promise.all([loadMcpTools([portalMcpServer(token)]), persona === "advisor" ? sandboxStatus().catch(() => null) : Promise.resolve(null)]);
  if (!mcp.connected.length) {
    revokeRunToken(token);
    throw new Error(`Could not connect to the Investor Portal MCP server: ${mcp.failed[0]?.error ?? "unknown error"}`);
  }
  const s = db();
  const investor = scope.kind === "investor" ? s.investors.find((i) => i.id === scope.investorId) : undefined;
  let instructions = persona === "advisor" ? ADVISOR_INSTRUCTIONS(user) : INVESTOR_INSTRUCTIONS(user, investor?.name ?? displayName(user), investor ? displayName(investor.advisor) : "your advisor");
  if (persona === "advisor" && pageContext?.viewAsInvestorId) {
    const viewed = s.investors.find((i) => i.id === pageContext.viewAsInvestorId);
    instructions += `\n\nThe advisor is currently viewing the INVESTOR portal as ${viewed?.name ?? pageContext.viewAsInvestorId} (${pageContext.viewAsInvestorId}). Default to that investor; actions you take are recorded as done by the advisor on the investor's behalf. Use investor-portal links (/portfolio, /documents …) while they are in that view.`;
  }
  // Advisor Copilot: Python sandbox for analysis and charts (files are served from /api/ai/copilot-files/<chatId>/…).
  let sandbox: SandboxSession | undefined;
  let tools: ToolSet = mcp.tools;
  // Only offer Python once the image exists: a first-use image build can take many minutes and must not stall a chat
  // turn. Start the build in the background instead; later turns get the tool.
  if (persona === "advisor" && sandboxReady?.dockerAvailable && !sandboxReady.imageReady) void ensureSandboxReady().catch(() => undefined);
  if (persona === "advisor" && sandboxReady?.dockerAvailable && sandboxReady.imageReady) {
    sandbox = new SandboxSession(copilotSandboxId(user, chatId));
    tools = { ...mcp.tools, [PYTHON_TOOL_NAME]: createPythonTool(sandbox, null, scope) };
    instructions += PYTHON_NOTE + `\n\n${CODE_EXECUTION_INSTRUCTIONS().trim()}`;
  }
  const agent = new ToolLoopAgent({
    id: actor.id,
    model: getModel({ kind: "chat", id: `${user}__${chatId}`, owner: user, label: name }),
    instructions: `${instructions}${contextBlock(pageContext)}\n\n<tool_server_notes>\n${mcp.serverInstructions.map((x) => x.instructions).join("\n")}\n</tool_server_notes>`,
    tools,
    stopWhen: isStepCount(30),
    maxOutputTokens: 32_000,
    providerOptions: anthropicOptions(persona === "advisor" ? "medium" : "low"),
  });
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    revokeRunToken(token);
    await mcp.close();
    if (sandbox) await sandbox.stop().catch(() => {});
  };
  // Safety net if the stream is abandoned.
  setTimeout(close, 30 * 60 * 1000).unref?.();
  return { agent, close, persona };
}

/** Sandbox session id of a copilot chat (one working directory per user and chat). */
export const copilotSandboxId = (user: string, chatId: string) => `copilot_${user}_${chatId}`.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 100);
