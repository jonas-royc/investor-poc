# Investor Portal POC — build spec

This is the shared brief for everyone building this app. Read it fully before you write code.

## 1. What we are building

An **AI-native proof of concept of the ROYC investor and admin portal** for ONE distribution partner (DP):
**Nordhavn Private Bank** (fictional; it is also a channel in `../fund-operations-poc`). The GP side is ROYC
(fund operations run in `../fund-operations-poc`, which is a separate system — we never touch it).

Two personas sign in to the same app:

| Persona | Who | Sees | Portal |
| --- | --- | --- | --- |
| **Admin** | An *advisor* (relationship manager) at Nordhavn | ALL investors of this installation (no advisor groups — every admin administers every investor) | Admin portal (`/admin/...`), sidebar layout |
| **Investor** | A client of Nordhavn | ONLY their own investment accounts, holdings, documents, onboarding | Investor portal (`/` and `/portfolio`, `/opportunities` …), side-menu layout |

Core concepts:
- **Investor** (a client profile / person or family) owns one or more **investment accounts**.
- An **investment account** represents either an **individual** (one natural person, optionally joint) or an
  **entity** (company, trust, foundation, partnership, pension fund…). Investments are always made *in an account*.
- **Onboarding** = account setup (KYC) for an investment account through a GP-specific **workflow**
  (`royc` or `isquared-aut`, ported from vault-repo), then submission to the GP for review.
- **Opportunities** are the funds the GP distributes (closed-end and evergreen/semi-liquid). The investor
  subscribes in an account; the subscription goes to the GP.
- **Holdings** (investments) carry commitment, called, distributed, NAV, unfunded, units and a transaction
  history (capital calls, distributions, subscriptions, redemptions, fees).
- **Admins act on behalf of investors**: they can see everything an investor sees and take any action for them
  (fill in onboarding, upload documents, subscribe, request redemption…). Every such action is audited as
  "by <admin> on behalf of <investor>". The admin can also **"Enter investor portal"** (impersonation, see §6)
  and leave with **Back to admin**.
- **Invites**: admins invite new investors (single or bulk). The invitee gets a (simulated) email with a link
  `/invite/<token>` where they set a password and land in their onboarding.

**The point of the POC is the AI and agentic features** (§8). Everything else exists so the agents have a
realistic world to work in.

## 2. Sources — where to look

- **Platform, tech choices, UI design, agentic architecture: `../fund-operations-poc`** (read its `CLAUDE.md`
  and `README.md`). We **copy** its platform code and adapt it. Never modify anything in `../fund-operations-poc`.
- **Features**: `../vault-repo/apps/web-investor-portal` (investor routes `investor.$accountId.*` and admin routes
  `admin._app.*` — **NOT** `operations.*`) and its backend `../vault-repo/apps/api/apps/client-api`
  (investor, investor-account, portfolio, subscription, workflows, account-setup-prefill, ai-kyc, kyc-pre-check,
  professional-screening, investment, transactions, document, notification, partner…).
  The operations portal and its backend code (`apps/web-operations-portal`, `operations*` folders in client-api,
  fund-operations-poc's `src/lib/ops/*` domain) must **not** be used as a source for this app's domain code.
- **Onboarding workflows**: `../vault-repo/packages/common/src/features/workflows/account-setup/implementations/{royc,isquared-aut}`
  (step ids, step sequences, conditional steps, step schemas) and `.../subscription/implementations/{royc,isquared-aut}`.
- **Feature maps** (behaviour descriptions): `../vault-repo/.claude/skills/verify-local/features/`. Only those for
  the admin/investor portals are relevant: admin-account-access, admin-communication, admin-profiles,
  bulk-invite-investors, cancel-unsigned-subscription, capital-call-reminder, edit-kyc-details,
  expire-incomplete-subscriptions, extract-kyc-from-documents, impersonate-investor, invite-investor,
  investor-portfolio-and-documents, isquared-aut-account-setup, isquared-aut-subscription-signing,
  isquared-professional-screening, legacy-subscription-signing, login-session, manage-data-room-documents
  (investor side), opportunity-assets (investor side), portfolio-investment-cards,
  prefill-account-setup-from-documents, request-kyc-changes (investor side), royc-mcp, royc-subscription-signing,
  side-letters (investor side), transfer-subscription (investor side). Ignore advisor-groups (no advisor scoping here).

## 3. Stack and repo conventions (same as fund-operations-poc)

- Next.js 16 (App Router; read `node_modules/next/dist/docs/` when unsure — this Next has breaking changes),
  TypeScript, Tailwind v4, Vercel AI SDK 7 (`ToolLoopAgent`), `@ai-sdk/mcp`, `@ai-sdk/anthropic`, zod 4,
  lucide-react, react-markdown, pdf-lib, unpdf. Model: `claude-sonnet-5-5` (same as fund-operations-poc's `src/lib/model.ts`).
- Storage: JSON files in `./data`, held in memory, atomic write-through, one Node process.
- Model key: `ANTHROPIC_API_KEY` or `./claude.key` (copied from fund-operations-poc; never print or read its contents).
- Commands: `npm run dev` (**port 3300**), `npm run typecheck`, `npm run build` (never while dev server runs),
  `npm run reset`, `npm run user -- add <name> [--role admin|investor] [--investor <investorId>]`.
- Pages export only `default`. Raw `fetch` URLs need the `BASE` prefix (`src/lib/base.ts`).
- Data dir env var: `INVESTOR_PORTAL_DATA_DIR` (instead of `FUND_OPS_DATA_DIR`). Rename every globalThis cache key
  prefix from `__fo…` to `__ip…`. Cookie name must differ from fund-operations-poc's (e.g. `ip_session`) because
  both apps run on the same domain under different base paths.
- Python sandbox (code-tool): keep it, same image `fund-accounting-sandbox:1`, container label
  `investor-portal.sandbox=1` (each app removes only its own label's leftovers).
- AI SDK v7 rules from fund-operations-poc: no forced tool_choice, no temperature, thinking always on.

## 4. Deployment (same EC2 host as fund-operations-poc, separate folder)

`scripts/aws.sh` adapted from fund-operations-poc's: service `investor-portal`, folder `/home/ubuntu/investor-portal`
(+ `.next-release`, `.previous`, `.rollback`), port **3130** (fund-accounting 3110, fund-operations 3120), base path
`/apps/investor-portal`, Caddy snippet `/etc/caddy/conf.d/investor-portal.caddy` (ensures the `import` line exists
exactly like fund-operations' script does, never edits other snippets), env prefix `IP_` (IP_INSTANCE_NAME, IP_HOST_KEY,
IP_DOMAIN, IP_BASE_PATH, IP_PORT), KEPT_FILES `data claude.key .env`. It must never create/delete AWS resources nor touch
`/home/ubuntu/fund-operations` or `/home/ubuntu/fund-accounting`. `BASE_PATH` is set at build and start time.

## 5. Sign-in, roles and data access scoping (NEW vs fund-operations-poc)

- `data/users.json` records gain `role: "admin" | "investor"` and, for investors, `investorId`. Missing role ⇒ admin
  (backwards compatible). `scripts/users.mjs` gets `--role` and `--investor` flags.
- Seeded demo logins (created by the seed if missing — the seed writes them to users.json):
  - `advisor` / `advisor-demo-2026` — admin (display name "Mette Kjær", Nordhavn advisor)
  - `advisor2` / `advisor-demo-2026` — admin ("Jonas Berg"), needed to show maker-checker between two people
  - `investor` / `investor-demo-2026` — investor "Erik Lindqvist" (has an individual account and an entity account
    "Lindqvist Holding AB", holdings in several funds, one onboarding in progress)
  - `investor2` / `investor-demo-2026` — investor "Sofia Andersen" (one individual account, onboarding changes requested)
- After login: admins go to `/admin`, investors to `/`. Investors hitting `/admin/*` or admin-only APIs get 403/redirect.
- **Access scope** is resolved per actor in ONE place (`src/lib/portal/access.ts`):
  `scopeFor(actor) → { kind: "admin" } | { kind: "investor", investorId }`. An agent / API / copilot actor resolves
  through `onBehalfOf` (the user it acts for). Every tool handler that reads or writes investor data must call the
  helpers `assertInvestorAccess(ctx, investorId)` / `assertAccountAccess(ctx, accountId)` / `visibleInvestorIds(ctx)`.
  Tools also declare `audience: "all" | "admin" | "user"`; `admin` tools are invisible to investor-scoped actors
  (tool list, MCP `tools/list`, agent tool allow-lists, copilot) and rejected by `executeTool`.
- **Acting on behalf**: when an admin calls a tool that acts for an investor, the audit event records
  `actor=<admin>` and `onBehalfOfInvestor=<investorId>`, and the investor's activity feed shows
  "Mette Kjær (your advisor) did X on your behalf".

## 6. Admin "Enter investor portal" (impersonation)

Admin chooses **Enter investor portal** on an investor page → sets an `ip_view_as=<investorId>` cookie → the investor
portal pages render for that investor with a sticky banner "You are viewing the portal as Erik Lindqvist — actions are
recorded as yours on their behalf · Back to admin". While impersonating, the tool scope stays admin (so it works) but
investor pages pass `investorId` from the view-as context. Back to admin clears the cookie.
Implement this as a hook `usePortalContext()` returning `{ investorId, viewer: "investor" | "admin-impersonating" }`
backed by `/api/me` (which returns `{ username, name, role, investorId?, viewAs? }`).

## 7. Domain model (`src/lib/portal/types.ts`, collections in `src/lib/portal/db.ts`)

Keep it simplified but realistic. Ids: `inv_…` investor, `acc_…` account (display number like `NH-1042-01`),
`opp_…` opportunity, `sub_…` subscription, `hld_…` holding, `txn_…`, `doc_…`, `ivt_…` invite, `prp_…` proposal,
`msg_…`/`thr_…`, `apr_…`, `ntf_…`, `aud_…`, `job_…` (document read jobs).

- **Investor**: id, name, type (`person` | `organization` profile), email, phone, country, language, advisor
  (admin username), status (`invited` | `onboarding` | `active` | `inactive`), segment (e.g. "Private Banking",
  "Wealth Management", "Family Office"), riskProfile (`conservative` | `balanced` | `growth` | `aggressive`),
  investmentObjectives (text), liquidityNeeds, investableAssets (EUR, approx.), notes, tags, members (people linked to
  an organization profile, each with access role), createdAt, lastLoginAt, activity[].
- **InvestmentAccount**: id, number, investorId, name (account holder name), accountType (`individual` | `joint` |
  `entity`), entityType (`company` | `trust` | `foundation` | `partnership` | `pension_fund` | `government_body` |
  `financial_intermediary`…), workflowKey (`royc` | `isquared-aut`), currency, status (`draft` | `onboarding` |
  `submitted` | `changes_requested` | `approved` | `rejected` | `inactive`), onboarding: { stepData: Record<stepId, any>,
  completedStepIds, sequence (computed), submittedAt, decidedAt, changeRequests: [{ at, by, message, fields?, resolvedAt?, investorNote? }],
  gpReference?, prefill?: { jobId, status, suggestions: Record<"stepId.field", {value, sourceDocId, quote}> } },
  kycSummary (derived: holder names, tax residencies, PEP, source of wealth, investor category/professional status,
  UBOs with %, controlling persons, bank account), riskRating, bankAccounts[], documents (ids), kycExpiresAt,
  access: [{ username|email, role: owner|viewer|signatory, status: active|pending }], createdAt.
- **Opportunity** (published by the GP): id, name, manager, assetClass (Private Equity, Infrastructure, Private Credit,
  Secondaries, Real Estate…), structure (`closed_end` | `evergreen`), currency, minimumInvestment, status
  (`open` | `upcoming` | `closed`), workflowKey for subscription (`royc` | `isquared-aut`), tagline, overview,
  highlights[], keyTerms[{label,value}], faq[], fees, targetReturn, targetSize, closingDate, shareClasses[{id,name,currency,min,managementFee}],
  navHistory[{date,nav}] (evergreen), documents (data room), riskLevel (1–7 SRI), liquidity description, suitability
  notes (e.g. "professional investors only"). Reuse the five funds' names from fund-operations-poc's seed so the
  story is consistent (Helix Capital Partners VIII Access, Northwind Infrastructure II Access, Aurora Private Credit
  Evergreen, Copperline Growth Equity III Access, Meridian Secondaries Access) plus 2–3 more.
- **Subscription**: id, accountId, investorId, opportunityId, shareClassId, amount, currency, status (`draft` |
  `awaiting_signature` | `signed` | `submitted_to_gp` | `accepted` | `rejected` | `cancelled` | `expired`), steps data
  (investment details, source of funds, bank account, professional screening answers, fund documents acknowledged,
  signatories), signedAt/signedBy, submittedAt, gpStatus, createdBy (who prepared — investor, admin on behalf, agent),
  proposalId?, activity[].
- **Holding** (an admitted investment): id, accountId, investorId, opportunityId, shareClassId, commitment, called,
  distributed, nav, units, unfunded (closed-end), costBasis, currency, inceptionDate, valuationDate, metrics computed
  (TVPI, DPI, RVPI, IRR approximation, total return for evergreen).
- **Transaction**: id, holdingId, accountId, type (`capital_call` | `distribution` | `subscription` | `redemption` |
  `fee` | `equalization`), date, dueDate?, amount, currency, status (`scheduled` | `due` | `paid` | `overdue` | `settled`),
  noticeDocId?, description.
- **RedemptionRequest** (evergreen): id, holdingId, units/amount, status (`draft` | `submitted` | `accepted` | `paid` |
  `cancelled`), requestedAt, dealingDate.
- **Document**: id, title, category (`kyc` | `subscription` | `capital_call_notice` | `distribution_notice` |
  `quarterly_report` | `annual_report` | `account_statement` | `tax` | `data_room` | `side_letter` | `other`),
  investorId?, accountId?, holdingId?, opportunityId?, fileId (bytes in `data/files`), kycType? (passport, national_id,
  proof_of_address, certificate_of_incorporation, register_extract, shareholder_register, trust_deed,
  w8ben, w8bene, bank_statement, source_of_wealth_evidence …), uploadedBy, uploadedAt, readBy[], aiSummary?, expiresAt?.
- **Invite**: id, email, name, investorId, token, status (`draft` | `sent` | `accepted` | `expired` | `revoked`),
  message, sentAt, acceptedAt, expiresAt, invitedBy, batchId? (bulk), personalisedBy? (agent).
- **Proposal**: an advisor's investment proposal to an investor: id, investorId, accountId?, opportunityIds +
  suggested amounts, rationale (markdown), status (`draft` | `sent` | `viewed` | `accepted` | `declined`), createdBy, aiGenerated.
- **MessageThread** / **Message**: secure messages between investor and advisors: id, investorId, subject, messages[{
  id, from (username), fromRole, body, at, attachments? }], status, unreadBy.
- **Communication** (bulk message from admin to chosen investors; platform notification always + optional email,
  like admin-communication): id, subject, body, recipients investorIds, channels, status `draft|sent`, sentAt.
- **Outbox**: simulated emails (invites, reminders, notifications) — to, subject, body, at, kind. Shown in admin
  "Outbox" page so the demo can show what investors receive.
- **GpExchange**: simulated integration with the GP operations portal: every submission (KYC package,
  subscription, redemption) creates an entry {id, kind, refId, payload summary, status `sent|acknowledged|accepted|changes_requested|rejected`,
  sentAt, respondedAt, response}. A demo control (admin Settings → GP simulator, and a tool `simulate_gp_response`)
  lets the demo play the GP: approve KYC, request changes with a message, accept a subscription (creates holding +
  first capital call), issue a capital call / distribution / quarterly report for a fund (creates transactions,
  notices as generated PDFs and notifications for every holder).
- Platform collections copied from fund-operations-poc: agents, runs, approvals, notifications, audit (hash-chained),
  apiKeys, settings, chats, files, jobs.

**Seed** (deterministic, dates relative to seeding time, `npm run reset` + restart re-seeds; "Settings → Demo data →
Reset" too): ~40 investors (mix persons/organizations, DK/SE/NO/DE/CH/GB), ~55 accounts (individual, joint, company,
trust, foundation), onboarding states spread across all statuses (some stuck for weeks, some with change requests,
some with prefill done), 7–8 opportunities, ~70 holdings with realistic transaction histories (3–5 years of calls and
distributions for closed-end; monthly NAV for evergreen), upcoming capital calls in the next 30 days, documents
(generated PDFs via pdf-lib for statements, notices, reports, KYC docs for a few accounts), invites in each status,
a few message threads, proposals, notifications. Erik Lindqvist (`investor` login) gets a rich picture.

## 8. AI and agentic features (THE POINT)

All capabilities are **tools in one registry** (copied pattern: `def()`, effects read/draft/commit, maker-checker
approvals for commit tools when called by agents or API clients, audit). The UI, in-app agents, the copilots and
external MCP clients all call the same tools, **always through the actor's access scope**.

### 8.1 Copilots (chat, triggerable everywhere)
- **Investor Copilot** ("Ask Nordhavn AI"), in the investor portal: floating button + `/assistant` page. Scoped to
  the investor. Answers about their portfolio ("what is my unfunded commitment?", "explain the last capital call",
  "how did Aurora perform this year?"), documents (reads them), onboarding ("what's missing to finish my KYC?"), and
  can *prepare* actions (draft subscription, redemption request, message to advisor, fill onboarding steps). Commit
  actions it requests become **confirmation cards** that the investor (or their advisor) must confirm in
  "Approvals"/"Confirmations".
- **Advisor Copilot** in the admin portal: floating button + `/admin/copilot`. All investors. "Which onboardings
  have been stuck more than 14 days?", "who has a capital call due next week with low liquidity?", "prepare a review
  for Erik Lindqvist", "draft invites for these three prospects". Can run Python (sandbox) for analysis/charts.
- **Context-aware**: copilots receive the current page context (investor, account, holding, document id) so "explain
  this" works. Page-level **"Ask AI" / "Explain"** buttons open the copilot pre-filled.

### 8.2 Agents (admin portal `/admin/agents`, runs at `/admin/runs/[id]`, editable, versioned — platform copied)
Built-in agents (each with least-privilege tool lists and good instructions; triggers manual or event):
1. **Onboarding Prefill** (event `prefill_documents_uploaded`, also manual) — reads uploaded KYC documents
   (passport, proof of address, register extract, shareholder register, W-8BEN(-E), trust deed…) with the **cited read**
   (port `src/lib/ops/documents/{cited-pdf-read,verify-cited-value,jobs,files}.ts` from fund-operations-poc) and fills
   suggestions into the account's onboarding steps (marked "Suggested from your documents", with the source quote).
   Mirrors vault-repo `account-setup-prefill` / `ai-kyc`.
2. **KYC Pre-check** (event `onboarding_submitted`, manual) — before the package goes to the GP: completeness,
   consistency between documents and answers, expiry, UBO sums, PEP signals, sanctions-style name screening
   (simulated list), writes a **pre-check brief** with findings (attention/consistent + citations) onto the account;
   blocks nothing itself. Mirrors vault-repo `kyc-pre-check`.
3. **Onboarding Chaser** (manual / "run daily") — finds stalled onboardings, change requests not answered, expiring
   KYC documents; drafts personalised reminder messages per investor; sending is a commit (approval).
4. **Invite Assistant** — from a list (pasted text, CSV or Excel-like rows) of prospects drafts invites with a
   personalised welcome message, dedupes against existing investors, creates invite drafts; `send_invites` is a commit.
5. **Client Review / Meeting Prep** — portfolio review brief for an investor: allocation, performance, cash flows,
   upcoming calls, liquidity, onboarding gaps, suggested talking points; saved as a note/document on the investor.
6. **Opportunity Matcher (Suitability)** — matches open opportunities to investors by risk profile, investor
   category/professional status, minimums, concentration and existing exposure; creates **proposal drafts** with
   rationale; sending a proposal is a commit.
7. **Capital Call Liquidity Watch** — upcoming capital calls in the next N days per investor, compares with cash /
   distributions, flags risks, drafts reminders (capital-call-reminder).
8. **Investor Communications** — drafts bulk communications for selected investors (filters), sending is commit.
9. **Document Explainer** (event `document_published`) — writes a plain-language summary on each new
   notice/report for the investor ("Your capital call of EUR 25,000 is due on…").
10. **Inbox Triage** — reads investor messages to advisors, classifies intent, drafts replies and proposes actions.

### 8.3 Inline AI (triggerable from pages)
- Investor portal: "Fill in with AI" on onboarding (upload docs → prefill), "Explain" on holdings / transactions /
  documents, AI document summaries, "Ask about this fund" on opportunity pages, "Is this suitable for me?"
  (suitability explanation, clearly marked non-advice).
- Admin portal: AI summary card on investor page ("what changed, what needs attention"), "Prepare review",
  "Draft reminder", "Run KYC pre-check", "Suggest opportunities", "Personalise invite", "Draft reply" on messages.
- Investor-side agent runs are started on behalf of the investor and visible to them only as results (briefs,
  suggestions, confirmation cards); full run logs are admin-only.

### 8.4 External MCP
`/api/mcp` as in fund-operations-poc, scoped by the API key owner's role (an investor's API key gives an investor-scoped
MCP — like vault-repo `royc-mcp`: search_investment_accounts, list_investments, list_investment_documents, …).

## 9. Navigation / pages

**Investor portal** (side menu like vault-repo's investor side navigation: logo, confirmations and notifications, search,
pages, user menu with the account switcher; ROYC CDS look from
fund-operations-poc `globals.css`): Home (greeting, portfolio value, next actions like "Complete onboarding",
"Capital call due", proposals, AI insight card) · Portfolio (overview with allocation charts, investment cards per
holding like portfolio-investment-cards, holding detail, cash flows, transactions) · Opportunities (list, detail with
tabs overview/key terms/documents/FAQ, Invest → subscription wizard) · Documents · Messages · Notifications ·
Settings (profile, investment accounts → details/bank accounts/documents/access, add new account → onboarding) ·
Onboarding wizard `/accounts/[accountId]/onboarding/[stepId]` (completeness-driven rail, step forms, summary,
submit; AI prefill upload at `/accounts/[accountId]/prefill`) · Confirmations (agent-requested actions awaiting the
investor) · Assistant.

**Admin portal** (sidebar like fund-operations-poc `Sidebar.tsx`): Dashboard (KPIs: AUM, investors, onboarding funnel,
capital calls due, approvals waiting, agent activity; "needs attention" list) · Investors (profiles list → profile
detail with tabs Overview/Accounts/Portfolio/Onboarding/Documents/Messages/Activity, actions incl. Enter investor
portal) · Accounts (all investment accounts → account detail with onboarding review, KYC summary, access & sharing,
pre-check brief) · Onboarding (pipeline/kanban by status, stalled, prefill status) · Invites (list, invite one, bulk
invite) · Holdings (all holdings across investors, filters by fund) · Subscriptions (all, cancel unsigned) ·
Capital activity (upcoming calls/distributions) · Opportunities (read-only GP catalogue + interest per opportunity) ·
Proposals · Messages (inbox) · Communications · Outbox · Approvals · Agents · Runs · Copilot · Audit · Settings
(approval policies, API keys, GP simulator, demo reset, users).

## 10. Quality bar

- `npm run typecheck` and `npm run build` pass. The app starts cleanly on a fresh `data/`.
- Every page loads without runtime errors for both personas. Investor never sees another investor's data
  (verify with `investor2`).
- AI features work end-to-end with the real model key (`claude.key`).
- Same visual quality and component kit as fund-operations-poc. Clear empty states. Money formatting with currency.
- README.md and CLAUDE.md describe the app, commands, demo logins, architecture and gotchas (in the same style as
  fund-operations-poc's).
