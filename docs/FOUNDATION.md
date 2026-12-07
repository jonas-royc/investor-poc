# Foundation — how to build on the Nordhavn Investor Portal

The brief is `docs/SPEC.md`. This document is the contract between the four area agents that build on the
foundation in parallel. Read it fully before you change anything. **Stay inside your files** (ownership map below);
when you need something from another area, call its tools by the names in the TOOL NAME CONTRACT — never reach into
its modules.

- Stack: Next.js 16 App Router (`src/proxy.ts`, not middleware), React 19, Tailwind v4, AI SDK v7 (`ToolLoopAgent`),
  MCP loopback server, zod 4, pdf-lib. Next 16 has breaking changes — check `node_modules/next/dist/docs/`.
- Data: one in-memory JSON store (`src/lib/portal/db.ts`), persisted atomically to `$INVESTOR_PORTAL_DATA_DIR/db/*.json`
  (default `data/`). Seeded deterministically on first start (`src/lib/portal/seed.ts` + `seeds/*.ts`).
- Every capability is a **tool** in one registry (`src/lib/portal/registry.ts`). The UI (`/api/tools/<name>`), the
  copilots, in-app agents and external MCP clients all call the same tools, always through the actor's access scope.

## 1. Ownership map

| Area | Owns (write) | Routes |
|---|---|---|
| **Foundation** (frozen; ask before changing) | `src/lib/portal/{types,db,util,access,audit,integrity,common,registry,tools,datasets,workflows,agents-seed,agents-sync}.ts`, `src/lib/portal/tools/platform.ts`, `src/lib/{users,session,copilot*,runner,automations,mcp*,model,…}.ts`, `src/proxy.ts`, `src/components/{portal,InvestorShell,Sidebar,ui,ops,CopilotChat,Composer}.tsx`, layouts, `src/app/api/{me,login,logout,view-as,tools,overview,files,keys,settings,demo,copilot,runs,agents,mcp,open}` | — |
| **A — Investor portal** | `src/lib/portal/tools/investor.ts`, `src/lib/portal/agents/investor.ts`, `src/app/(investor)/**` except onboarding/prefill/accounts/new/assistant, new `src/components/investor/**` | `/`, `/portfolio`, `/portfolio/[holdingId]`, `/opportunities`, `/opportunities/[id]`, `/opportunities/[id]/invest`, `/documents`, `/messages`, `/notifications`, `/settings`, `/settings/accounts/[accountId]`, `/confirmations` |
| **B — Onboarding & KYC** | `src/lib/portal/tools/onboarding.ts`, `src/lib/portal/agents/onboarding.ts`, `src/lib/portal/workflows.ts` (step schemas — B may extend), `src/lib/portal/documents/**` (cited reads), `src/app/(investor)/accounts/**`, `src/app/admin/{accounts,onboarding}/**`, new `src/components/onboarding/**` | `/accounts/new`, `/accounts/[accountId]/onboarding/[stepId]`, `/accounts/[accountId]/prefill`, `/admin/accounts`, `/admin/accounts/[id]`, `/admin/onboarding` |
| **C — Admin portal** | `src/lib/portal/tools/admin.ts`, `src/lib/portal/agents/admin.ts`, `src/app/admin/**` except accounts/onboarding and the platform pages, `src/app/invite/**`, new `src/app/api/invite/**`, new `src/components/admin/**` | `/admin`, `/admin/investors[/id]`, `/admin/invites`, `/admin/holdings`, `/admin/subscriptions[/id]`, `/admin/capital-activity`, `/admin/opportunities[/id]`, `/admin/proposals[/id]`, `/admin/messages`, `/admin/communications`, `/admin/outbox`, `/admin/notifications`, `/invite/[token]` |
| **D — AI agents, copilots & inline AI** | `src/lib/portal/tools/ai.ts`, `src/lib/portal/agents/ai.ts`, `src/lib/copilot.ts` (instructions, page context), `src/components/CopilotChat.tsx` (cards), `src/app/(investor)/assistant/**`, `src/app/admin/{copilot,agents,runs}/**`, new `src/components/ai/**` (inline AI widgets other areas embed) | `/assistant`, `/admin/copilot`, `/admin/agents`, `/admin/runs` |

Shared pages still owned by the foundation: `/admin/approvals`, `/admin/audit`, `/admin/settings`, `/login`.
Every route in SPEC §9 is implemented (the build-time placeholders are all replaced; `PlaceholderPage` in `src/components/portal.tsx` is unused).

Rules: add fields to `types.ts` only as **optional** fields, and say so in your final summary (the foundation owner
merges). Don't edit another area's tools module; if you need a core tool to do more, re-`def()` it with the same name
in your own module (later module wins — order in `tools.ts`: platform, investor, onboarding, admin, ai) and keep the
input backward compatible.

## 2. Demo logins and personas

| Login | Password | Role | Who |
|---|---|---|---|
| `advisor` | `advisor-demo-2026` | admin | Mette Kjær (RM of Erik) |
| `advisor2` | `advisor-demo-2026` | admin | Jonas Berg (RM of Sofia) |
| `investor` | `investor-demo-2026` | investor | Erik Lindqvist `inv_lindqvist` (NH-1001) |
| `investor2` | `investor-demo-2026` | investor | Sofia Andersen `inv_andersen` (NH-1002) |

Logins live in `data/users.json` (`role`, `investorId`, `name`). `npm run user -- add <name> --role investor --investor inv_x --name "…"`.
The proxy creates the demo logins when no users exist; the seed adds missing ones.

**Routing.** Investors land on `/`, admins on `/admin`. `src/proxy.ts` redirects investors away from `/admin/*` and
403s them on admin-only APIs (`/api/agents`, `/api/ai-log`, `/api/sandbox`, `/api/settings`, `/api/demo`,
`/api/view-as`, `/api/runs` list/cancel/files). Admins only see the investor portal while **viewing as** an
investor (`POST /api/view-as {investorId}` sets cookie `ip_view_as`; `DELETE` stops; audited as
`impersonation.enter/leave`). The actor and scope stay the admin's; investor pages show that investor and every
action is recorded "on behalf of".

### Demo world (seed)
~45 investors (DK/SE/NO/DE/CH/GB, persons + organisations), ~49 accounts across every status (stalled
onboardings, change requests, submitted with planted pre-check issues: an expired passport, UBOs summing to 85%; a
PEP), 8 opportunities (`opp_helix8`, `opp_northwind2`, `opp_aurora`, `opp_copper3`, `opp_meridian`, `opp_fjordline`,
`opp_kestrel5` upcoming, `opp_boreal`), ~79 holdings with 3–5 years of calls/distributions (fund-level `eventId`s) or
monthly NAV, ~22 capital calls due in the next 30 days, 1 overdue call, ~200 generated PDFs (notices, quarterly
reports, statements, tax vouchers, KYC docs, data rooms), subscriptions in every status, 2 redemptions, invites in
every status, threads, proposals, communications, notifications (both audiences), outbox, GP exchanges, notes.

Erik: `acc_lindqvist_ind` NH-1001-01 (Helix VIII, Northwind II, Aurora D, Meridian), `acc_lindqvist_ab` NH-1001-02
Lindqvist Holding AB (Copperline III USD, Boreal), `acc_lindqvist_joint` NH-1001-03 joint with Karin, onboarding
~35% with passport + proof of address uploaded (prefill demo; `onboarding.prefill` not yet run). Northwind call due in
12 days (unread notice), Helix call paid 4 days ago, `sub_lindqvist_nw` (Northwind from the AB, prepared by Mette,
awaiting signature), proposal `prp_lindqvist_income` (AI-generated, viewed), thread `thr_lindqvist_nwcall` waiting on
advisor, pinned annual review note. Sofia: `acc_andersen_ind` changes requested (old proof of address, missing TIN),
draft Aurora subscription `sub_andersen_aurora`, message from Jonas. Ids are deterministic (`*_s0001` form for
generated rows); `npm run reset` + restart (or Settings → Demo data → Reset) rebuilds it.

## 3. Access scope (SPEC §5) — the one rule

`scopeFor(actor)` → `{kind:"admin"}` | `{kind:"investor", investorId}` (src/lib/portal/access.ts). People: their
role. Agents/copilots/API keys: the role of the user in `actor.onBehalfOf`. System actors: admin.

In every handler that touches investor data use the helpers — they throw `"… not found"` (never revealing that
another investor's record exists):

```ts
const investorId = resolveInvestorId(ctx, i.investorId);      // investors pinned to themselves; admins must pass one
const acc = assertAccountAccess(ctx, i.accountId);            // id or number (NH-1001-01)
assertHoldingAccess / assertSubscriptionAccess / assertRedemptionAccess / assertProposalAccess / assertThreadAccess
assertDocumentAccess(ctx, docId); canSeeDocument(ctx, doc)   // visibleToInvestor + ownership; data rooms public
filterByScope(ctx, items)                                     // list tools (items carry investorId)
requireAdmin(ctx)                                             // inside "user"-audience tools only admins may use
```

Investor-facing data must never include admin-only fields (precheck briefs, risk rating, internal notes, draft
messages with `draft: true`, documents with `visibleToInvestor: false`).

## 4. How to add a tool

In your area module (`src/lib/portal/tools/<area>.ts`):

```ts
import "server-only";
import { z } from "zod";
import { def, zAccountId, zOpportunityId } from "../registry";
import { assertAccountAccess, onBehalfOfInvestor } from "../access";
import { audit, getOpportunity, notifyAdmins } from "../common";
import { db, newId, nowIso } from "../db";
import { fmtMoney, PortalError } from "../util";

def({
  name: "create_subscription_draft",            // MUST match the TOOL NAME CONTRACT
  title: "Start a subscription",
  category: "Subscriptions",
  effect: "draft",                              // read | draft | commit
  // audience: "all" (default) | "admin" | "user"
  description: "Start a subscription … (agents read this — say what it does, inputs, and who may call it)",
  input: z.object({ accountId: zAccountId, opportunityId: zOpportunityId, amount: z.number().positive().optional() }),
  describe: (i, ctx) => ({ title: "…", summary: "…", investorId: assertAccountAccess(ctx, i.accountId).investorId }), // required for commit
  handler: (ctx, i) => {
    const acc = assertAccountAccess(ctx, i.accountId);
    // … mutate db() …
    audit(ctx, "subscription.create", "subscription", sub.id, acc.investorId, `Started a subscription to …`, undefined, { href: `/opportunities/…` });
    return sub;                                  // JSON-serialisable; becomes the API / MCP result
  },
  after: async (ctx, i, result) => { /* optional: startAutomation(...) */ },
});
```

- **Effects.** `read`: no side effects (GET allowed). `draft`: working items. `commit`: external/irreversible (sign,
  submit, send). Commit tools called by agents/API clients/copilots become **approval requests** (policy "approval",
  default) — or, when the caller is investor-scoped (Investor Copilot), **confirmation cards** the investor confirms
  under `/confirmations` (`investorConfirmable`). People act directly unless four-eyes is on. `describe()` is
  REQUIRED for commit tools and must throw on bad ids.
- **Handlers are transactional** for sync code: throw `PortalError("…")` and every change is rolled back. `executeTool`
  persists after non-read tools.
- **Audit** with `audit(ctx, action, entity, entityId, investorId, summary, changes?, {feed?, href?, at?})`. Pass the
  investorId: when an advisor (or an agent for one) acts, it's marked `onBehalfOfInvestor` and the investor's feed reads
  "Mette Kjær (your advisor) … on your behalf". `feed:false` for internal events.
- **Notify/email**: `notifyAdmins(type, title, href)`, `notifyInvestor(investorId, type, title, href)`,
  `sendToInvestor(ctx, investorId, {subject, body, kind, link, notify})` (simulated email → Outbox).
- **Holdings**: after adding paid transactions call `recomputeHolding(h)`.
- **Files/PDFs**: `POST /api/files` (multipart `files`) → file ids; create `PortalDocument`s in your tool. Generate PDFs
  with `renderPdf(blocks)` + `storeFile` (see `seeds/pdf.ts`). Cited reads: `src/lib/portal/documents/cited-pdf-read.ts`.
- **Agent datasets** for the Python sandbox: `src/lib/portal/datasets.ts`.
- Names: snake_case verbs; ids `newId("sub")`; money `fmtMoney(n, ccy)` ("EUR 25,000").

## 5. Agents and event triggers

Agent definitions live in `src/lib/portal/agents/<area>.ts` (`AGENT_SEEDS` merges them; synced into the store on
start — edits made in the UI are kept). Fields: `id`, `name`, `description`, `instructions`, `tools` (allow-list — may
name tools that don't exist yet; missing ones are skipped), `trigger: {kind:"manual"} | {kind:"event", event}`,
`codeExecution?`, `datasets?`.

Events (`AgentEvent` in `src/lib/types.ts`): `prefill_documents_uploaded`, `onboarding_submitted`,
`document_published`, `message_received`, `invite_accepted`, `subscription_submitted`. Start one from a tool's
`after` hook:

```ts
import { startAutomation } from "@/lib/automations";
after: (ctx, i, r) => startAutomation({
  setting: "precheckOnSubmit",            // Settings → Automations switch
  agentId: "kyc-precheck",
  task: `Pre-check account ${acc.id} (${acc.number}) …`,
  actor: ctx.actor,                       // agents never trigger automations (loop guard)
  trigger: { kind: "onboarding_submitted", refId: acc.id, label: acc.number },
  runAs: "system",                        // advisor-side work → admin scope; omit to run as the person (investor scope)
  investorId: acc.investorId,
}),
```

Seeded agents: `onboarding-prefill` (event), `kyc-precheck` (event), `onboarding-chaser` (B); `invite-assistant`,
`investor-communications`, `liquidity-watch` (C); `document-explainer` (event, A/D); `client-review`,
`opportunity-matcher`, `inbox-triage` (event), `portfolio-analyst` (Python sandbox) (D). Investors may follow runs
started for them: `GET /api/runs/<id>` and `/stream` check `run.investorId`.

## 6. UI kit cheat-sheet

- Shells: `src/app/(investor)/layout.tsx` → `InvestorShell` (side menu like vault-repo's investor side navigation:
  Confirmations/Notifications actions, search, pages, Ask AI, user menu with the account switcher; a rail below 1280px,
  a top bar + drawer below 768px; impersonation banner, floating Copilot); `src/app/admin/layout.tsx` → `Sidebar`
  (SPEC §9 items, badges from `/api/overview`) + floating Copilot. Both menus share `src/components/nav.tsx`. Both wrap `PortalProvider`.
- `usePortalContext()` (`@/components/portal`): `{ me, isAdmin, isImpersonating, investorId, investorName, accountId,
  setAccountId, viewAs(id), stopViewAs() }`. **In investor pages always pass `investorId` from it to tools** (needed when
  an admin views as an investor; investors are pinned server-side anyway). `accountId` is the user menu's account switcher
  (undefined = all accounts).
- `useCopilotContext({ holdingId, label: "Holding: Aurora …" })` — tell the Copilot what's on screen ("explain this").
- Data: `useTool<T>(name, input, {interval})` (GET, polling), `callTool<T>(name, input)` → `{ok, data} | {ok:false, error}`
  (`data.pendingApproval` when it became an approval/confirmation), `usePolling(url)`, `useAction()`.
- Layout: `Page`, `PageHeader`, `Card`, `SectionTitle`, `EmptyState`, `Spinner`, `Button`, `LinkButton`, `Markdown`
  (`@/components/ui`).
- Data display (`@/components/ops`): `DataTable` (sortable), `Tabs`/`useTab`, `Segmented`, `useParam`, `Stat`, `KV`,
  `Pill`, `StatusPill` (knows portal statuses), `ActorChip`, `ApprovalCard` (`investorView` for confirmations),
  `Field`/`Input`/`Select`/`Textarea`, `Modal`, `Alert`, `BarList`, `Progress`, `InvestorSelect`, `OpportunitySelect`,
  formatters `money(n, ccy, {compact})`, `pct`, `mult`, `fdate`.
- Documents: `src/components/documents/{DocumentPane,UploadFilesModal,checks}.tsx` (viewer with citations), files at
  `/api/files/<fileId>` (scoped).
- Agent output links: `/open/<id>` redirects any entity id to the right page for the viewer's portal.
- Look: ROYC CDS tokens in `src/app/globals.css` (gray/primary scales, `text-ink`, `text-muted`, `bg-subtle`, `border-line`, `accent`).

## 7. Running concurrently (one dev server per area)

Never touch port 3200. The foundation server is 3300. Each area uses its own build dir and data dir:

```bash
NEXT_DIST_DIR=.next-a INVESTOR_PORTAL_DATA_DIR=data-a npx next dev --port 3301   # A
NEXT_DIST_DIR=.next-b INVESTOR_PORTAL_DATA_DIR=data-b npx next dev --port 3302   # B
NEXT_DIST_DIR=.next-c INVESTOR_PORTAL_DATA_DIR=data-c npx next dev --port 3303   # C
NEXT_DIST_DIR=.next-d INVESTOR_PORTAL_DATA_DIR=data-d npx next dev --port 3304   # D
```

A fresh data dir seeds itself and gets the demo logins. Reset: stop the server, `INVESTOR_PORTAL_DATA_DIR=data-a npm run reset`, start.
`npm run typecheck` must pass before you finish. Stop your servers when done.

## 8. curl recipes

```bash
B=http://localhost:3301
# cookie session
curl -s -c inv.jar -X POST $B/api/login -H 'content-type: application/json' -d '{"username":"investor","password":"investor-demo-2026"}'
curl -s -b inv.jar $B/api/me
# Basic auth works everywhere too
curl -s -u advisor:advisor-demo-2026 $B/api/me
# read tool (GET, input as JSON) / any tool (POST body = input)
curl -s -b inv.jar "$B/api/tools/list_holdings"
curl -s -u advisor:advisor-demo-2026 "$B/api/tools/get_account?input=$(python3 -c 'import json,urllib.parse;print(urllib.parse.quote(json.dumps({"accountId":"NH-1001-01"})))')"
curl -s -u advisor:advisor-demo-2026 -X POST $B/api/tools/mark_notifications -H 'content-type: application/json' -d '{}'
# scope check: investor2 must get 404 "… not found"
curl -s -u investor2:investor-demo-2026 "$B/api/tools/get_account?input=%7B%22accountId%22%3A%22acc_lindqvist_ind%22%7D"
# tool catalog visible to the caller
curl -s -b inv.jar $B/api/tools | head -c 500
# view as (admin)
curl -s -c adv.jar -b adv.jar -X POST $B/api/view-as -H 'content-type: application/json' -d '{"investorId":"inv_lindqvist"}'
# copilot (UI message stream; header x-copilot-persona)
curl -s -D - -b inv.jar -X POST $B/api/copilot -H 'content-type: application/json' \
  -d '{"chatId":"chat_test1","context":{"path":"/portfolio"},"messages":[{"id":"m1","role":"user","parts":[{"type":"text","text":"What is my unfunded commitment?"}]}]}'
```

Tool errors: 400 (validation / business rule), 403 (admin-only tool or API for an investor), 404 ("… not found").

## 9. TOOL NAME CONTRACT

Implemented by the foundation (`tools/platform.ts`): `get_my_context`, `list_investors`, `get_investor`,
`list_accounts` (stalledDays), `get_account`, `list_opportunities`, `get_opportunity`, `list_holdings`, `get_holding`,
`list_transactions` (upcomingDays), `list_subscriptions`, `list_documents`, `read_document`, `mark_document_read`,
`list_approvals`, `decide_approval`, `list_notifications`, `mark_notifications`, `get_activity_feed`,
`get_audit_trail` (admin), `verify_audit_integrity` (admin), `list_agents`, `start_agent_run`, `get_agent_run`
(admin), `record_impersonation` (user, admin-only).

Each area implements exactly these names (effect in brackets; c = commit with `describe()`):

**A — Investor portal** (`tools/investor.ts`): `get_portfolio_summary` [read], `get_cash_flows` [read],
`create_subscription_draft` [draft], `update_subscription` [draft], `get_subscription` [read], `sign_subscription` [c;
signs + submits to GP, creates GpExchange, triggers `subscription_submitted`], `cancel_subscription` [c],
`create_redemption_draft` [draft], `submit_redemption` [c], `cancel_redemption` [draft], `list_redemptions` [read],
`upload_document` [draft], `list_message_threads` [read], `get_message_thread` [read], `send_message` [c; investor →
advisors triggers `message_received`; advisors may reply too], `mark_thread_read` [draft], `respond_to_proposal`
[draft; accept/decline/comment], `update_investor_profile` [draft], `update_bank_account` [draft],
`share_account_access` [c].

**B — Onboarding & KYC** (`tools/onboarding.ts`): `get_onboarding` [read; sequence, completeness, missing fields],
`get_onboarding_step_schema` [read], `save_onboarding_step` [draft; keeps `kycSummary` in sync],
`submit_onboarding` [c; GpExchange kyc_package, triggers `onboarding_submitted` with `runAs:"system"`],
`add_investment_account` [draft], `attach_kyc_documents` [draft], `start_prefill` [draft; triggers
`prefill_documents_uploaded`], `get_prefill` [read], `extract_kyc_fields` [read; cited read of a KYC document],
`save_prefill_suggestions` [draft], `apply_prefill_suggestions` [draft], `dismiss_prefill_suggestion` [draft],
`request_kyc_changes` [c, admin], `respond_to_change_request` [draft], `save_precheck_brief` [draft, admin],
`get_precheck_brief` [read, admin], `set_account_risk_rating` [draft, admin], `list_onboarding_pipeline` [read,
admin], `list_expiring_kyc` [read, admin].

**C — Admin portal** (`tools/admin.ts`, mostly audience admin): `get_admin_dashboard` [read], `create_investor`
[draft], `update_investor` [draft], `create_invite` [draft], `update_invite` [draft], `bulk_invite_parse` [read],
`list_invites` [read], `send_invites` [c], `revoke_invite` [draft], `send_invite_reminder` [c], public
`/api/invite/[token]` (GET details, POST accept → creates login with role investor + investorId, triggers
`invite_accepted`), `create_proposal` [draft], `update_proposal` [draft], `send_proposal` [c], `list_proposals`
[read, all — investors see theirs], `get_proposal` [read, all], `save_communication_draft` [draft],
`preview_recipients` [read], `list_communications` [read], `send_communication` [c], `list_outbox` [read],
`send_investor_reminder` [c], `assign_thread` [draft], GP simulator: `simulate_gp_response` [draft; approve KYC /
request changes / accept subscription → holding + first call], `issue_capital_call` [draft], `issue_distribution`
[draft], `publish_quarterly_report` [draft; triggers `document_published`], `list_gp_exchanges` [read].

**D — AI** (`tools/ai.ts`): `save_investor_note` [draft, admin], `list_investor_notes` [read, admin],
`save_investor_review` [draft, admin], `save_investor_ai_summary` [draft, admin; sets `investor.aiSummary`],
`screen_names` [read, admin; simulated sanctions/PEP], `save_document_summary` [draft; sets `document.aiSummary`],
`save_thread_triage` [draft, admin], `draft_message_reply` [draft, admin; `Message.draft: true`],
`explain_suitability` [read], `match_opportunities` [read], `get_liquidity_overview` [read].

If you need a tool that is not on the list, add it in your own module with a clearly area-specific name and mention
it in your final summary.

**D — additional tools** (`tools/ai.ts`, added by Area D): `get_investor_360` [read, all — everything about one
investor in one call; advisor-only fields stripped for investors], `get_ai_summary` [read; cached AI card text for
kind investor | document | dashboard | portfolio], `find_stalled_onboardings` [read, admin; chase list per investor],
royc-mcp-style investor tools [read, all]: `search_investment_accounts`, `list_investments`,
`list_investment_documents`, `get_document_link` (15-minute public link `/api/ai/dl/<token>`).
Note: `match_opportunities` is audience **admin** (a ranking aid for advisors); investors use `explain_suitability`.

**A — additional tools** (`tools/investor.ts`, added by Area A): `get_next_actions` [read, all — the investor's
to-do list (calls, signatures, onboarding, KYC expiry, confirmations, unread messages/documents) plus their
proposals], `mark_documents_read` [draft, audience user; `documentIds` or `all`, optional `investorId`]. Area A
re-defines (same names, extended): `get_holding` (+valueHistory, card, redemptions, documents with read flags),
`list_documents` (+`unreadOnly`, `excludeDataRoom`, `read`/`readByMe`/`aiSummary`/`account` per row),
`list_notifications` / `mark_notifications` (+optional `investorId` so an advisor viewing as an investor sees the
investor's bell). Client-safe shared helpers: `src/lib/portal/investor-shared.ts` (subscription step ids per
workflow, screening options, FX to EUR).

**C — additional tools** (`tools/admin.ts` + `tools/admin-gp.ts`, added by Area C, all audience admin):
`list_inbox_threads` [read; advisor inbox with unread/assignee/triage/AI-draft flags], `get_inbox_thread` [read; incl.
`draft: true` messages], `reply_to_thread` [c; advisor → investor reply or new thread (`investorId` + `subject`), can
publish an AI draft via `draftMessageId`], `get_subscription_detail` [read], `cancel_unsigned_subscription` [c; draft /
awaiting_signature only, reason shown to the investor], `delete_communication_draft` [draft],
`list_opportunity_interest` [read; holders, open subscriptions, proposals and message mentions per opportunity],
`list_portal_users` [read; users.json without hashes], `get_gp_simulator_queue` [read; what the simulated GP can act
on]. `simulate_gp_response` also takes `kind: "redemption" | "payment"` (mark a capital call paid); KYC
`request_changes` delegates to B's `request_kyc_changes`.

**B — additional tools** (`tools/onboarding.ts`, added by Area B): `classify_kyc_files` [read; detect the KYC type
of uploaded files before `start_prefill`], `remove_kyc_document` [draft; detach a KYC document while the onboarding
is editable], `simulate_gp_kyc_decision` [draft, admin; GP KYC decision acknowledge / approve / request_changes /
reject (approve sets KYC expiry, verified bank account, investor active)]. `list_expiring_kyc` is audience all
(investors see their own). `start_prefill` takes `fileIds` + `types` (fileId → kycType) and/or `documentIds`
(re-read KYC documents already on the account). Workflow specs (client-safe): `src/lib/portal/workflows/`.
Invite landing for new investors: `/accounts/new` (welcome mode with `?welcome=1` or when the investor has no
account yet; account type → `/accounts/<id>/prefill?welcome=1`).

## 10. Area D — inline AI widgets, agent triggers, copilot hooks

**Embed AI in your pages** — `import { … } from "@/components/ai"` (all client components):

| Widget | Where | Usage |
|---|---|---|
| `AiSummaryCard` | admin dashboard, admin investor page, investor home, document viewer | `<AiSummaryCard kind="dashboard" />` · `<AiSummaryCard kind="investor" id={inv.id} />` · `<AiSummaryCard kind="portfolio" id={investorId} />` · `<AiSummaryCard kind="document" id={doc.id} compact />` — cached, "Regenerate" starts the writing agent, live status |
| `ExplainButton` | holdings, transactions/calls, documents, accounts, subscriptions, proposals | `<ExplainButton kind="holding" id={h.id} name={h.opportunity} />` (kinds: holding, transaction, capital_call, distribution, document, opportunity, account, subscription, proposal) — opens the Copilot pre-filled with page context |
| `AskAiButton` | anywhere | `<AskAiButton prompt="…" context={{ accountId, label }} />` (no prompt = open with context only) |
| `AskAboutFundButton`, `SuitabilityButton` | opportunity detail (investor + admin) | `<AskAboutFundButton opportunityId={o.id} name={o.name} />` · `<SuitabilityButton opportunityId={o.id} name={o.name} investorId={…} investorName={…} />` (non-advice, uses `explain_suitability`) |
| `PrepareReviewButton`, `SuggestOpportunitiesButton`, `DraftReminderButton` | admin investor page (header actions) | `<PrepareReviewButton investorId={inv.id} investorName={inv.name} />` etc. — advisor-only (render nothing for investors / while viewing as) |
| `RunKycPrecheckButton`, `DraftReminderButton` | admin account page | `<RunKycPrecheckButton accountId={a.id} accountNumber={a.number} investorId={a.investorId} />` |
| `DraftReplyButton` | admin messages thread | `<DraftReplyButton threadId={t.id} subject={t.subject} investorId={t.investorId} onDone={refresh} />` — the draft lands in the thread as a `Message` with `draft: true` (show it to advisors as an editable draft; never to investors) |
| `PersonaliseInviteButton` | admin invites | `<PersonaliseInviteButton inviteId={i.id} name={i.name} />` |
| `AgentRunButton` | any admin page | `<AgentRunButton agentId="…" task="…" investorId={…} label="…" onDone={refresh} />` |
| `ConfirmationsList`, `ConfirmationCard` | investor home (pending only), `/confirmations` | `<ConfirmationsList pendingOnly />` |
| `McpAccessCard` | investor `/settings` (and admin settings) | `<McpAccessCard />` — personal API key for the MCP server, investor-scoped |
| `openCopilot({ prompt, context })` | anywhere | programmatic open of the slide-over |

**Event triggers** — call from your tool's `after` hook (`import { … } from "../ai-triggers"`); each picks the agent,
task wording, settings switch and scope:
`triggerPrefill(ctx, accountId, docIds)` (B: `start_prefill`), `triggerPrecheck(ctx, accountId)` (B:
`submit_onboarding`), `triggerDocumentExplainer(ctx, docIds)` (C: `publish_quarterly_report`, `issue_capital_call`,
`issue_distribution`; A: published statements), `triggerInboxTriage(ctx, threadId)` (A: `send_message` when the
investor writes), `triggerInviteAccepted(ctx, inviteId)` (C: `/api/invite/<token>` accept).
Status: prefill, precheck, inbox triage are wired by A/B; C's GP simulator calls `startAutomation` for document_published
directly; D added the one-line `triggerInviteAccepted` call to `/api/invite/[token]` POST.

**Agents** (all seeded by D; ids are stable): `onboarding-prefill` (event), `kyc-precheck` (event),
`onboarding-chaser`, `invite-assistant` (event invite_accepted + manual lists), `liquidity-watch`,
`investor-communications`, `document-explainer` (event), `client-review`, `opportunity-matcher`, `inbox-triage`
(event), plus `advisor-briefing` / `investor-snapshot` / `portfolio-insight` (behind the AI summary cards) and
`portfolio-analyst` (Python). Area A added `subscription-check`.

**Runs for investors**: `GET /api/runs/<id>` (and `/stream`) return only status + final message to investors, and the
final message only for runs in the investor's own scope; full logs are admin-only. `POST /api/ai/summary {kind,id}`
(both personas, scoped) and `POST /api/ai/run {agentId, task, investorId?}` (advisors) start runs for the widgets.

## 11. Integration notes (after the four areas merged)

- All agent tool allow-lists reference registered tools; every TOOL NAME CONTRACT entry exists (123 tools).
- Admin AI widgets: the admin account review uses `RunKycPrecheckButton` / `DraftReminderButton`; the admin investor
  page summary card runs `investor-snapshot`, plus `DraftReminderButton`; draft invites have `PersonaliseInviteButton`;
  admin messages use C's `AgentButton` with `inbox-triage` (Draft reply with AI).
- `simulate_gp_response` (subscription approve) now hands the confirmation / first call notice to the Document Explainer.
- The admin layout's `PortalProvider` takes `adminPortal`: a lingering `ip_view_as` cookie no longer hides
  advisor-only widgets in `/admin`.
- Seed: evergreen top-ups get their own accepted subscription (`<sub id>_t`), so subscriptions add up to the holding.
- Advisors viewing as an investor may confirm confirmation cards on the investor's behalf (recorded as such).
