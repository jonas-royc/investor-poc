# CLAUDE.md

@AGENTS.md

## What this is

Nordhavn Investor Portal is a proof of concept of the ROYC investor and admin portal for one distribution partner (Nordhavn Private Bank). Two personas share one app: **advisors** (role `admin`, `/admin`, see every investor) and **investors** (role `investor`, `/`, see only their own data). The features come from `../vault-repo` (`apps/web-investor-portal` investor and admin routes, client-api, the `royc` / `isquared-aut` workflows) — **never** from the operations portal or `../fund-operations-poc/src/lib/ops` (domain). The platform is copied from `../fund-operations-poc`. The brief is `docs/SPEC.md`; the area contract (tool names, ownership, widgets) is `docs/FOUNDATION.md`. Never modify `../fund-operations-poc` or `../vault-repo`, and never touch a process on port 3200.

## Commands

```bash
npm run dev         # :3300
npm run typecheck
npm run build       # catches Next-specific errors (e.g. extra exports from page files). Don't run it while the dev server runs.
npm run reset       # delete data/db, runs, files…; re-seeded on next start (restart the dev server)
npm run user -- add <name> [--role admin|investor] [--investor <investorId>] [--name "…"]
npm run sandbox:build   # Python sandbox image fund-accounting-sandbox:1
```

Demo logins: `advisor` / `advisor2` (`advisor-demo-2026`), `investor` (Erik Lindqvist, `inv_lindqvist`) and `investor2` (Sofia Andersen, `inv_andersen`) with `investor-demo-2026`. There are no tests. To verify a change: typecheck, then exercise the API as both personas (Basic auth works everywhere):

```bash
curl -s -u advisor:advisor-demo-2026 "localhost:3300/api/tools/get_account?input=%7B%22accountId%22%3A%22NH-1001-01%22%7D"
curl -s -u investor2:investor-demo-2026 "localhost:3300/api/tools/get_account?input=%7B%22accountId%22%3A%22acc_lindqvist_ind%22%7D"   # must be 404 "… not found"
curl -s -u investor:investor-demo-2026 -X POST localhost:3300/api/tools/<tool> -H 'content-type: application/json' -d '{...}'
curl -s -u advisor:advisor-demo-2026 -X POST localhost:3300/api/mcp -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"<tool>","arguments":{}}}'   # API client: commit → approval
curl -s -u advisor:advisor-demo-2026 -X POST localhost:3300/api/demo -H 'content-type: application/json' -d '{"action":"reset","keepAgents":false}'   # rebuild demo data
```

`docs/FOUNDATION.md` §8 has more recipes (cookie login, view-as, copilot stream).

## Architecture

**Access scope — the one rule** (`src/lib/portal/access.ts`): `scopeFor(actor)` → `{kind:"admin"}` | `{kind:"investor", investorId}`. Agents, copilots and API keys resolve through `actor.onBehalfOf`. Every handler that touches investor data uses `resolveInvestorId`, `assertAccountAccess`, `assertHoldingAccess`, `assertSubscriptionAccess`, `assertDocumentAccess`, `filterByScope`… which throw "… not found" (never revealing that another investor's record exists). Tools declare `audience: "all" | "admin" | "user"`; admin tools are invisible to investor-scoped actors everywhere (tool list, MCP `tools/list`, agent allow-lists, copilot) and rejected by `executeTool`. Investor-facing results never include admin-only fields (pre-check briefs, risk rating, notes, `draft: true` messages, documents with `visibleToInvestor: false`).

**Acting on behalf / impersonation:** an advisor acting for an investor is audited with `onBehalfOfInvestor`; the investor's feed reads "Mette Kjær (your advisor) … on your behalf". **Enter investor portal** sets the `ip_view_as` cookie (`POST/DELETE /api/view-as`); the scope stays admin, and investor pages pass `investorId` from `usePortalContext()`.

**Domain** (`src/lib/portal/`):
- `types.ts` (client-safe entities), `db.ts` (collections in `DbState`, `persist()`), `common.ts` (getters, `audit`, `notifyInvestor`/`notifyAdmins`, `sendToInvestor` → Outbox, `recomputeHolding`), `audit.ts` + `integrity.ts` (hash chain), `util.ts`.
- Workflows: `workflows/` (royc and isquared-aut step specs, conditional sequences, zod schemas, document rules per account type; client-safe) and `workflows.ts` (re-exports).
- Services: `onboarding.ts`, `onboarding-prefill.ts`; client-safe investor helpers in `investor-shared.ts`.
- Documents (`documents/`, ported from fund-operations-poc): `files.ts`, `jobs.ts`, `cited-pdf-read.ts`, `verify-cited-value.ts`, `kyc-read.ts` (KYC field extraction with citations), `pdf-render.ts`.
- Seed: `seed.ts` + `seeds/{opportunities,investors,portfolio,engagement,pdf,kit}.ts`. Deterministic; ids `*_s0001` from per-prefix counters; Erik's and Sofia's records have fixed ids (`acc_lindqvist_ind`, `sub_lindqvist_nw`, `prp_lindqvist_income`, `thr_lindqvist_nwcall`…). The audit log is sealed at the end.

**Tool registry:** `registry.ts` holds `def()`, `executeTool` (scope, audience, approval policy for agents/API, confirmation cards for investor-scoped callers, optional four-eyes, transactional rollback) and `decideApproval`. `tools.ts` imports `tools/{platform,investor,onboarding,admin,admin-gp,admin-docs,ai}.ts` in that order — a later module may re-`def()` a tool with the same name (Area A extends `get_holding`, `list_documents`, `list_notifications`, `mark_notifications`). Commit tools need `describe()` (it must throw on bad ids).

**Agents and triggers:** `agents-seed.ts` combines `agents/{onboarding,admin,investor,ai}.ts` (15 built-in agents); `agents-sync.ts` adds new ones and updates unedited ones at startup and on demo reset. Event automations go through `startAutomation()` (`src/lib/automations.ts`) — use the wrappers in `ai-triggers.ts` (`triggerPrefill`, `triggerPrecheck`, `triggerInboxTriage`, `triggerDocumentExplainer`, `triggerInviteAccepted`). Settings keys: `prefillOnUpload`, `precheckOnSubmit`, `explainNewDocuments`, `triageInbox`. Agents never trigger automations (loop guard). `runAs: "system"` runs advisor-side work in admin scope; otherwise the run acts as the person.

**AI platform** (`src/lib`, copied): `runner.ts` (agent runs over loopback MCP with scoped run tokens), `copilot.ts` (Investor vs Advisor persona, instructions, page context), `mcp-server.ts` + `mcp-auth.ts` (API keys scoped by owner role), `code-tool.ts` + `sandbox.ts` (Python; datasets in `portal/datasets.ts`), `ai-log.ts` (every model call in `data/ai-log/<kind>/<id>.jsonl`). `/api/runs/<id>` returns only status + final message to investors.

**UI:**
- Shells: `InvestorShell.tsx` (investor side menu after vault-repo `InvestorAdminPortalNavigationBar`: rail below 1280px, top bar + drawer below 768px; account switcher in the user menu; impersonation banner) and `Sidebar.tsx` (admin menu); shared pieces in `nav.tsx`. Pages that fill the screen use `h-[calc(100dvh-var(--shell-top))]`. Both wrap `PortalProvider` (`usePortalContext()`, `useCopilotContext()`).
- Kit: `ui.tsx` (`useTool`, `callTool`, layout), `ops.tsx` (`DataTable`, `Tabs`, `StatusPill`, `Modal`, `ApprovalCard`, formatters), `documents/` (viewer with citations).
- Area components: `components/{investor,onboarding,admin,ai}/`. Inline AI widgets live in `components/ai` (`AiSummaryCard`, `ExplainButton`, `AskAiButton`, `AskAboutFundButton`, `SuitabilityButton`, `AgentRunButton` presets, `ConfirmationsList`, `McpAccessCard`); admin pages also use `AgentButton` from `components/admin/shared.tsx`.
- ROYC CDS tokens in `globals.css`. Pages export only `default`. Raw `fetch` URLs need the `BASE` prefix. `/open/<id>` redirects any entity id to the right page for the viewer's portal.

## Deployment

`scripts/aws.sh` deploys next to fund-accounting-poc and fund-operations-poc on the same EC2 instance: service `investor-portal` on `127.0.0.1:3130`, folder `/home/ubuntu/investor-portal`, route `/apps/investor-portal` in `/etc/caddy/conf.d/investor-portal.caddy`, env prefix `IP_`, `KEPT_FILES` = `data claude.key .env`. It never creates or deletes AWS resources and never touches the other apps' folders or Caddy snippets. `BASE_PATH` must be set at build and start time. Deploys build in `.next-release`, swap with ~1 s downtime, keep `.previous` for `rollback`.

## Gotchas

- **Scope first.** Any new tool touching investor data must go through the access helpers; verify with `investor2` against Erik's ids (404, no data in the error).
- When you add a tool an agent should use, add it to that agent's `tools` in `agents/<area>.ts`, then restart or reset with `keepAgents:false`. Agent edits made in the UI are kept (only unedited built-ins are updated).
- New state belongs on an entity in `types.ts` (optional fields) plus a collection in `db.ts` (`DbState` and `COLLECTIONS`).
- Never edit or delete audit events; write them with `audit()` and pass the investorId so "on behalf of" works.
- Cookie names are `ip_session` / `ip_view_as`, globalThis caches are `__ip…`: both apps run on one domain under different base paths.
- Several dev servers can share the folder with `NEXT_DIST_DIR=.next-x INVESTOR_PORTAL_DATA_DIR=data-x npx next dev --port 33xx`; delete those dirs afterwards (they are git-ignored). Gotcha: `next dev` with a custom dist dir rewrites `next-env.d.ts` to import `./<dist>/dev/types/routes.d.ts` and adds `<dist>/types` include lines to `tsconfig.json`. After deleting the dir, restore `next-env.d.ts` to `./.next/dev/types/...` and remove those include lines, or typecheck fails.
- Docker on macOS: if `docker build` hangs with no output, the `osxkeychain` credential helper is blocked on a locked keychain. Build once with a `DOCKER_CONFIG` whose `credsStore` points to a no-op helper, or unlock the keychain; the app's own first-use build (15 min timeout) hangs the same way.
- AI SDK v7: no forced tool_choice, no temperature, thinking always on.
- Never print or read `claude.key`.
