# Nordhavn Investor Portal

An AI-native proof of concept of the **ROYC investor and admin portal** for one distribution partner: **Nordhavn Private Bank** (fictional). Two personas sign in to the same app:

- **Advisors** (relationship managers at Nordhavn) use the admin portal (`/admin`). They see every investor of the installation and can act for any of them.
- **Investors** (Nordhavn's clients) use the investor portal (`/`). They see only their own investment accounts, holdings, documents and onboarding.

The features come from `../vault-repo` (`apps/web-investor-portal`: the `investor.$accountId.*` and `admin._app.*` routes, the client-api backend, and the `royc` / `isquared-aut` account-setup and subscription workflows). The platform (stack, UI kit, tool registry, agents, copilot, MCP, approvals, sign-in, Python sandbox, cited PDF reads) is copied from `../fund-operations-poc`. The GP side (ROYC fund operations) is simulated in-process.

Every capability is a **tool** in one registry (123 tools: 62 read, 46 draft, 15 commit). The UI, the copilots, the in-app agents and external MCP clients all call the same tools, **always through the caller's access scope**: an investor, an investor's copilot or an investor's API key can only ever reach that investor's data.

When an agent or API client calls a commit tool, the tool does not run: the request waits in **Approvals** until an advisor approves it (maker-checker). When the caller is investor-scoped (the Investor Copilot), it becomes a **confirmation card** that the investor (or their advisor, on their behalf) confirms under **Confirmations**. When a person confirms or approves such a request, event automations (Subscription Check, Inbox Triage) run as if the person had acted. People act directly, except where **four-eyes** is on in Settings: by default `send_communication` needs a second advisor (the seed has a Kestrel V mailing drafted by Jonas Berg waiting for Mette's approval).

- **Stack:** Next.js 16 · TypeScript · Tailwind v4 · Vercel AI SDK 7 (`ToolLoopAgent`) · `@ai-sdk/mcp` · `claude-sonnet-5-5`
- **Storage:** JSON files in `./data`, held in memory with atomic write-through. One Node process only.

## Run it

```bash
npm install
npm run dev                      # http://localhost:3300 → sign-in page
npm run user -- add <name> [--role admin|investor] [--investor <investorId>] [--name "Display Name"]
```

The model key is read from `ANTHROPIC_API_KEY`, or from `./claude.key` if that variable is not set.

Demo data is seeded on first start (deterministic; dates are relative to the moment of seeding). **Settings → Demo data → Reset** rebuilds it; `npm run reset` and a restart do the same from the shell. Both keep logins, API keys, settings and Copilot chats.

The Python sandbox (Portfolio Analyst agent, Advisor Copilot) needs Docker and the image `fund-accounting-sandbox:1` (`npm run sandbox:build`; built on first use if missing).

### Demo logins

| Login | Password | Role | Who |
| --- | --- | --- | --- |
| `advisor` | `advisor-demo-2026` | admin | Mette Kjær, Nordhavn advisor (RM of Erik) |
| `advisor2` | `advisor-demo-2026` | admin | Jonas Berg (RM of Sofia), for maker-checker between two people |
| `investor` | `investor-demo-2026` | investor | Erik Lindqvist: individual, holding-company and joint accounts, six funds, an onboarding in progress, a subscription to sign |
| `investor2` | `investor-demo-2026` | investor | Sofia Andersen: one account with KYC changes requested, a draft Aurora subscription |

Advisors land on `/admin`, investors on `/`. Investors are redirected away from `/admin/*` and get 403 on admin-only APIs.

## What's in it

**Investor portal** (side menu: pages, confirmations and notifications, search, user menu with the account switcher)

| Area | What it does |
| --- | --- |
| Home | Greeting, portfolio value (approx. EUR plus per-currency chips), value vs paid-in chart, next actions (capital calls, signatures, onboarding, KYC expiry, confirmations, unread messages and documents), proposals, capital calls due. AI: **portfolio insight card** and quick questions |
| Portfolio | Overview with allocation charts, investment cards per holding, cash flows. Holding detail: NAV/value chart, transactions, documents, metrics (TVPI, DPI, IRR, total return), redemption requests for evergreen funds. AI: **Explain** on holdings, calls and documents |
| Opportunities | Fund catalogue, proposals from the advisor (accept / decline / comment), my subscriptions. Fund detail: overview, key terms, fees, performance (evergreen), data room, FAQ. AI: **Ask about this fund**, **Is this suitable for me?** (factual, non-advice) |
| Subscription wizard | `/opportunities/[id]/invest`, steps per GP workflow: royc (details incl. source of funds and bank account → summary → signature) and isquared-aut (professional screening, share class, source of funds, bank account, fund documents, summary, signature). Simulated typed-name e-signature; signing creates the signed agreement PDF, submits to the GP and starts the **Subscription Check** agent. Advisors can prepare a subscription and send it to the investor to sign |
| Onboarding (KYC) | `/accounts/new` → `/accounts/[id]/prefill` → `/accounts/[id]/onboarding/[step]`: completeness-driven rail, conditional steps and zod validation from the vault-repo workflow specs, per-account-type document requirements, change requests from the GP, summary and submit. AI: **Fill in with AI** — upload passports, proof of address, W-8BEN(-E), register extracts…; each document is classified and read with citations, and every suggestion shows its quote and highlighted source, with conflicts against saved answers |
| Documents · Messages · Notifications | Document library with unread filter, upload and AI plain-language summaries; secure messages with the advisors (attachments); the bell |
| Settings | Profile, investment accounts (details, bank accounts, documents, access sharing), add an account, **connect your own AI assistant** (a personal, investor-scoped MCP key) |
| Confirmations · Assistant | Binding actions the Investor Copilot prepared, waiting for confirmation; the full-page copilot with chat history |

**Admin portal** (sidebar)

| Area | What it does |
| --- | --- |
| Dashboard | KPIs (AUM, investors, onboarding funnel, capital calls due, approvals, agent activity), needs-attention list. AI: **today's briefing** card, Copilot ask box |
| Investors | List with filters; profile with tabs Overview / Accounts / Portfolio / Onboarding / Documents / Messages / Proposals / Activity. Actions: **Enter investor portal** (impersonation with a sticky banner; everything is audited "by Mette on behalf of Erik"), message, reminder, invite member, edit. AI: **summary card**, **Prepare review**, **Suggest opportunities**, **Draft reminder** |
| Accounts · Onboarding | All investment accounts; account review with KYC summary, onboarding answers (editable for the investor), prefill, documents, activity, change requests, risk rating, GP decision. Pipeline board/table with days stalled, prefill and pre-check status. AI: **pre-check brief** with findings and citations, **Run KYC pre-check**, **Draft reminder** |
| Invites | By status; invite one; bulk invite (paste, CSV or .xlsx → review with dedupe → draft batch → send). AI: **Personalise with AI**. Public `/invite/<token>`: set a password, create the investor login, land in onboarding |
| Holdings · Subscriptions · Capital activity | All holdings by fund; subscriptions with detail and "cancel unsigned" (reason shown to the investor); upcoming / overdue calls, distributions, reminders, mark paid. AI: **Liquidity check** |
| Opportunities · Proposals | GP catalogue with interest per fund (holders, open subscriptions, proposals, mentions); proposals list, editor and send. AI: **Find suitable investors**, **Draft with AI** |
| Messages · Communications · Outbox · Notifications | Advisor inbox with assignee and AI triage/draft flags, reply; bulk communications with live recipient preview and optional email; the simulated emails investors receive. AI: **Triage inbox**, **Draft reply**, **Draft communication** |
| AI & admin | Copilot, Agents (editable, versioned, grouped by topic, triggers), Runs (filters, full logs with the AI conversation), Approvals, Audit (SHA-256 hash chain), Settings (MCP keys, approval policy, automations, tool catalog, **GP simulator**, users, demo reset) |

**GP simulator** (Settings → GP simulator, tool `simulate_gp_response`): play ROYC — approve KYC / request changes / reject, accept a subscription (creates the holding; closed-end funds get the first capital call with a generated notice, evergreen funds units), confirm payments and redemptions, issue a capital call or distribution, publish a quarterly report. Every step creates PDFs, notifications and simulated emails for the holders.

### AI

| Feature | How it works |
| --- | --- |
| **Investor Copilot** ("Ask Nordhavn AI") | Floating button + `/assistant`. Investor-scoped tools only; reads documents; knows the current page ("explain this"); non-advice disclaimer naming the advisor. Binding actions (sign, send a message, request a redemption…) become confirmation cards |
| **Advisor Copilot** | Floating button + `/admin/copilot`. All tools, all investors, page context, Python sandbox for analysis and charts. Commit actions become approval cards |
| Onboarding Prefill (event: documents uploaded) | Cited read of each KYC document, verified against the PDF text layer; suggestions per step with quote and conflicts |
| KYC Pre-check (event: onboarding submitted) | Completeness, document/answer consistency, expiry, UBO sums, PEP, simulated sanctions screening; writes the pre-check brief onto the account |
| Onboarding Chaser | Stalled onboardings, unanswered change requests, expiring KYC; one personalised reminder per investor in their language (sending waits for approval) |
| Invite Assistant (event: invite accepted; manual lists) | Prospect lists → deduplicated invite drafts with personalised welcome messages |
| Capital Call Liquidity Watch | Upcoming calls vs distributions, liquidity needs and payment history; drafts reminders |
| Investor Communications | Bulk communication drafts for filtered investors |
| Document Explainer (event: document published) | Plain-language summary on every new notice, report or confirmation |
| Client Review / Meeting Prep | Review brief saved as a pinned note and an internal PDF |
| Opportunity Matcher | Suitability ranking and proposal drafts with rationale |
| Inbox Triage (event: investor message) | Intent and priority, a draft reply for the advisor (never shown to the investor) |
| Subscription Check (event: subscription signed) | Eligibility, minimums, source of funds, concentration and liquidity; advisor note |
| Advisor Briefing · Investor Snapshot · Portfolio Insight | The cached AI summary cards on the dashboard, the investor page and the investor home |
| Portfolio Analyst | Python in a Docker sandbox (no network) over dataset exports; charts and Excel |
| **External MCP** (`/api/mcp`) | Scoped by the API key owner's role. An investor's key gives a royc-mcp-style investor MCP (`search_investment_accounts`, `list_investments`, `list_investment_documents`, `get_document_link`…) |

Investor-side runs are visible to the investor only as results (briefs, suggestions, confirmation cards); full run logs are admin-only.

## Demo script

1. **Advisor** (`advisor`): Dashboard → the briefing card. Open **Erik Lindqvist** → summary card, **Prepare review**, **Suggest opportunities**. Click **Enter investor portal** and look around as Erik; **Exit to admin**.
2. **Investor** (`investor`): Home → "Sign your subscription to Northwind II" → complete the wizard and sign. The Subscription Check agent writes an advisor note (see `/admin/runs`).
3. **Advisor**: Settings → **GP simulator** → Accept Erik's Northwind subscription. Erik now has the holding, a first capital call and a notice with an AI summary.
4. **Investor**: ask **Ask Nordhavn AI** "What is my unfunded commitment?" and "Send Mette a message that I signed" → confirm the card under Confirmations.
5. **Onboarding**: as Erik, open the joint account (NH-1001-03) and its prefill; or upload PDFs from `samples/kyc/` on a new account. As advisor, Agents → KYC Pre-check → the starters for NH-1035-01 (Havblik Partners K/S: UBOs sum to 85%, possible sanctions match) and NH-1036-01 (Astrid Lund: expired passport).
6. **Invites**: Invites → Bulk invite → "Use sample rows" → create and send. Open the link from the Outbox in a private window and accept it: the new investor lands in onboarding and the Invite Assistant runs.
7. **Agents**: `/admin/agents` → Onboarding Chaser → approve its reminders in `/admin/approvals`; the investor gets a notification. A second reminder of the same kind for the same investor is refused while one waits for approval, and sending one directly withdraws the waiting request.
8. **Maker-checker**: as `advisor` (Mette), Approvals → approve Jonas Berg's Kestrel V mailing. As Erik, Settings → Accounts → Access → invite someone: the advisor gets a task and sends the invitation from the account's **Access & bank** tab.
9. **Isolation**: sign in as `investor2` and try Erik's links (`/portfolio/hld_s0001`, `/settings/accounts/acc_lindqvist_ind`): "not found". Ask the copilot about Erik: it refuses.
10. **MCP**: as an investor, Settings → "Connect your own AI assistant" → create a key, then
   `claude mcp add --transport http nordhavn http://localhost:3300/api/mcp --header "Authorization: Bearer <key>"`

## What is mocked or simplified

- **The GP is simulated** (GP simulator, `gp_exchanges` collection); no connection to `../fund-operations-poc`.
- **E-signatures** are a typed name that must match the signatory; **emails** go to the Outbox; notifications are in-app.
- **Money**: holdings keep their own currency; cross-currency totals use a fixed indicative FX rate to EUR. For evergreen funds "commitment" means total subscribed (initial plus top-ups).
- **Sanctions/PEP screening** uses a small simulated list.
- **Left out:** advisor groups (every advisor administers every investor), side letters and transfers beyond display, real KYC providers, legacy `.xls` files in bulk invite.
- **Fictitious data.** Funds, managers, the bank and investors are made up.

## Deployment (AWS, side by side with Fund Accounting and Fund Operations)

`scripts/aws.sh` deploys this app onto **the same EC2 instance as fund-accounting-poc**. It never creates or deletes AWS resources and never touches `/home/ubuntu/fund-accounting` or `/home/ubuntu/fund-operations`.

```bash
AWS_PROFILE=apex-test scripts/aws.sh deploy      # sync, npm ci, build with BASE_PATH, systemd + Caddy route, health check
AWS_PROFILE=apex-test scripts/aws.sh user add advisor --role admin
AWS_PROFILE=apex-test scripts/aws.sh status
scripts/aws.sh rollback | caddy | logs | ssh | backup | remove
```

- **Layout:** `/home/ubuntu/investor-portal` (plus `.next-release`, `.previous`, `.rollback` during deploys), systemd unit `investor-portal` on `127.0.0.1:3130` (fund-accounting 3110, fund-operations 3120). `data/`, `claude.key` and `.env` are kept across releases.
- **Route:** `https://<domain>/apps/investor-portal`, written to `/etc/caddy/conf.d/investor-portal.caddy`; the deploy makes sure fund-accounting's site block imports `conf.d/*.caddy` and never edits other snippets.
- **Sandbox:** shares the image `fund-accounting-sandbox:1`; containers are labelled `investor-portal.sandbox=1`.
- **Settings:** `IP_INSTANCE_NAME`, `IP_HOST_KEY`, `IP_DOMAIN`, `IP_BASE_PATH`, `IP_PORT`.
