import "server-only";
import { z } from "zod";
import { assertDocumentAccess, isAdmin, requireAdmin, resolveInvestorId } from "../access";
import { triggerPrecheck } from "../ai-triggers";
import { audit } from "../audit";
import { investorName } from "../common";
import { db, nowIso } from "../db";
import {
  applyGpKycDecision,
  attachKycDocuments,
  createAccount,
  documentStatus,
  ensureOnboardingSpecs,
  evaluation,
  expiringKyc,
  kycDocRow,
  loadAccount,
  onboardingView,
  pipelineRow,
  removeKycDocument,
  requestKycChanges,
  respondToChangeRequest,
  saveStep,
  submitOnboarding,
} from "../onboarding";
import { applySuggestions, classifyFiles, compactRead, dismissSuggestions, extractKycFields, prefillView, resumePrefillJobs, saveAgentSuggestions, startPrefill } from "../onboarding-prefill";
import { def, zAccountId, zInvestorId, zLimit } from "../registry";
import type { KycDocType, PrecheckBrief } from "../types";
import { PortalError, type Ctx } from "../util";
import { DOCUMENT_KINDS, STEP_SPECS, WORKFLOW_LABELS, describeWhen, fieldSchemaJson, stepSpec, visibleFields } from "../workflows/index";

/**
 * AREA B — Onboarding & KYC tools. The account-setup workflows (ROYC, iSquared AUT) as data-driven steps
 * (workflows/*), the onboarding service (onboarding.ts) and the AI prefill from KYC documents (onboarding-prefill.ts).
 * Every tool goes through loadAccount → assertAccountAccess, so investors only ever reach their own accounts.
 */

const KYC_TYPES = ["passport", "national_id", "drivers_license", "proof_of_address", "bank_statement", "certificate_of_incorporation", "register_extract", "shareholder_register", "articles_of_association", "authorised_signatory_list", "trust_deed", "foundation_charter", "w8ben", "w8bene", "w9", "tax_residency_certificate", "source_of_wealth_evidence", "other"] as const;
const zKycType = z.enum(KYC_TYPES);

function account(ctx: Ctx, id: string) {
  const a = loadAccount(ctx, id);
  resumePrefillJobs();
  return a;
}

// =====================================================================
// Reads
// =====================================================================

def({
  name: "get_onboarding",
  title: "Get onboarding",
  category: "Accounts & onboarding",
  effect: "read",
  description:
    "The onboarding of an investment account: workflow (royc / isquared-aut), the step sequence with each step's completeness (missing required fields, validation issues, change requests), nextStepId (where Continue goes), all answers (stepData), KYC document requirements with status (missing / provided / expired / outdated), prefill suggestions, change requests, the GP status of the KYC package and whether it can be submitted. Advisors also see the pre-check brief and risk rating.",
  input: z.object({ accountId: zAccountId }),
  handler: (ctx, i) => {
    const a = account(ctx, i.accountId);
    const v = onboardingView(ctx, a);
    return { ...v, links: { investor: `/accounts/${a.id}/onboarding/${v.evaluation.nextStepId}`, admin: `/admin/accounts/${a.id}`, prefill: `/accounts/${a.id}/prefill` } };
  },
});

def({
  name: "get_onboarding_step_schema",
  title: "Get onboarding step schema",
  category: "Accounts & onboarding",
  effect: "read",
  description:
    "Field definitions of onboarding steps — key, label, type, required, options, visibility conditions — so answers can be saved with save_onboarding_step or suggested with save_prefill_suggestions. Pass accountId (its workflow and path) and optionally stepId; or workflowKey for the full catalogue.",
  input: z.object({ accountId: zAccountId.optional(), workflowKey: z.enum(["royc", "isquared-aut"]).optional(), stepId: z.string().optional() }),
  handler: (ctx, i) => {
    const a = i.accountId ? account(ctx, i.accountId) : undefined;
    const wf = a?.workflowKey ?? i.workflowKey ?? "royc";
    const ids = i.stepId ? [i.stepId] : a ? evaluation(a).sequence : Object.keys(STEP_SPECS[wf]);
    return {
      workflowKey: wf,
      workflow: WORKFLOW_LABELS[wf].name,
      steps: ids.map((id) => {
        const s = stepSpec(wf, id);
        if (!s) throw new PortalError(`Unknown step ${id} in the ${wf} workflow`);
        const values = a?.onboarding.stepData[id] ?? {};
        const visible = a ? new Set(visibleFields(s, values, { workflowKey: wf, accountType: a.accountType, entityType: a.entityType }).map((f) => f.key)) : null;
        return {
          id: s.id,
          title: s.title,
          description: s.description,
          group: s.group,
          documents: (s.documents ?? []).map((k) => DOCUMENT_KINDS[k]?.label ?? k),
          fields: s.fields.map((f) => ({ ...fieldSchemaJson(f), showWhen: describeWhen(f.when), visibleNow: visible ? visible.has(f.key) : undefined })),
        };
      }),
    };
  },
});

def({
  name: "list_onboarding_pipeline",
  title: "Onboarding pipeline",
  category: "Accounts & onboarding",
  effect: "read",
  audience: "admin",
  description:
    "Every onboarding by stage (not_started, in_progress, changes_requested, with_gp, approved, closed): completion, next step, days stalled since the last update, missing required documents, prefill status, pre-check status (attention findings, screening hits), GP status. Filter by column, workflow or minimum days stalled; approved/closed are left out unless asked for.",
  input: z.object({
    column: z.enum(["not_started", "in_progress", "changes_requested", "with_gp", "approved", "closed"]).optional(),
    workflowKey: z.enum(["royc", "isquared-aut"]).optional(),
    stalledDays: z.number().int().min(0).optional(),
    includeApproved: z.boolean().optional().describe("Include approved and closed accounts (default false unless column says so)"),
    investorId: z.string().optional(),
    limit: zLimit,
  }),
  handler: (ctx, i) => {
    ensureOnboardingSpecs();
    const rows = db()
      .accounts.filter((a) => (!i.workflowKey || a.workflowKey === i.workflowKey) && (!i.investorId || a.investorId === i.investorId))
      .map(pipelineRow)
      .filter((r) => (i.column ? r.column === i.column : i.includeApproved || (r.column !== "approved" && r.column !== "closed")) && (i.stalledDays === undefined || r.daysStalled >= i.stalledDays))
      .sort((x, y) => y.daysStalled - x.daysStalled);
    const counts = db().accounts.map(pipelineRow).reduce<Record<string, number>>((m, r) => ((m[r.column] = (m[r.column] ?? 0) + 1), m), {});
    return { counts, rows: rows.slice(0, i.limit ?? 300) };
  },
});

def({
  name: "list_expiring_kyc",
  title: "Expiring KYC",
  category: "Accounts & onboarding",
  effect: "read",
  description: "Approved accounts whose KYC expires, and KYC documents (passports, IDs, W-forms) that expire, within the given number of days (default 90; expired ones included). Investors see their own.",
  input: z.object({ days: z.number().int().min(1).max(1095).optional() }),
  handler: (ctx, i) => {
    ensureOnboardingSpecs();
    return expiringKyc(ctx, i.days ?? 90);
  },
});

// =====================================================================
// Accounts and answers
// =====================================================================

def({
  name: "add_investment_account",
  title: "Open an investment account",
  category: "Accounts & onboarding",
  effect: "draft",
  description:
    "Open a new investment account for an investor and start its onboarding: accountType individual / joint / entity (entityType company, trust, foundation, partnership, pension_fund, government_body, financial_intermediary, other) and the GP's workflow (royc: Luxembourg feeder funds — default; isquared-aut: Australian unit trusts). Returns the account and the first step to fill in. Investors open accounts for themselves.",
  input: z.object({
    investorId: zInvestorId.optional(),
    accountType: z.enum(["individual", "joint", "entity"]),
    entityType: z.enum(["company", "trust", "foundation", "partnership", "pension_fund", "government_body", "financial_intermediary", "other"]).optional(),
    workflowKey: z.enum(["royc", "isquared-aut"]).optional(),
    name: z.string().max(160).optional().describe("Account / entity name (defaults to the investor's name)"),
    currency: z.enum(["EUR", "USD", "GBP", "CHF", "SEK", "DKK", "NOK"]).optional(),
  }),
  handler: (ctx, i) => {
    const investorId = resolveInvestorId(ctx, i.investorId)!;
    const a = createAccount(ctx, { ...i, investorId });
    const ev = evaluation(a);
    return { accountId: a.id, number: a.number, name: a.name, status: a.status, workflowKey: a.workflowKey, sequence: ev.sequence, nextStepId: ev.nextStepId, link: `/accounts/${a.id}/onboarding/${ev.nextStepId}`, adminLink: `/admin/accounts/${a.id}/onboarding/${ev.nextStepId}` };
  },
});

def({
  name: "save_onboarding_step",
  title: "Save onboarding step",
  category: "Accounts & onboarding",
  effect: "draft",
  description:
    "Save answers for one onboarding step (field keys from get_onboarding_step_schema). Values are merged over what is saved (null clears a field; replace=true replaces the step). The step becomes complete when its answers validate; otherwise they are kept as a draft and the missing fields / issues are returned. Changing the account-type step changes the path. Advisors save on the investor's behalf (shown in the investor's feed).",
  input: z.object({
    accountId: zAccountId,
    stepId: z.string().describe("Step id, e.g. individual-account-holder-details"),
    values: z.record(z.string(), z.unknown()).describe("fieldKey → value (lists as arrays of objects, yes/no as booleans, countries as ISO codes)"),
    replace: z.boolean().optional(),
    draft: z.boolean().optional().describe("Save without marking the step complete"),
  }),
  handler: (ctx, i) => {
    const a = account(ctx, i.accountId);
    const r = saveStep(ctx, a, i.stepId, i.values as Record<string, unknown>, { replace: i.replace, markComplete: !i.draft });
    return { ...r, account: a.number, link: `/accounts/${a.id}/onboarding/${r.nextStepId}` };
  },
});

def({
  name: "submit_onboarding",
  title: "Submit onboarding to the GP",
  category: "Accounts & onboarding",
  effect: "commit",
  description:
    "Submit a completed onboarding (every step complete, declarations confirmed) to the GP for KYC review: the account becomes submitted, open change requests are resolved, a kyc_package goes to the GP (GpExchange) and the advisors are notified; the KYC Pre-check agent then runs. Missing required documents are reported but do not block. Resubmits after a change request.",
  input: z.object({ accountId: zAccountId, note: z.string().max(1000).optional().describe("Note to the reviewer (e.g. what changed after a change request)") }),
  describe: (i, ctx) => {
    const a = loadAccount(ctx, i.accountId);
    return { title: `Submit the onboarding of ${a.name} (${a.number}) to the GP`, summary: `Sends the KYC package of ${a.number} (${a.accountType}${a.entityType ? `, ${a.entityType.replace(/_/g, " ")}` : ""}) to ${WORKFLOW_LABELS[a.workflowKey].gp} for review.${i.note ? ` Note: ${i.note}` : ""}`, investorId: a.investorId };
  },
  handler: (ctx, i) => submitOnboarding(ctx, account(ctx, i.accountId), i.note),
  after: (ctx, _i, r) => {
    const id = (r as { accountId?: string })?.accountId;
    if (id) return triggerPrecheck(ctx, id);
  },
});

// =====================================================================
// KYC documents
// =====================================================================

def({
  name: "attach_kyc_documents",
  title: "Add KYC documents",
  category: "Accounts & onboarding",
  effect: "draft",
  description:
    "Attach uploaded files (POST /api/files first → file ids) to an account as KYC documents, for a document requirement (identity, proof_of_address, bank_statement, tax_form, source_of_wealth, shareholder_register, ubo_identity, incorporation, constitution, trust_instrument, signatory_list, aml_letter, accountant_certificate, structure_chart — see get_onboarding documents.requirements) or with an explicit kycType. Optional expiry (ID documents) and document date. Investors attach only files they uploaded.",
  input: z.object({
    accountId: zAccountId,
    fileIds: z.array(z.string()).min(1).max(20),
    requirement: z.string().optional(),
    kycType: zKycType.optional(),
    expiresAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Issue / statement date (proof of address must be within 90 days)"),
    title: z.string().max(200).optional(),
  }),
  handler: (ctx, i) => {
    const a = account(ctx, i.accountId);
    const docs = attachKycDocuments(ctx, a, i);
    return { account: a.number, documents: docs.map(kycDocRow), requirements: documentStatus(ctx, a).requirements.map((r) => ({ kind: r.kind, label: r.label, status: r.status })) };
  },
});

def({
  name: "remove_kyc_document",
  title: "Remove KYC document",
  category: "Accounts & onboarding",
  effect: "draft",
  description: "Remove a KYC document from an account (investors: only documents they uploaded, before the onboarding is submitted). Pending prefill suggestions from it are dropped.",
  input: z.object({ accountId: zAccountId, documentId: z.string() }),
  handler: (ctx, i) => removeKycDocument(ctx, account(ctx, i.accountId), i.documentId),
});

def({
  name: "classify_kyc_files",
  title: "Classify KYC files",
  category: "Accounts & onboarding",
  effect: "read",
  description: "Detect the document type of uploaded files (passport, proof of address, register extract, shareholder register, W-8BEN-E, trust deed …) from their name and text layer, before they are attached and read for prefill. Investors classify only files they uploaded.",
  input: z.object({ fileIds: z.array(z.string()).min(1).max(20) }),
  handler: (ctx, i) => classifyFiles(ctx, i.fileIds),
});

// =====================================================================
// Prefill
// =====================================================================

def({
  name: "start_prefill",
  title: "Prefill onboarding from documents",
  category: "Accounts & onboarding",
  effect: "draft",
  description:
    "Read KYC documents to prefill an account's onboarding: attaches uploaded files (fileIds, optional types per file id) and/or re-reads documents already on the account (documentIds), then reads each with a cited read in the background. When done, the facts become suggestions per step field (value, exact quote, highlighted source, verification); the Onboarding Prefill agent follows up. Poll get_prefill.",
  input: z.object({
    accountId: zAccountId,
    fileIds: z.array(z.string()).max(12).optional(),
    types: z.record(z.string(), zKycType).optional().describe("fileId → kycType (from classify_kyc_files, corrected by the user)"),
    documentIds: z.array(z.string()).max(12).optional(),
  }),
  handler: (ctx, i) => startPrefill(ctx, account(ctx, i.accountId), { fileIds: i.fileIds, types: i.types as Record<string, KycDocType> | undefined, documentIds: i.documentIds }),
});

def({
  name: "get_prefill",
  title: "Get prefill suggestions",
  category: "Accounts & onboarding",
  effect: "read",
  description: "Prefill status of an account (queued / reading / ready / failed / applied), the documents read with their processing state, and every suggestion: step, field, suggested value, current answer, conflict, source document, exact quote, verification and status (suggested / applied / dismissed).",
  input: z.object({ accountId: zAccountId }),
  handler: (ctx, i) => prefillView(ctx, account(ctx, i.accountId)),
});

def({
  name: "extract_kyc_fields",
  title: "Extract KYC facts from a document",
  category: "Accounts & onboarding",
  effect: "read",
  description:
    "Cited read of one KYC document (passport, ID, proof of address, bank statement, register extract, shareholder register, articles, signatory list, trust deed, W-8BEN / W-8BEN-E / W-9, source-of-wealth evidence): each fact with its exact quote, page and verification against the PDF text, plus the persons named (directors, signatories, shareholders with %, settlor, trustees, beneficiaries). Cached per document; the first read of a document takes 20–60 s.",
  input: z.object({ documentId: z.string() }),
  handler: async (ctx, i) => {
    ensureOnboardingSpecs();
    const doc = assertDocumentAccess(ctx, i.documentId);
    if (doc.category !== "kyc" && !doc.kycType) throw new PortalError(`Document ${doc.id} is not a KYC document — use read_document`);
    return compactRead(doc, await extractKycFields(ctx, doc));
  },
});

def({
  name: "save_prefill_suggestions",
  title: "Save prefill suggestions",
  category: "Accounts & onboarding",
  effect: "draft",
  description:
    "Suggest onboarding answers from documents: one entry per field as 'stepId.field' with the value (typed as in get_onboarding_step_schema), the source document id and the exact quote. Quotes are checked against the document text. Suggestions never change answers — the investor or advisor applies them. A field that is already answered differently is shown as a conflict.",
  input: z.object({
    accountId: zAccountId,
    suggestions: z
      .array(z.object({ field: z.string().describe("stepId.field, e.g. individual-account-holder-details.dateOfBirth"), value: z.unknown(), sourceDocId: z.string(), quote: z.string().min(1).max(600) }))
      .min(1)
      .max(80),
  }),
  handler: (ctx, i) => saveAgentSuggestions(ctx, account(ctx, i.accountId), i.suggestions as { field: string; value: unknown; sourceDocId: string; quote: string }[]),
});

def({
  name: "apply_prefill_suggestions",
  title: "Apply prefill suggestions",
  category: "Accounts & onboarding",
  effect: "draft",
  description: "Apply suggested answers to the onboarding: the given keys ('stepId.field', conflicts included when named), or every pending suggestion for a still-empty field. A person applying them also completes steps that now validate; an agent only fills them in for review.",
  input: z.object({ accountId: zAccountId, keys: z.array(z.string()).optional(), overwrite: z.boolean().optional().describe("Without keys: also overwrite answered fields") }),
  handler: (ctx, i) => applySuggestions(ctx, account(ctx, i.accountId), i.keys, { overwrite: i.overwrite }),
});

def({
  name: "dismiss_prefill_suggestion",
  title: "Dismiss prefill suggestion",
  category: "Accounts & onboarding",
  effect: "draft",
  description: "Dismiss one or more suggested answers ('stepId.field') so they are no longer offered.",
  input: z.object({ accountId: zAccountId, key: z.string().optional(), keys: z.array(z.string()).optional() }),
  handler: (ctx, i) => {
    const keys = [...(i.keys ?? []), ...(i.key ? [i.key] : [])];
    if (!keys.length) throw new PortalError("Pass key or keys");
    return dismissSuggestions(ctx, account(ctx, i.accountId), keys);
  },
});

// =====================================================================
// Review: change requests, GP decision, pre-check, risk
// =====================================================================

def({
  name: "request_kyc_changes",
  title: "Request KYC changes",
  category: "Accounts & onboarding",
  effect: "commit",
  audience: "admin",
  description:
    "Ask the investor to change their onboarding: a message, optionally naming the steps or fields concerned ('stepId' or 'stepId.field'). The account becomes changes_requested, the investor is emailed and notified with a link to the first named step; Continue in the wizard goes there.",
  input: z.object({ accountId: zAccountId, message: z.string().min(5).max(2000), fields: z.array(z.string()).max(20).optional() }),
  describe: (i, ctx) => {
    const a = loadAccount(ctx, i.accountId);
    return { title: `Request KYC changes from ${investorName(a.investorId)} (${a.number})`, summary: i.message.slice(0, 280), investorId: a.investorId };
  },
  handler: (ctx, i) => requestKycChanges(ctx, account(ctx, i.accountId), i.message, i.fields),
});

def({
  name: "respond_to_change_request",
  title: "Respond to a change request",
  category: "Accounts & onboarding",
  effect: "draft",
  description: "Answer an open change request with a note (what was changed or uploaded) and mark it resolved. Then resubmit with submit_onboarding. Defaults to the latest open request.",
  input: z.object({ accountId: zAccountId, note: z.string().min(2).max(2000), changeRequestId: z.string().optional() }),
  handler: (ctx, i) => respondToChangeRequest(ctx, account(ctx, i.accountId), i.note, i.changeRequestId),
});

def({
  name: "simulate_gp_kyc_decision",
  title: "GP simulator: KYC decision",
  category: "GP exchange",
  effect: "draft",
  audience: "admin",
  description:
    "Play the GP's KYC review of a submitted onboarding (demo): acknowledge; approve (account approved, KYC valid for 2 years or until the earliest ID document expires, investor active, remittance account recorded as verified, investor notified); request_changes (message + optional fields, as a GP change request); or reject.",
  input: z.object({ accountId: zAccountId, decision: z.enum(["acknowledge", "approve", "request_changes", "reject"]), message: z.string().max(2000).optional(), fields: z.array(z.string()).max(20).optional() }),
  handler: (ctx, i) => {
    if (i.decision === "request_changes" && !i.message?.trim()) throw new PortalError("A change request needs a message for the investor");
    return applyGpKycDecision(ctx, account(ctx, i.accountId), i.decision, i.message, i.fields);
  },
});

const zFinding = z.object({
  id: z.string().optional(),
  level: z.enum(["attention", "consistent", "info"]),
  category: z.enum(["completeness", "consistency", "expiry", "ubo", "pep", "sanctions", "tax", "other"]),
  title: z.string().max(200),
  detail: z.string().max(2000),
  citations: z.array(z.object({ documentId: z.string().optional(), field: z.string().optional(), quote: z.string().max(600) })).max(10).optional(),
});

def({
  name: "save_precheck_brief",
  title: "Save KYC pre-check brief",
  category: "Accounts & onboarding",
  effect: "draft",
  audience: "admin",
  description: "Write the KYC pre-check brief onto an account (advisor-only; replaces the previous brief): summary, findings (level attention / consistent / info, category, title, detail, citations to documents or 'stepId.field' answers) and sanctions/PEP screening results.",
  input: z.object({
    accountId: zAccountId,
    summary: z.string().min(10).max(3000),
    findings: z.array(zFinding).max(40),
    screening: z.array(z.object({ name: z.string(), result: z.enum(["clear", "possible_match", "match"]), list: z.string().optional(), note: z.string().optional() })).max(40).optional(),
  }),
  handler: (ctx, i) => {
    const a = account(ctx, i.accountId);
    const prev = a.onboarding.precheck;
    const brief: PrecheckBrief = { at: nowIso(), by: ctx.actor, runId: ctx.actor.runId, summary: i.summary, findings: i.findings.map((f, n) => ({ ...f, id: f.id ?? `f${n + 1}` })), screening: i.screening };
    a.onboarding.precheck = brief;
    const attention = brief.findings.filter((f) => f.level === "attention").length;
    audit(ctx, "onboarding.precheck_saved", "account", a.id, a.investorId, `KYC pre-check brief for ${a.number}: ${attention} attention point${attention === 1 ? "" : "s"}${prev ? " (updated)" : ""}`, undefined, { feed: false, href: `/admin/accounts/${a.id}?tab=review` });
    return { account: a.number, attention, findings: brief.findings.length, screening: brief.screening?.length ?? 0, link: `/admin/accounts/${a.id}?tab=review` };
  },
});

def({
  name: "get_precheck_brief",
  title: "Get KYC pre-check brief",
  category: "Accounts & onboarding",
  effect: "read",
  audience: "admin",
  description: "The latest KYC pre-check brief of an account (summary, findings with citations, screening), or null.",
  input: z.object({ accountId: zAccountId }),
  handler: (ctx, i) => {
    const a = account(ctx, i.accountId);
    return { account: a.number, status: a.status, submittedAt: a.onboarding.submittedAt, brief: a.onboarding.precheck ?? null };
  },
});

def({
  name: "set_account_risk_rating",
  title: "Set account risk rating",
  category: "Accounts & onboarding",
  effect: "draft",
  audience: "admin",
  description: "Set the internal AML risk rating of an account (low / medium / high) with a reason. Advisor-only; never shown to the investor.",
  input: z.object({ accountId: zAccountId, rating: z.enum(["low", "medium", "high"]), reason: z.string().max(1000).optional() }),
  handler: (ctx, i) => {
    requireAdmin(ctx);
    const a = account(ctx, i.accountId);
    const before = a.riskRating;
    a.riskRating = i.rating;
    audit(ctx, "account.risk_rating", "account", a.id, a.investorId, `Risk rating of ${a.number} set to ${i.rating}${i.reason ? `: ${i.reason}` : ""}`, [{ field: "riskRating", from: (before ?? null) as never, to: i.rating }], { feed: false });
    return { account: a.number, riskRating: a.riskRating, admin: isAdmin(ctx) };
  },
});
