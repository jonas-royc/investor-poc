import "server-only";
import { canSeeDocument, isAdmin, assertAccountAccess, assertInvestorAccess, scopeInvestorId } from "./access";
import { audit } from "./audit";
import { activity, getInvestor, investorName, nextAccountNumber, notifyAdmins, notifyInvestor, sendToInvestor, supersedeReminderApprovals } from "./common";
import { db, newId, nowIso, persist, settings } from "./db";
import type { AccountType, Actor, BankAccount, ChangeRequest, Currency, EntityType, GpExchange, InvestmentAccount, KycDocType, PortalDocument, WorkflowKey } from "./types";
import { GP_ACTOR, PortalError, addDays, daysBetween, today, type Ctx } from "./util";
import {
  ACCOUNT_TYPE_STEP_ID,
  COUNTRIES,
  DOCUMENT_KINDS,
  KYC_TYPE_LABELS,
  SOURCES_OF_WEALTH,
  WORKFLOW_LABELS,
  countryCode,
  deriveKycSummary,
  documentRequirements,
  evaluateOnboarding,
  isEmpty,
  isqKind,
  resolveSequence,
  stepSpec,
  validateStepValues,
  type DocumentRequirement,
  type FieldSpec,
  type OnboardingEvaluation,
  type StepSpec,
  type Values,
} from "./workflows/index";

/**
 * AREA B — onboarding service: the account-setup workflows (workflows/*) applied to investment accounts.
 * Saving answers, completeness, the KYC summary, document requirements, submission to the GP (GpExchange
 * kyc_package), change requests, the GP's KYC decision and KYC expiry. Tools in tools/onboarding.ts call these.
 */

export const SPEC_VERSION = 1;
const EDITABLE: InvestmentAccount["status"][] = ["draft", "onboarding", "changes_requested"];
const PAST_ONBOARDING: InvestmentAccount["status"][] = ["submitted", "approved", "changes_requested", "rejected", "inactive"];
export const POA_MAX_AGE_DAYS = 90;
export const KYC_VALIDITY_DAYS = 730;

export const actorUsername = (ctx: Pick<Ctx, "actor">) => (ctx.actor.type === "user" ? ctx.actor.id : (ctx.actor.onBehalfOf ?? ctx.actor.id));
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// =====================================================================
// Legacy seed answers → workflow specs (once per account)
// =====================================================================

const SOW_RULES: [RegExp, string][] = [
  [/sale|sold|exit|divest/i, "proceeds_of_sale"],
  [/inherit|estate|gift/i, "inheritance"],
  [/dividend/i, "dividends"],
  [/salary|employ|bonus|wage|career/i, "employment_income"],
  [/retained|operat|business|company|trading|entrepreneur|ownership/i, "business_activity"],
  [/invest|portfolio|capital gain|securities/i, "investments"],
  [/saving/i, "savings"],
  [/pension|contribution/i, "other"],
];

function mapSources(raw: unknown, allowed: string[]): string[] {
  const texts = (Array.isArray(raw) ? raw : [raw]).filter((x): x is string => typeof x === "string");
  const out = new Set<string>();
  for (const t of texts) {
    if (allowed.includes(t)) {
      out.add(t);
      continue;
    }
    for (const [re, v] of SOW_RULES) if (re.test(t)) out.add(v === "dividends" && !allowed.includes(v) ? "corporate_dividends" : v);
  }
  const list = [...out].filter((v) => allowed.includes(v));
  return list.length ? list : allowed.includes("other") ? ["other"] : [];
}

const optionValues = (step: StepSpec | undefined, key: string) => step?.fields.find((f) => f.key === key)?.options?.map((o) => o.value) ?? [];

const PERSON_ROLE_MAP: Record<string, string> = {
  "managing director": "seniorManagingOfficial",
  ceo: "seniorManagingOfficial",
  director: "seniorManagingOfficial",
  chair: "seniorManagingOfficial",
  "board member": "seniorManagingOfficial",
  "authorised signatory": "controlByOtherMeans",
  trustee: "trustee",
  settlor: "settlor",
  protector: "protector",
  beneficiary: "beneficiary",
};

/** Upgrade one account's seeded answers to the field specs. Returns true when anything changed. */
function migrateAccount(a: InvestmentAccount): boolean {
  const o = a.onboarding;
  const d: Record<string, Values> = structuredClone(o.stepData ?? {});
  const wf = a.workflowKey;
  const entity = a.accountType === "entity";
  const inv = db().investors.find((i) => i.id === a.investorId);
  const spec = (id: string) => stepSpec(wf, id);

  // account type
  d[ACCOUNT_TYPE_STEP_ID] = { ...(d[ACCOUNT_TYPE_STEP_ID] ?? {}), accountType: a.accountType, ...(entity ? { entityType: a.entityType } : {}), name: a.name };
  if (entity && a.entityType === "other" && !d[ACCOUNT_TYPE_STEP_ID].entityTypeDetails) d[ACCOUNT_TYPE_STEP_ID].entityTypeDetails = "Other legal entity";

  // holder
  const h = d["individual-account-holder-details"];
  if (h) {
    const jh = h.jointHolder as Values | undefined;
    if (jh) {
      h.jointHolderName ??= jh.name;
      h.jointHolderDateOfBirth ??= jh.dateOfBirth;
      h.jointHolderNationality ??= jh.nationality;
      delete h.jointHolder;
    }
    h.residenceCountry ??= countryCode(String(h.address ?? "").split(",").pop()) ?? inv?.country ?? h.nationality;
    if (!h.email && inv?.email) h.email = inv.email;
    if (!h.phone && inv?.phone) h.phone = inv.phone;
  }

  // investor category (royc)
  for (const id of ["individual-investor-category", "legal-entity-investor-category"]) {
    const c = d[id];
    if (!c) continue;
    const allowed = optionValues(spec(id), "category");
    if (!allowed.includes(String(c.category))) {
      const legacy = String(c.category ?? "");
      if (legacy === "elective_professional" || legacy === "professional") {
        c.category = "professional-investor-upon-request";
        if (!entity) c.electiveCriteria = ["portfolio", "experience"];
      } else if (legacy === "per_se_professional") c.category = entity ? (a.entityType === "pension_fund" || a.entityType === "financial_intermediary" ? "regulated-financial-entity" : "large-corporate") : "other-institutional-investor";
      else if (legacy === "well_informed" || legacy === "semi_professional" || legacy === "retail") c.category = "well-informed-investor";
      if (!allowed.includes(String(c.category))) c.category = allowed.includes("professional-investor-upon-request") ? "professional-investor-upon-request" : allowed[0];
      if (c.category === "professional-investor-upon-request" && !entity) c.electiveCriteria ??= ["portfolio", "experience"];
    }
    if (c.category === "well-informed-investor") c.acceptsRisks = true;
    delete c.label;
  }

  // PEP
  for (const id of Object.keys(d).filter((k) => k.endsWith("pep-status"))) {
    const p = d[id];
    if (p.isPep === true) {
      p.pepRelation ??= "self";
      p.pepName ??= entity ? a.name : (inv?.name ?? a.name);
      p.pepPosition ??= str(p.details) ?? "Declared politically exposed person";
    }
  }

  // source of wealth
  for (const id of ["individual-source-of-wealth", "legal-entity-source-of-wealth"]) {
    const s = d[id];
    if (!s) continue;
    const allowed = optionValues(spec(id), "sources");
    const desc = str(s.description) ?? (Array.isArray(s.sources) ? s.sources.filter((x) => typeof x === "string").join(", ") : "");
    s.sources = mapSources(s.sources ?? desc, allowed);
    s.description = desc.length >= 20 ? desc : `${desc || "Declared at onboarding"} (declared at onboarding)`;
  }

  // remittance
  for (const id of ["individual-fund-remittance", "legal-entity-fund-remittance"]) {
    const r = d[id];
    if (r && !r.currency && optionValues(spec(id), "currency").includes(a.currency)) r.currency = a.currency;
  }

  // US tax + CRS
  const crs = d["legal-entity-crs-classification"];
  for (const id of ["individual-us-tax-status", "legal-entity-us-tax-status"]) {
    const u = d[id];
    if (!u) continue;
    if (id === "legal-entity-us-tax-status" && !u.fatcaStatus && u.usPerson === false) {
      const f = String(crs?.fatca ?? "Passive NFFE").toLowerCase();
      u.fatcaStatus = f.includes("active") ? "activeNffe" : f.includes("participating") || f.includes("ffi") ? "participatingFfi" : f.includes("exempt") ? "exemptBeneficialOwner" : "passiveNffe";
    }
    delete u.form;
  }
  if (crs && !crs.crsEntityType) {
    const label = String(crs.crs ?? "").toLowerCase();
    crs.crsEntityType = label.includes("financial institution") ? "financialInstitution" : label.includes("active") ? "activeNonFinancialInstitution" : "passiveNonFinancialInstitution";
    if (crs.crsEntityType === "financialInstitution") {
      if (wf === "royc") {
        crs.fiCategory = "investmentEntity";
        crs.investmentEntityType = "other";
      } else crs.isInvestmentEntityInNonParticipatingJurisdiction = false;
    }
    delete crs.crs;
    delete crs.fatca;
  }

  // entity details
  for (const id of ["legal-entity-entity-details", "legal-entity-intermediary-details", "legal-entity-details"]) {
    const e = d[id];
    if (!e) continue;
    delete e.entityType;
    const aml = d["legal-entity-aml"];
    if (!e.businessActivity && str(aml?.businessActivity)) e.businessActivity = aml?.businessActivity;
    if (id === "legal-entity-details") e.actsInNonPersonalCapacity ??= false;
    if (id === "legal-entity-intermediary-details") e.regulatorName ??= "Finansinspektionen";
  }

  // AML (iSquared)
  const aml = d["legal-entity-aml"];
  if (aml) {
    const kind = isqKind(a.entityType);
    aml.natureOfBusiness ??= aml.businessActivity ?? "Holding and investment company";
    aml.sourceOfFunds ??= "Retained earnings";
    if (kind === "company") {
      aml.isAustralianCompany ??= false;
      aml.companyStructureType ??= aml.listed ? "public" : "proprietary";
    }
    if (kind === "trust") {
      aml.trustType ??= aml.regulated ? "regulatedTrust" : "otherTrustType";
      if (aml.trustType === "regulatedTrust") aml.regulatorName ??= "Finanstilsynet";
      if (aml.trustType === "otherTrustType") {
        aml.purposeOfTrust ??= "Long-term management of family wealth";
        aml.settlorName ??= inv?.name ?? a.name;
        aml.trusteeType ??= "entity";
      }
    }
    if (kind === "governmentBody") aml.governmentBodyType ??= "national";
    if (kind === "association") {
      aml.chairName ??= inv?.name ?? a.name;
      aml.secretaryName ??= inv?.name ?? a.name;
    }
    delete aml.businessActivity;
  }

  // beneficial owners
  const bo = d["legal-entity-beneficial-owners"];
  if (bo) {
    const owners = ((bo.owners ?? []) as Values[]).filter((x) => str(x.name));
    const real = owners.filter((x) => Number(x.pct) > 0);
    if (bo.hasBeneficialOwners === undefined) bo.hasBeneficialOwners = real.length > 0;
    bo.owners = real.map((x) => ({ name: x.name, pct: Number(x.pct), country: x.country, nationality: x.nationality ?? x.country, dateOfBirth: x.dateOfBirth }));
    if (bo.hasBeneficialOwners === false && !Array.isArray(bo.seniorManagingOfficers)) {
      const ks = a.kycSummary.controllingPersons ?? [];
      bo.seniorManagingOfficers = ks.length ? ks.map((p) => ({ name: p.name, role: p.role, country: p.country })) : [];
    }
  }

  // persons: controlling persons / directors / signatories
  const legacyPersons = (v: Values | undefined) => (Array.isArray(v?.persons) ? (v!.persons as Values[]) : undefined);
  const cp = d["legal-entity-controlling-persons"];
  if (cp && Array.isArray(cp.persons)) {
    const roles = optionValues(spec("legal-entity-controlling-persons"), "role");
    cp.persons = (cp.persons as Values[]).map((p) => ({ ...p, role: roles.includes(String(p.role)) ? p.role : (PERSON_ROLE_MAP[String(p.role ?? "").toLowerCase()] ?? "other") }));
  }
  const dir = d["legal-entity-company-directors"];
  const dirPersons = legacyPersons(dir);
  if (dir && dirPersons && !dir.directors) {
    dir.directors = dirPersons.map((p) => ({ name: p.name, role: p.role ?? "Director", country: p.country, nationality: p.nationality ?? p.country }));
    delete dir.persons;
  }
  const sig = d["legal-entity-authorised-signatories"];
  const sigPersons = legacyPersons(sig);
  if (sig && sigPersons && !sig.signatories) {
    sig.signatories = sigPersons.map((p) => ({ name: p.name, title: p.role ?? "Authorised signatory" }));
    delete sig.persons;
  }

  // professional screening (iSquared)
  for (const id of ["individual-professional-screening", "legal-entity-professional-screening"]) {
    const p = d[id];
    if (!p || Array.isArray(p.criteria)) continue;
    const status = String(p.status ?? "");
    p.criteria = status === "per_se_professional" ? (entity ? ["investment-business-body-corporate"] : ["controls-at-least-10m"]) : p.portfolioOver500k ? ["investing-over-500k"] : ["accountant-certificate-provided"];
    delete p.status;
    delete p.portfolioOver500k;
    delete p.experienceYears;
  }

  // summary declarations, partial flags
  for (const id of ["individual-summary", "legal-entity-summary"]) {
    if (d[id] && o.completedStepIds.includes(id)) Object.assign(d[id], { declarationAccurate: true, declarationOwnFunds: true, consentDataSharing: true });
  }
  for (const v of Object.values(d)) delete v._partial;

  // Recompute the path; accounts past onboarding have answered every step of it.
  const sequence = resolveSequence({ workflowKey: wf, accountType: a.accountType, entityType: a.entityType, stepData: d });
  const past = PAST_ONBOARDING.includes(a.status);
  const completed = past ? [...sequence] : o.completedStepIds.filter((id) => sequence.includes(id));
  if (past) {
    for (const id of sequence) {
      if (!d[id]) d[id] = {};
      if ((id === "individual-summary" || id === "legal-entity-summary") && isEmpty(d[id].declarationAccurate)) Object.assign(d[id], { declarationAccurate: true, declarationOwnFunds: true, consentDataSharing: true });
    }
  }
  const openFields = o.changeRequests.filter((c) => !c.resolvedAt).flatMap((c) => c.fields ?? []);
  const ctx = { workflowKey: wf, accountType: a.accountType, entityType: a.entityType };
  for (const id of completed) {
    const s = spec(id);
    if (!s) continue;
    const v = validateStepValues(s, d[id] ?? {}, ctx);
    const named = openFields.some((f) => f === id || f.startsWith(`${id}.`));
    if ((v.issues.length || v.missing.length) && !(named && d[id] && Object.keys(d[id]).length)) d[id] = { ...(d[id] ?? {}), _seeded: true };
  }
  o.stepData = d;
  o.sequence = sequence;
  o.completedStepIds = completed;
  o.specVersion = SPEC_VERSION;
  return true;
}

/** Upgrade every account still on the seed's answer shapes. Cheap after the first call. */
export function ensureOnboardingSpecs() {
  let changed = false;
  for (const a of db().accounts) {
    if (a.onboarding?.specVersion === SPEC_VERSION) continue;
    a.onboarding.changeRequests ??= [];
    a.onboarding.completedStepIds ??= [];
    migrateAccount(a);
    changed = true;
  }
  if (changed) persist();
}

/** An account the actor may see, on the current answer shapes. */
export function loadAccount(ctx: Ctx, accountId: string): InvestmentAccount {
  ensureOnboardingSpecs();
  return assertAccountAccess(ctx, accountId);
}

// =====================================================================
// Editing rules
// =====================================================================

export function canEdit(ctx: Ctx, a: InvestmentAccount): boolean {
  return EDITABLE.includes(a.status) || (isAdmin(ctx) && a.status === "submitted");
}

function assertEditable(ctx: Ctx, a: InvestmentAccount) {
  if (canEdit(ctx, a)) return;
  if (a.status === "submitted") throw new PortalError(`The onboarding of ${a.number} is with the GP for review — it can only be changed if they request changes`);
  if (a.status === "approved") throw new PortalError(`${a.number} is approved. Contact your advisor to update KYC details (they can request a KYC update).`);
  throw new PortalError(`The onboarding of ${a.number} cannot be changed (${a.status.replace(/_/g, " ")})`);
}

// =====================================================================
// Values: coercion & sanitising (agents send strings; the wizard sends typed values)
// =====================================================================

function coerce(f: FieldSpec, v: unknown): unknown {
  if (v === null || v === undefined) return undefined;
  switch (f.type) {
    case "yesno":
    case "confirm":
      if (typeof v === "string") return /^(true|yes|y|ja|1)$/i.test(v.trim()) ? true : /^(false|no|n|nej|0)$/i.test(v.trim()) ? false : v;
      return v;
    case "number":
    case "percent": {
      if (typeof v === "number") return v;
      const n = Number(String(v).replace(/[%\s]/g, "").replace(",", "."));
      return String(v).trim() === "" ? undefined : Number.isFinite(n) ? n : v;
    }
    case "country":
      return typeof v === "string" ? (countryCode(v) ?? v.trim().toUpperCase()) : v;
    case "checkboxes":
      return Array.isArray(v) ? v : typeof v === "string" ? v.split(",").map((x) => x.trim()).filter(Boolean) : v;
    case "list":
      return Array.isArray(v) ? v.map((row) => (row && typeof row === "object" ? sanitize(f.item ?? [], row as Values, false) : row)) : v;
    case "iban":
      return typeof v === "string" ? v.replace(/\s+/g, " ").trim().toUpperCase() : v;
    default:
      return typeof v === "string" ? v.replace(/\r\n/g, "\n").trim() : v;
  }
}

function sanitize(fields: FieldSpec[], values: Values, keepMeta = true): Values {
  const out: Values = {};
  for (const f of fields) {
    if (!(f.key in values)) continue;
    const v = coerce(f, values[f.key]);
    if (v === undefined || v === "") continue;
    out[f.key] = v;
  }
  if (keepMeta) for (const [k, v] of Object.entries(values)) if (k.startsWith("_") && k !== "_seeded") out[k] = v;
  return out;
}

// =====================================================================
// Derived state
// =====================================================================

/** Recompute the path, drop completion of steps that left it, refresh the KYC summary and the holder name. */
export function refreshDerived(a: InvestmentAccount) {
  const o = a.onboarding;
  o.sequence = resolveSequence({ workflowKey: a.workflowKey, accountType: a.accountType, entityType: a.entityType, stepData: o.stepData });
  o.completedStepIds = o.completedStepIds.filter((id) => o.sequence.includes(id));
  a.kycSummary = deriveKycSummary(a, a.kycSummary);
  if (a.status !== "approved") {
    const at = o.stepData[ACCOUNT_TYPE_STEP_ID] ?? {};
    const named = str(at.name);
    const holder = a.accountType === "entity" ? str((o.stepData["legal-entity-entity-details"] ?? o.stepData["legal-entity-intermediary-details"] ?? o.stepData["legal-entity-details"] ?? {}).legalName) : a.kycSummary.holderNames.filter(Boolean).join(" & ");
    const next = named ?? holder;
    if (next) a.name = next;
  }
}

export function evaluation(a: InvestmentAccount): OnboardingEvaluation {
  return evaluateOnboarding(a);
}

// =====================================================================
// Documents: requirements and status
// =====================================================================

export type RequirementStatus = "missing" | "provided" | "expired" | "expiring" | "outdated" | "not_needed";

export interface RequirementView extends DocumentRequirement {
  status: RequirementStatus;
  note?: string;
  documents: ReturnType<typeof kycDocRow>[];
}

export const accountDocuments = (a: InvestmentAccount) => db().documents.filter((d) => a.documents.includes(d.id) || d.accountId === a.id);

export function kycDocRow(d: PortalDocument) {
  const t = today();
  const expired = !!d.expiresAt && d.expiresAt < t;
  const expiring = !expired && !!d.expiresAt && daysBetween(t, d.expiresAt) <= 90;
  const needsDate = d.kycType === "proof_of_address" || d.kycType === "bank_statement";
  // An undated proof of address / bank statement cannot show it is recent: it counts as not valid until dated.
  const undated = needsDate && !d.date;
  const outdated = needsDate && (undated || daysBetween(d.date!, t) > POA_MAX_AGE_DAYS);
  return {
    id: d.id,
    title: d.title,
    kycType: d.kycType,
    typeLabel: d.kycType ? KYC_TYPE_LABELS[d.kycType] : "Document",
    category: d.category,
    fileId: d.fileId,
    mediaType: db().files.find((f) => f.id === d.fileId)?.mediaType ?? "application/pdf",
    date: d.date,
    uploadedAt: d.uploadedAt,
    uploadedBy: d.uploadedBy,
    expiresAt: d.expiresAt,
    expired,
    expiring,
    outdated,
    undated,
    processing: d.processing ? { step: d.processing.step, mode: d.processing.mode, error: d.processing.error, errorCode: d.processing.errorCode, fieldsRead: d.processing.fieldsRead?.length ?? 0 } : undefined,
  };
}

export function requirementsFor(a: InvestmentAccount): DocumentRequirement[] {
  return documentRequirements({ workflowKey: a.workflowKey, accountType: a.accountType, entityType: a.entityType, stepData: a.onboarding.stepData });
}

/** Each requirement with the documents that satisfy it and whether it is met. */
export function documentStatus(ctx: Ctx, a: InvestmentAccount) {
  const docs = accountDocuments(a).filter((d) => d.category === "kyc" && canSeeDocument(ctx, d));
  const reqs = requirementsFor(a);
  const used = new Set<string>();
  const requirements: RequirementView[] = reqs.map((r) => {
    const matching = docs.filter((d) => d.kycType && r.accepts.includes(d.kycType));
    const rows = matching.map(kycDocRow);
    matching.forEach((d) => used.add(d.id));
    const valid = rows.filter((x) => !x.expired && !x.outdated);
    let status: RequirementStatus;
    let note: string | undefined;
    if (valid.length) {
      status = valid.some((x) => !x.expiring) ? "provided" : "expiring";
      if (status === "expiring") note = `Expires ${valid[0].expiresAt}`;
    } else if (rows.length) {
      status = rows.some((x) => x.expired) ? "expired" : "outdated";
      note = status === "expired" ? `Expired ${rows.find((x) => x.expired)?.expiresAt}` : rows.every((x) => x.undated) ? "Document date unknown — upload a document that shows its issue date (or enter the date)" : `Older than ${POA_MAX_AGE_DAYS} days — upload a recent one`;
    } else status = r.needed ? "missing" : "not_needed";
    return { ...r, status, note, documents: rows };
  });
  const missing = requirements.filter((r) => r.needed && r.status !== "provided" && r.status !== "expiring");
  return {
    requirements,
    other: docs.filter((d) => !used.has(d.id)).map(kycDocRow),
    missingCount: missing.length,
    missing: missing.map((r) => ({ kind: r.kind, label: r.label, status: r.status })),
  };
}

// =====================================================================
// The onboarding view (get_onboarding, wizard pages)
// =====================================================================

function latestKycExchange(accountId: string): GpExchange | undefined {
  return [...db().gpExchanges].reverse().find((g) => g.kind === "kyc_package" && g.refId === accountId);
}

export function onboardingView(ctx: Ctx, a: InvestmentAccount) {
  const ev = evaluation(a);
  const docs = documentStatus(ctx, a);
  const admin = isAdmin(ctx);
  const gp = latestKycExchange(a.id);
  const blockers = submitBlockers(a, ev);
  const prefill = a.onboarding.prefill;
  return {
    account: {
      id: a.id,
      number: a.number,
      name: a.name,
      investorId: a.investorId,
      investor: investorName(a.investorId),
      accountType: a.accountType,
      entityType: a.entityType,
      workflowKey: a.workflowKey,
      workflow: WORKFLOW_LABELS[a.workflowKey],
      currency: a.currency,
      status: a.status,
      kycExpiresAt: a.kycExpiresAt,
      riskRating: admin ? a.riskRating : undefined,
      createdAt: a.createdAt,
    },
    onboarding: {
      startedAt: a.onboarding.startedAt,
      updatedAt: a.onboarding.updatedAt,
      submittedAt: a.onboarding.submittedAt,
      decidedAt: a.onboarding.decidedAt,
      gpReference: a.onboarding.gpReference,
      daysSinceUpdate: a.onboarding.updatedAt ? daysBetween(a.onboarding.updatedAt.slice(0, 10), today()) : null,
    },
    evaluation: ev,
    stepData: a.onboarding.stepData,
    changeRequests: a.onboarding.changeRequests,
    openChangeRequests: a.onboarding.changeRequests.filter((c) => !c.resolvedAt).length,
    documents: docs,
    prefill: prefill
      ? {
          jobId: prefill.jobId,
          status: prefill.status,
          documentIds: prefill.documentIds,
          at: prefill.at,
          error: prefill.error,
          runId: prefill.runId,
          suggestions: prefill.suggestions,
          pending: Object.values(prefill.suggestions).filter((s) => !s.status || s.status === "suggested").length,
        }
      : null,
    kycSummary: a.kycSummary,
    gp: gp ? { id: gp.id, status: gp.status, sentAt: gp.sentAt, respondedAt: gp.respondedAt, response: gp.response, gpReference: gp.gpReference } : null,
    precheck: admin ? (a.onboarding.precheck ?? null) : undefined,
    canEdit: canEdit(ctx, a),
    canSubmit: EDITABLE.includes(a.status) && blockers.length === 0,
    submitBlockers: blockers,
    submitWarnings: docs.missing.map((m) => `${m.label}: ${m.status === "missing" ? "not uploaded yet" : m.status}`),
  };
}

function submitBlockers(a: InvestmentAccount, ev: OnboardingEvaluation): string[] {
  const out: string[] = [];
  if (!EDITABLE.includes(a.status)) out.push(`The onboarding is ${a.status.replace(/_/g, " ")}`);
  for (const s of ev.steps) {
    if (s.complete && !s.changeRequested) continue;
    if (s.kind === "summary") out.push("Confirm the declarations on the summary step");
    else if (s.changeRequested && s.complete) continue;
    else out.push(`${s.title}: ${s.missing.length ? `${s.missing.length} required field${s.missing.length === 1 ? "" : "s"} missing` : s.issues.length ? s.issues[0].message : "not saved yet"}`);
  }
  return out;
}

// =====================================================================
// Save a step
// =====================================================================

export interface SaveResult {
  stepId: string;
  complete: boolean;
  missing: string[];
  issues: { field: string; message: string }[];
  nextStepId: string;
  sequence: string[];
  completed: number;
  total: number;
  status: InvestmentAccount["status"];
}

/**
 * Save a step's answers (merged over what is saved; null clears a field). The step is complete when its answers
 * validate; otherwise they are kept as a draft. Prefill suggestions for the step are marked applied (same value)
 * or dismissed (overridden).
 */
export function saveStep(ctx: Ctx, a: InvestmentAccount, stepId: string, input: Values, opts: { replace?: boolean; markComplete?: boolean } = {}): SaveResult {
  assertEditable(ctx, a);
  const o = a.onboarding;
  const spec = stepSpec(a.workflowKey, stepId);
  if (!spec) throw new PortalError(`Unknown step ${stepId} for the ${WORKFLOW_LABELS[a.workflowKey].name} workflow`);
  if (stepId === ACCOUNT_TYPE_STEP_ID) return saveAccountType(ctx, a, input);
  const seq = resolveSequence({ workflowKey: a.workflowKey, accountType: a.accountType, entityType: a.entityType, stepData: o.stepData });
  if (!seq.includes(stepId)) throw new PortalError(`Step ${stepId} is not part of this account's onboarding (${a.accountType}${a.entityType ? `, ${a.entityType}` : ""})`);

  const before = o.stepData[stepId] ?? {};
  const base: Values = opts.replace ? {} : Object.fromEntries(Object.entries(before).filter(([k]) => k !== "_seeded"));
  const clean = sanitize(spec.fields, input);
  const merged: Values = { ...base, ...clean };
  for (const [k, v] of Object.entries(input)) if (v === null || v === "") delete merged[k];
  o.stepData[stepId] = merged;

  const ctxStep = { workflowKey: a.workflowKey, accountType: a.accountType, entityType: a.entityType };
  const v = validateStepValues(spec, merged, ctxStep);
  const valid = v.issues.length === 0 && v.missing.length === 0;
  const markComplete = opts.markComplete !== false;
  o.completedStepIds = o.completedStepIds.filter((x) => x !== stepId);
  if (valid && markComplete) o.completedStepIds.push(stepId);

  // prefill suggestions for this step
  if (o.prefill) {
    for (const [key, s] of Object.entries(o.prefill.suggestions)) {
      if (!key.startsWith(`${stepId}.`) || (s.status && s.status !== "suggested")) continue;
      const field = key.slice(stepId.length + 1);
      if (!(field in merged)) continue;
      s.status = same(merged[field], s.value) ? "applied" : "dismissed";
    }
    if (o.prefill.status === "ready" && Object.values(o.prefill.suggestions).every((s) => s.status && s.status !== "suggested")) o.prefill.status = "applied";
  }

  touch(a);
  refreshDerived(a);
  const ev = evaluation(a);
  const changed = Object.keys({ ...before, ...merged }).filter((k) => !k.startsWith("_") && !same(before[k], merged[k]));
  if (changed.length)
    audit(ctx, "onboarding.step_saved", "account", a.id, a.investorId, `${valid ? "Completed" : "Saved a draft of"} “${spec.title}” on ${a.number}`, changed.slice(0, 12).map((k) => ({ field: `${stepId}.${k}`, from: before[k] as never, to: merged[k] as never })), { feed: isAdmin(ctx), href: `/accounts/${a.id}/onboarding/${stepId}` });
  return { stepId, complete: valid && markComplete, missing: v.missing, issues: v.issues, nextStepId: ev.nextStepId, sequence: ev.sequence, completed: ev.completed, total: ev.total, status: a.status };
}

function touch(a: InvestmentAccount) {
  const o = a.onboarding;
  o.updatedAt = nowIso();
  o.startedAt ??= o.updatedAt;
  if (a.status === "draft") a.status = "onboarding";
}

function saveAccountType(ctx: Ctx, a: InvestmentAccount, input: Values): SaveResult {
  const o = a.onboarding;
  const spec = stepSpec(a.workflowKey, ACCOUNT_TYPE_STEP_ID)!;
  const clean = sanitize(spec.fields, { ...(o.stepData[ACCOUNT_TYPE_STEP_ID] ?? {}), ...input });
  const accountType = (clean.accountType ?? a.accountType) as AccountType;
  const entityType = accountType === "entity" ? ((clean.entityType ?? a.entityType) as EntityType | undefined) : undefined;
  const changesType = accountType !== a.accountType || entityType !== a.entityType;
  if (changesType && (o.submittedAt || a.status === "changes_requested")) throw new PortalError("The account type cannot change after the onboarding was submitted to the GP");
  if (accountType !== "entity") delete clean.entityType;
  o.stepData[ACCOUNT_TYPE_STEP_ID] = clean;
  if (changesType) {
    const before = `${a.accountType}${a.entityType ? ` ${a.entityType}` : ""}`;
    a.accountType = accountType;
    a.entityType = entityType;
    // Answers from the other branch no longer apply; keep the ones the new path still uses.
    o.completedStepIds = [];
    audit(ctx, "onboarding.account_type", "account", a.id, a.investorId, `Changed the account type of ${a.number} from ${before} to ${accountType}${entityType ? ` ${entityType}` : ""}`, undefined, { feed: isAdmin(ctx) });
  }
  const v = validateStepValues(spec, clean, { workflowKey: a.workflowKey, accountType, entityType });
  const valid = v.issues.length === 0 && v.missing.length === 0;
  o.completedStepIds = o.completedStepIds.filter((x) => x !== ACCOUNT_TYPE_STEP_ID);
  if (valid) o.completedStepIds.unshift(ACCOUNT_TYPE_STEP_ID);
  touch(a);
  refreshDerived(a);
  const ev = evaluation(a);
  return { stepId: ACCOUNT_TYPE_STEP_ID, complete: valid, missing: v.missing, issues: v.issues, nextStepId: ev.nextStepId, sequence: ev.sequence, completed: ev.completed, total: ev.total, status: a.status };
}

// =====================================================================
// Accounts
// =====================================================================

export function createAccount(ctx: Ctx, i: { investorId: string; accountType: AccountType; entityType?: EntityType; workflowKey?: WorkflowKey; name?: string; currency?: Currency }): InvestmentAccount {
  ensureOnboardingSpecs();
  const inv = assertInvestorAccess(ctx, i.investorId);
  if (i.accountType === "entity" && !i.entityType) throw new PortalError("Choose the entity type (company, trust, foundation, partnership, pension fund …)");
  const workflowKey = i.workflowKey ?? "royc";
  const entityOptions = optionValues(stepSpec(workflowKey, ACCOUNT_TYPE_STEP_ID), "entityType");
  if (i.accountType === "entity" && !entityOptions.includes(i.entityType!)) throw new PortalError(`The ${WORKFLOW_LABELS[workflowKey].name} workflow does not take ${i.entityType!.replace(/_/g, " ")} accounts`);
  const name = str(i.name) ?? (i.accountType === "entity" ? `New ${i.entityType!.replace(/_/g, " ")} account` : i.accountType === "joint" ? `${inv.name} (joint)` : inv.name);
  const now = nowIso();
  const at: Values = { accountType: i.accountType, ...(i.accountType === "entity" ? { entityType: i.entityType } : {}), ...(str(i.name) ? { name: i.name } : {}) };
  if (i.entityType === "other") at.entityTypeDetails = str(i.name) ?? "Other legal entity";
  const stepData: Record<string, Values> = { [ACCOUNT_TYPE_STEP_ID]: at };
  if (i.accountType !== "entity") {
    const [first, ...rest] = (inv.type === "person" ? inv.name : "").split(" ");
    const h: Values = { email: inv.email, phone: inv.phone, residenceCountry: inv.country };
    if (first && rest.length) Object.assign(h, { firstName: first, lastName: rest.join(" ") });
    const known = db().accounts.find((x) => x.investorId === inv.id && x.accountType !== "entity" && x.kycSummary.address)?.kycSummary.address;
    if (known) h.address = known;
    stepData["individual-account-holder-details"] = Object.fromEntries(Object.entries(h).filter(([, v]) => v));
  }
  const a: InvestmentAccount = {
    id: newId("acc"),
    number: nextAccountNumber(inv),
    investorId: inv.id,
    name,
    accountType: i.accountType,
    entityType: i.accountType === "entity" ? i.entityType : undefined,
    workflowKey,
    currency: i.currency ?? "EUR",
    status: "onboarding",
    onboarding: { stepData, completedStepIds: [ACCOUNT_TYPE_STEP_ID], sequence: [], startedAt: now, updatedAt: now, changeRequests: [], specVersion: SPEC_VERSION },
    kycSummary: { holderNames: [name], taxResidencies: [], pep: false, ubos: [], controllingPersons: [] },
    bankAccounts: [],
    documents: [],
    access: [{ username: inv.username, email: inv.email, name: inv.name, role: "owner", status: "active" }],
    createdAt: now,
    createdBy: ctx.actor,
    activity: [activity(ctx.actor, "account.created", "Account opened — onboarding started", undefined, isAdmin(ctx) ? inv.id : undefined)],
  };
  db().accounts.push(a);
  refreshDerived(a);
  if (inv.status === "invited") inv.status = "onboarding";
  audit(ctx, "account.created", "account", a.id, inv.id, `Opened ${a.accountType}${a.entityType ? ` (${a.entityType.replace(/_/g, " ")})` : ""} account ${a.number} — onboarding started`, undefined, { href: `/accounts/${a.id}/onboarding/${evaluation(a).nextStepId}` });
  if (!isAdmin(ctx)) notifyAdmins("GENERAL", `${inv.name} opened a new ${a.accountType} account (${a.number})`, `/admin/accounts/${a.id}`, { investorId: inv.id });
  return a;
}

// =====================================================================
// Submit, change requests, GP decision
// =====================================================================

export function submitOnboarding(ctx: Ctx, a: InvestmentAccount, note?: string) {
  if (!EDITABLE.includes(a.status)) throw new PortalError(a.status === "submitted" ? `${a.number} is already with the GP for review` : `The onboarding of ${a.number} cannot be submitted (${a.status.replace(/_/g, " ")})`);
  refreshDerived(a);
  const ev = evaluation(a);
  const blockers = submitBlockers(a, ev);
  if (blockers.length) throw new PortalError(`The onboarding is not complete yet: ${blockers.slice(0, 4).join("; ")}${blockers.length > 4 ? ` (+${blockers.length - 4} more)` : ""}`);
  const docs = documentStatus({ ...ctx, scope: { kind: "admin" } }, a);
  const resubmission = a.status === "changes_requested";
  const before = a.status;
  const now = nowIso();
  a.status = "submitted";
  a.onboarding.submittedAt = now;
  a.onboarding.updatedAt = now;
  for (const cr of a.onboarding.changeRequests) if (!cr.resolvedAt) {
    cr.resolvedAt = now;
    cr.investorNote ??= note ?? "Updated and resubmitted";
  }
  const auto = settings().gpSimulator.autoAcknowledge;
  const n = db().gpExchanges.filter((g) => g.kind === "kyc_package" && g.refId === a.id).length + 1;
  const holders = a.kycSummary.holderNames.join(" & ") || a.name;
  const gpx: GpExchange = {
    id: newId("gpx"),
    kind: "kyc_package",
    refId: a.id,
    investorId: a.investorId,
    payloadSummary: `${resubmission ? "Resubmitted" : "New"} KYC package ${a.number}: ${holders} — ${a.accountType}${a.entityType ? ` (${a.entityType.replace(/_/g, " ")})` : ""}, ${WORKFLOW_LABELS[a.workflowKey].name} workflow, ${ev.total} steps, ${docs.requirements.reduce((x, r) => x + r.documents.length, 0) + docs.other.length} documents${docs.missingCount ? `, ${docs.missingCount} required document(s) to follow` : ""}${n > 1 ? ` (submission ${n})` : ""}`,
    status: auto ? "acknowledged" : "sent",
    sentAt: now,
    respondedAt: auto ? now : undefined,
    response: auto ? "Received — in review." : undefined,
    direction: "outbound",
  };
  db().gpExchanges.push(gpx);
  if (auto) a.onboarding.gpReference ??= `GP-KYC-${a.number}`;
  a.activity.push(activity(ctx.actor, "onboarding.submitted", resubmission ? "Onboarding resubmitted to the GP" : "Onboarding submitted to the GP", note, isAdmin(ctx) ? a.investorId : undefined));
  notifyAdmins("ONBOARDING_SUBMITTED", `${resubmission ? "Resubmitted" : "Submitted"}: ${a.name} (${a.number})`, `/admin/accounts/${a.id}`, { investorId: a.investorId, body: docs.missingCount ? `${docs.missingCount} required document(s) still to follow` : undefined });
  sendToInvestor(ctx, a.investorId, {
    subject: `We have sent your onboarding for ${a.number} to the fund administrator`,
    body: `Thank you — the onboarding of ${a.name} (${a.number}) is complete and has been sent to ${WORKFLOW_LABELS[a.workflowKey].gp} for their KYC review. Reviews usually take 2–5 business days. We will let you know as soon as they respond.${docs.missingCount ? `\n\nStill to follow: ${docs.missing.map((m) => m.label).join(", ")}.` : ""}`,
    kind: "notification",
    link: `/accounts/${a.id}/onboarding/${ev.sequence[ev.sequence.length - 1]}`,
    refId: a.id,
  });
  audit(ctx, "onboarding.submitted", "account", a.id, a.investorId, `${resubmission ? "Resubmitted" : "Submitted"} the onboarding of ${a.name} (${a.number}) to the GP`, [{ field: "status", from: before, to: "submitted" }], { href: `/accounts/${a.id}/onboarding/${ev.sequence[ev.sequence.length - 1]}` });
  // Queued onboarding / change-request reminders for this account (or without an account) are now moot.
  supersedeReminderApprovals(ctx, a.investorId, (x) => (x.kind === "onboarding_reminder" || x.kind === "kyc_changes_requested") && (!x.accountId || x.accountId === a.id || x.accountId === a.number), `${a.number} was ${resubmission ? "resubmitted" : "submitted"} to the GP`);
  return { account: a.number, accountId: a.id, status: a.status, gpExchangeId: gpx.id, gpStatus: gpx.status, missingDocuments: docs.missing };
}

export function requestKycChanges(ctx: Ctx, a: InvestmentAccount, message: string, fields?: string[]) {
  if (!message.trim()) throw new PortalError("Write what the investor needs to change");
  if (["draft", "rejected", "inactive"].includes(a.status)) throw new PortalError(`Changes cannot be requested on ${a.number} (${a.status})`);
  for (const f of fields ?? []) {
    const [stepId] = f.split(".");
    if (!stepSpec(a.workflowKey, stepId)) throw new PortalError(`Unknown step "${stepId}" — use a step id from get_onboarding (e.g. individual-tax-residency or individual-tax-residency.residencies)`);
  }
  const gp = ctx.actor.id === "gp";
  const cr: ChangeRequest = { id: newId("chg"), at: nowIso(), by: ctx.actor.name, message: message.trim(), fields: fields?.length ? fields : undefined };
  a.onboarding.changeRequests.push(cr);
  const before = a.status;
  a.status = "changes_requested";
  a.onboarding.updatedAt = cr.at;
  refreshDerived(a);
  const step = fields?.[0]?.split(".")[0] ?? evaluation(a).nextStepId;
  const href = `/accounts/${a.id}/onboarding/${step}`;
  a.activity.push(activity(ctx.actor, "onboarding.changes_requested", gp ? "The GP requested changes" : "Your advisor requested changes", cr.message, gp ? undefined : a.investorId));
  sendToInvestor(ctx, a.investorId, {
    subject: `Action needed: your onboarding (${a.number})`,
    body: `${gp ? `The fund administrator (${ctx.actor.name}) reviewed` : `${ctx.actor.name} reviewed`} the onboarding of ${a.name} (${a.number}) and needs the following:\n\n${cr.message}\n\nPlease update your onboarding in the portal and submit it again.`,
    kind: "kyc_changes_requested",
    link: href,
    refId: a.id,
    notify: { type: "ONBOARDING_CHANGES_REQUESTED", title: `Changes requested on your onboarding (${a.number})`, href },
  });
  if (gp) notifyAdmins("ONBOARDING_CHANGES_REQUESTED", `GP requested changes: ${a.name} (${a.number})`, `/admin/accounts/${a.id}`, { investorId: a.investorId, body: cr.message.slice(0, 160) });
  audit(ctx, "onboarding.changes_requested", "account", a.id, a.investorId, `${gp ? "The GP" : ctx.actor.name} requested changes on ${a.number}: ${cr.message}`, before !== a.status ? [{ field: "status", from: before, to: a.status }] : undefined, { href });
  return { account: a.number, accountId: a.id, status: a.status, changeRequestId: cr.id, link: href };
}

export function respondToChangeRequest(ctx: Ctx, a: InvestmentAccount, note: string, changeRequestId?: string) {
  const open = a.onboarding.changeRequests.filter((c) => !c.resolvedAt);
  const target = changeRequestId ? open.find((c) => c.id === changeRequestId) : open[open.length - 1];
  if (!target) throw new PortalError(changeRequestId ? `Change request ${changeRequestId} not found or already resolved` : `${a.number} has no open change request`);
  target.investorNote = note.trim();
  target.resolvedAt = nowIso();
  a.onboarding.updatedAt = target.resolvedAt;
  const remaining = open.length - 1;
  a.activity.push(activity(ctx.actor, "onboarding.change_responded", "Responded to a change request", note, isAdmin(ctx) ? a.investorId : undefined));
  if (!isAdmin(ctx)) notifyAdmins("ONBOARDING_SUBMITTED", `${investorName(a.investorId)} responded to a change request (${a.number})`, `/admin/accounts/${a.id}`, { investorId: a.investorId, body: note.slice(0, 160) });
  audit(ctx, "onboarding.change_responded", "account", a.id, a.investorId, `Responded to the change request on ${a.number}: ${note.slice(0, 140)}`, undefined, { feed: isAdmin(ctx) });
  const ev = evaluation(a);
  return { account: a.number, changeRequestId: target.id, remainingOpen: remaining, readyToResubmit: remaining === 0 && submitBlockers(a, ev).length === 0, next: remaining === 0 ? "Resubmit with submit_onboarding" : "Answer the other open change requests" };
}

/** KYC valid for two years, or until the earliest valid ID document of the account expires. */
export function kycExpiryFor(a: InvestmentAccount): string {
  const t = today();
  const ids = accountDocuments(a)
    .filter((d) => d.kycType && ["passport", "national_id", "drivers_license"].includes(d.kycType) && d.expiresAt && d.expiresAt > t)
    .map((d) => d.expiresAt!)
    .sort();
  const twoYears = addDays(t, KYC_VALIDITY_DAYS);
  return ids[0] && ids[0] < twoYears ? ids[0] : twoYears;
}

function gpRespond(a: InvestmentAccount, status: GpExchange["status"], response: string) {
  let g = latestKycExchange(a.id);
  if (!g) {
    g = { id: newId("gpx"), kind: "kyc_package", refId: a.id, investorId: a.investorId, payloadSummary: `KYC package ${a.number}`, status: "sent", sentAt: nowIso(), direction: "outbound" };
    db().gpExchanges.push(g);
  }
  g.status = status;
  g.respondedAt = nowIso();
  g.response = response;
  if (status === "accepted") g.gpReference = a.onboarding.gpReference;
  return g;
}

/**
 * The GP's KYC decision (the demo plays the GP). approve: account approved, KYC expiry set, investor active,
 * remittance account recorded; request_changes: a change request from the GP; reject; acknowledge.
 */
export function applyGpKycDecision(ctx: Ctx, a: InvestmentAccount, decision: "acknowledge" | "approve" | "request_changes" | "reject", message?: string, fields?: string[]) {
  const reviewer = settings().gpSimulator.reviewerName;
  const g: Ctx = { actor: { ...GP_ACTOR, name: reviewer } as Actor, scope: { kind: "admin" }, approvedBy: ctx.actor.type === "user" ? ctx.actor : undefined };
  const by = ctx.actor.id === "gp" ? "" : ` (simulated by ${ctx.actor.name})`;
  if (decision === "acknowledge") {
    if (a.status !== "submitted") throw new PortalError(`Only submitted onboardings can be acknowledged (${a.number} is ${a.status.replace(/_/g, " ")})`);
    a.onboarding.gpReference ??= `GP-KYC-${a.number}`;
    gpRespond(a, "acknowledged", message ?? "Received — in review.");
    audit(g, "gp.kyc_acknowledged", "account", a.id, a.investorId, `The GP acknowledged the KYC package for ${a.number}${by}`, undefined, { feed: false });
    return { account: a.number, status: a.status, gpStatus: "acknowledged" };
  }
  if (decision === "request_changes") {
    if (a.status !== "submitted" && a.status !== "approved") throw new PortalError(`The GP can request changes on submitted or approved accounts (${a.number} is ${a.status.replace(/_/g, " ")})`);
    const r = requestKycChanges(g, a, message ?? "", fields);
    gpRespond(a, "changes_requested", message ?? "");
    return { ...r, gpStatus: "changes_requested" };
  }
  if (decision === "reject") {
    if (a.status !== "submitted") throw new PortalError(`Only submitted onboardings can be rejected (${a.number} is ${a.status.replace(/_/g, " ")})`);
    const reason = message?.trim() || "The fund administrator could not complete the KYC review.";
    a.status = "rejected";
    a.onboarding.decidedAt = nowIso();
    a.activity.push(activity(g.actor, "onboarding.rejected", "KYC rejected by the GP", reason));
    gpRespond(a, "rejected", reason);
    notifyAdmins("GENERAL", `KYC rejected: ${a.name} (${a.number})`, `/admin/accounts/${a.id}`, { investorId: a.investorId, body: reason });
    audit(g, "onboarding.rejected", "account", a.id, a.investorId, `KYC rejected for ${a.number}: ${reason}${by}`, [{ field: "status", from: "submitted", to: "rejected" }], { feed: false });
    return { account: a.number, status: a.status, gpStatus: "rejected", note: "The investor is not notified automatically — call them." };
  }
  // approve
  if (a.status !== "submitted") throw new PortalError(`Only submitted onboardings can be approved (${a.number} is ${a.status.replace(/_/g, " ")})`);
  const now = nowIso();
  a.status = "approved";
  a.onboarding.decidedAt = now;
  a.onboarding.gpReference ??= `GP-KYC-${a.number}`;
  for (const cr of a.onboarding.changeRequests) cr.resolvedAt ??= now;
  const expiry = kycExpiryFor(a);
  a.kycExpiresAt = expiry;
  const ba = a.kycSummary.bankAccount;
  if (ba?.iban && !a.bankAccounts.some((b) => b.iban.replace(/\s/g, "") === ba.iban.replace(/\s/g, ""))) {
    const b: BankAccount = { id: newId("bank"), bankName: ba.bankName || "Bank", iban: ba.iban, bic: ba.bic, holder: ba.holder, currency: ba.currency ?? a.currency, primary: a.bankAccounts.length === 0, verified: true };
    a.bankAccounts.push(b);
  } else for (const b of a.bankAccounts) if (ba && b.iban.replace(/\s/g, "") === ba.iban.replace(/\s/g, "")) b.verified = true;
  a.activity.push(activity(g.actor, "onboarding.approved", "KYC approved by the GP", message));
  const inv = getInvestor(a.investorId);
  if (inv.status === "onboarding" || inv.status === "invited") inv.status = "active";
  gpRespond(a, "accepted", message ?? "KYC approved.");
  sendToInvestor(g, inv.id, {
    subject: `Your account ${a.number} is approved`,
    body: `Good news — ${WORKFLOW_LABELS[a.workflowKey].gp} has approved the onboarding of ${a.name} (${a.number}). You can now invest through this account. Your KYC is valid until ${expiry}.${message ? `\n\n${message}` : ""}`,
    kind: "kyc_approved",
    link: `/settings/accounts/${a.id}`,
    refId: a.id,
    notify: { type: "ONBOARDING_APPROVED", title: `Account ${a.number} approved — you can now invest`, href: `/settings/accounts/${a.id}` },
  });
  notifyAdmins("ONBOARDING_APPROVED", `KYC approved: ${a.name} (${a.number})`, `/admin/accounts/${a.id}`, { investorId: inv.id });
  audit(g, "onboarding.approved", "account", a.id, inv.id, `KYC approved for ${a.name} (${a.number}) — valid until ${expiry}${by}`, [{ field: "status", from: "submitted", to: "approved" }], { href: `/settings/accounts/${a.id}` });
  return { account: a.number, status: a.status, gpStatus: "accepted", kycExpiresAt: expiry, gpReference: a.onboarding.gpReference };
}

// =====================================================================
// KYC documents on an account
// =====================================================================

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12, maj: 5, okt: 10, dez: 12, mär: 3, mrz: 3, des: 12 };

/**
 * The issue / statement date printed on a proof of address or bank statement (for the 90-day freshness rule): the
 * date next to "invoice date", "statement date", "issued", "date"… or else the latest date in the text that is not in
 * the future. Undefined when the text has no date (scans without a text layer).
 */
export function documentDateFromText(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const t = today();
  const found: { date: string; index: number }[] = [];
  const add = (y: number, m: number, d: number, index: number) => {
    if (y < 100) y += 2000;
    if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return;
    found.push({ date: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`, index });
  };
  for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) add(+m[1], +m[2], +m[3], m.index ?? 0);
  for (const m of text.matchAll(/\b(\d{1,2})[./](\d{1,2})[./](\d{4})\b/g)) add(+m[3], +m[2], +m[1], m.index ?? 0);
  for (const m of text.matchAll(/\b(\d{1,2})\.?\s+([A-Za-zäÄ]{3,9})\.?\s+(\d{4})\b/g)) {
    const mo = MONTHS[m[2].slice(0, 3).toLowerCase()];
    if (mo) add(+m[3], mo, +m[1], m.index ?? 0);
  }
  for (const m of text.matchAll(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\b/g)) {
    const mo = MONTHS[m[1].slice(0, 3).toLowerCase()];
    if (mo) add(+m[3], mo, +m[2], m.index ?? 0);
  }
  const past = found.filter((f) => f.date <= t);
  if (!past.length) return undefined;
  const keyword = /(invoice|statement|issue|issued|bill|billing|letter|document|udstedelses|faktura|utfärdad|ausstellungs|rechnungs)?\s*(date|dated|datum|dato)\b|issued( on)?\b/gi;
  const marks = [...text.matchAll(keyword)].map((m) => (m.index ?? 0) + m[0].length);
  const near = past.filter((f) => marks.some((k) => f.index >= k && f.index - k <= 40));
  if (near.length) return near.sort((a, b) => a.index - b.index)[0].date;
  return past.map((f) => f.date).sort().at(-1);
}

const DATED_KYC_TYPES: KycDocType[] = ["proof_of_address", "bank_statement"];

export function attachKycDocuments(ctx: Ctx, a: InvestmentAccount, i: { fileIds: string[]; kycType?: KycDocType; types?: Record<string, KycDocType>; requirement?: string; expiresAt?: string; date?: string; title?: string; purpose?: string }): PortalDocument[] {
  if (["rejected", "inactive"].includes(a.status)) throw new PortalError(`${a.number} is ${a.status} — documents cannot be added`);
  const s = db();
  const me = actorUsername(ctx);
  const req = i.requirement ? DOCUMENT_KINDS[i.requirement] : undefined;
  if (i.requirement && !req) throw new PortalError(`Unknown document requirement ${i.requirement}`);
  const out: PortalDocument[] = [];
  for (const fid of i.fileIds) {
    const f = s.files.find((x) => x.id === fid);
    if (!f || (!isAdmin(ctx) && f.uploadedBy !== me && f.uploadedBy !== ctx.actor.id)) throw new PortalError(`File ${fid} not found`);
    const existing = s.documents.find((d) => d.fileId === fid && (d.accountId === a.id || a.documents.includes(d.id)));
    if (existing) {
      out.push(existing);
      continue;
    }
    const kycType = i.types?.[fid] ?? i.kycType ?? req?.defaultType;
    const d: PortalDocument = {
      id: newId("doc"),
      title: (i.fileIds.length === 1 && i.title) || `${kycType ? `${KYC_TYPE_LABELS[kycType]} — ` : ""}${f.name.replace(/\.[a-z0-9]+$/i, "")}`,
      category: "kyc",
      kycType,
      investorId: a.investorId,
      accountId: a.id,
      fileId: f.id,
      uploadedBy: me,
      uploadedAt: nowIso(),
      // Proof of address / bank statements: the date printed on the document decides freshness, never the upload day.
      date: i.date ?? (kycType && DATED_KYC_TYPES.includes(kycType) ? documentDateFromText(f.text) : today()),
      readBy: [me],
      visibleToInvestor: true,
      expiresAt: i.expiresAt,
    };
    s.documents.push(d);
    a.documents.push(d.id);
    out.push(d);
  }
  if (out.length) {
    a.onboarding.updatedAt = nowIso();
    audit(ctx, "kyc.document_uploaded", "account", a.id, a.investorId, `Added ${out.length === 1 ? `“${out[0].title}”` : `${out.length} KYC documents`} to ${a.number}`, undefined, { href: `/accounts/${a.id}/onboarding/${evaluation(a).nextStepId}` });
    if (!isAdmin(ctx) && i.purpose !== "prefill") notifyAdmins("DOCUMENT_PUBLISHED", `${investorName(a.investorId)} uploaded ${out.length === 1 ? `“${out[0].title}”` : `${out.length} KYC documents`} (${a.number})`, `/admin/accounts/${a.id}`, { investorId: a.investorId });
  }
  return out;
}

export function removeKycDocument(ctx: Ctx, a: InvestmentAccount, documentId: string) {
  const s = db();
  const d = s.documents.find((x) => x.id === documentId && (x.accountId === a.id || a.documents.includes(x.id)) && canSeeDocument(ctx, x));
  if (!d || d.category !== "kyc") throw new PortalError(`Document ${documentId} not found`);
  if (!isAdmin(ctx) && (d.uploadedBy !== actorUsername(ctx) || !EDITABLE.includes(a.status))) throw new PortalError("Only documents you uploaded, before the onboarding is submitted, can be removed — ask your advisor otherwise");
  a.documents = a.documents.filter((x) => x !== d.id);
  s.documents = s.documents.filter((x) => x.id !== d.id);
  if (a.onboarding.prefill) {
    a.onboarding.prefill.documentIds = a.onboarding.prefill.documentIds.filter((x) => x !== d.id);
    for (const [k, sg] of Object.entries(a.onboarding.prefill.suggestions)) if (sg.sourceDocId === d.id && (!sg.status || sg.status === "suggested")) delete a.onboarding.prefill.suggestions[k];
  }
  audit(ctx, "kyc.document_removed", "account", a.id, a.investorId, `Removed “${d.title}” from ${a.number}`, undefined, { feed: isAdmin(ctx) });
  return { removed: d.id, account: a.number };
}

// =====================================================================
// Pipeline, expiry
// =====================================================================

export type PipelineColumn = "not_started" | "in_progress" | "changes_requested" | "with_gp" | "approved" | "closed";

export function pipelineColumn(a: InvestmentAccount, ev = evaluation(a)): PipelineColumn {
  if (a.status === "changes_requested") return "changes_requested";
  if (a.status === "submitted") return "with_gp";
  if (a.status === "approved") return "approved";
  if (a.status === "rejected" || a.status === "inactive") return "closed";
  return ev.completed <= 1 ? "not_started" : "in_progress";
}

export function pipelineRow(a: InvestmentAccount) {
  const ev = evaluation(a);
  const admin: Ctx = { actor: GP_ACTOR, scope: { kind: "admin" } };
  const docs = documentStatus(admin, a);
  const last = a.onboarding.updatedAt ?? a.onboarding.startedAt ?? a.createdAt;
  const gp = latestKycExchange(a.id);
  const p = a.onboarding.precheck;
  const next = ev.steps.find((s) => s.id === ev.nextStepId);
  return {
    id: a.id,
    number: a.number,
    name: a.name,
    investorId: a.investorId,
    investor: investorName(a.investorId),
    accountType: a.accountType,
    entityType: a.entityType,
    workflowKey: a.workflowKey,
    status: a.status,
    column: pipelineColumn(a, ev),
    completed: ev.completed,
    total: ev.total,
    completion: Math.round(ev.completion * 100),
    nextStepId: ev.nextStepId,
    nextStep: next?.title,
    daysStalled: daysBetween(last.slice(0, 10), today()),
    updatedAt: last,
    submittedAt: a.onboarding.submittedAt,
    openChangeRequests: a.onboarding.changeRequests.filter((c) => !c.resolvedAt).length,
    missingDocuments: docs.missingCount,
    prefill: a.onboarding.prefill ? { status: a.onboarding.prefill.status, pending: Object.values(a.onboarding.prefill.suggestions).filter((s) => !s.status || s.status === "suggested").length } : null,
    precheck: p ? { at: p.at, attention: p.findings.filter((f) => f.level === "attention").length, consistent: p.findings.filter((f) => f.level === "consistent").length, screeningHits: (p.screening ?? []).filter((x) => x.result !== "clear").length } : null,
    gpStatus: gp?.status,
    kycExpiresAt: a.kycExpiresAt,
    riskRating: a.riskRating,
  };
}

export function expiringKyc(ctx: Ctx, days: number) {
  const t = today();
  const until = addDays(t, days);
  const s = db();
  const accounts = s.accounts.filter((a) => a.status === "approved" && a.kycExpiresAt && a.kycExpiresAt <= until && (ctx.scope.kind === "admin" || a.investorId === scopeInvestorId(ctx)));
  const docs = s.documents.filter((d) => d.category === "kyc" && d.expiresAt && d.expiresAt <= until && canSeeDocument(ctx, d));
  return {
    today: t,
    until,
    accounts: accounts.map((a) => ({ accountId: a.id, number: a.number, name: a.name, investorId: a.investorId, investor: investorName(a.investorId), kycExpiresAt: a.kycExpiresAt, daysLeft: daysBetween(t, a.kycExpiresAt!), expired: a.kycExpiresAt! < t })).sort((x, y) => x.daysLeft - y.daysLeft),
    documents: docs
      .map((d) => {
        const acc = s.accounts.find((a) => a.id === d.accountId || a.documents.includes(d.id));
        return { documentId: d.id, title: d.title, kycType: d.kycType, accountId: acc?.id, account: acc?.number, investorId: d.investorId ?? acc?.investorId, investor: investorName(d.investorId ?? acc?.investorId), expiresAt: d.expiresAt, daysLeft: daysBetween(t, d.expiresAt!), expired: d.expiresAt! < t };
      })
      .sort((x, y) => x.daysLeft - y.daysLeft),
  };
}

export { COUNTRIES, SOURCES_OF_WEALTH, notifyInvestor };
