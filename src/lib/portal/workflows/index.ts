// Onboarding workflows (client-safe): step specs, sequence resolution, validation, completeness and the derived KYC
// summary. Server code (src/lib/portal/onboarding.ts) and the wizard (src/components/onboarding) both use these, so
// the browser and the tools always agree on what is missing.
import type { AccountStatus, AccountType, Currency, EntityType, KycSummary, WorkflowKey } from "../types";
import { CONTROLLING_PERSON_ROLES, ROYC_INVESTOR_CATEGORIES, SOURCES_OF_WEALTH, countryName, isEmpty, validateStepValues, type FieldIssue, type StepContext, type StepSpec, type Values } from "./fields";
import { conditionalReason, resolveSequence } from "./sequence";
import { ACCOUNT_TYPE_STEP_ID, stepSpec } from "./steps";

export * from "./fields";
export * from "./steps";
export * from "./sequence";
export * from "./documents";

export interface OnboardingLike {
  workflowKey: WorkflowKey;
  accountType: AccountType;
  entityType?: EntityType;
  status?: AccountStatus;
  onboarding: { stepData: Record<string, Record<string, unknown>>; completedStepIds: string[]; changeRequests?: { fields?: string[]; resolvedAt?: string }[] };
}

export interface StepState {
  id: string;
  index: number;
  title: string;
  description: string;
  group: StepSpec["group"];
  kind: "form" | "summary";
  /** Marked complete AND still valid with the current answers. */
  complete: boolean;
  /** Has any answers saved. */
  started: boolean;
  /** Required fields still empty. */
  missing: string[];
  issues: FieldIssue[];
  /** Why a conditional step is in the path. */
  conditional?: string;
  /** An open change request names this step (or one of its fields). */
  changeRequested: boolean;
  /** Answers carried over from before the current workflow spec (accepted as complete until the step is edited). */
  seeded?: boolean;
}

export interface OnboardingEvaluation {
  sequence: string[];
  steps: StepState[];
  completed: number;
  total: number;
  /** 0..1 */
  completion: number;
  /** First incomplete step (Continue goes here); the summary when everything else is done. */
  nextStepId: string;
  /** Every step but the summary is complete. */
  readyForReview: boolean;
  /** Every step including the summary declarations. */
  allComplete: boolean;
}

export const ctxOf = (a: Pick<OnboardingLike, "workflowKey" | "accountType" | "entityType">): StepContext => ({ workflowKey: a.workflowKey, accountType: a.accountType, entityType: a.entityType });

export function sequenceFor(a: OnboardingLike): string[] {
  return resolveSequence({ workflowKey: a.workflowKey, accountType: a.accountType, entityType: a.entityType, stepData: a.onboarding.stepData });
}

/** Completeness-driven view of an account's onboarding: what's done, what's missing, where Continue goes. */
export function evaluateOnboarding(a: OnboardingLike): OnboardingEvaluation {
  const sequence = sequenceFor(a);
  const ctx = ctxOf(a);
  const open = (a.onboarding.changeRequests ?? []).filter((c) => !c.resolvedAt).flatMap((c) => c.fields ?? []);
  const steps: StepState[] = sequence.map((id, index) => {
    const spec = stepSpec(a.workflowKey, id);
    const values = a.onboarding.stepData[id] ?? {};
    let v = spec ? validateStepValues(spec, values, ctx) : { issues: [] as FieldIssue[], missing: [] as string[] };
    const marked = a.onboarding.completedStepIds.includes(id);
    const seeded = marked && values._seeded === true;
    if (seeded) v = { issues: [], missing: [] };
    return {
      id,
      index,
      title: spec?.title ?? id,
      description: spec?.description ?? "",
      group: spec?.group ?? "Account",
      kind: spec?.kind ?? "form",
      complete: marked && v.issues.length === 0,
      started: Object.keys(values).some((k) => !k.startsWith("_") && !isEmpty(values[k])),
      missing: v.missing,
      issues: v.issues,
      conditional: conditionalReason(a.workflowKey, id),
      changeRequested: open.some((f) => f === id || f.startsWith(`${id}.`)),
      seeded: seeded || undefined,
    };
  });
  const forms = steps.filter((s) => s.kind !== "summary");
  const completed = steps.filter((s) => s.complete).length;
  const firstOpen = steps.find((s) => !s.complete || s.changeRequested);
  return {
    sequence,
    steps,
    completed,
    total: steps.length,
    completion: steps.length ? completed / steps.length : 0,
    nextStepId: firstOpen?.id ?? steps[steps.length - 1]?.id ?? ACCOUNT_TYPE_STEP_ID,
    readyForReview: forms.every((s) => s.complete),
    allComplete: steps.every((s) => s.complete),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// KYC summary (kept in sync with the answers)
// ---------------------------------------------------------------------------------------------------------------

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const label = (opts: { value: string; label: string }[], v: unknown) => opts.find((o) => o.value === v)?.label ?? str(v);

const CATEGORY_STATUS: Record<string, KycSummary["professionalStatus"]> = {
  "regulated-financial-entity": "per_se_professional",
  "large-corporate": "per_se_professional",
  "governmental-body": "per_se_professional",
  "other-institutional-investor": "per_se_professional",
  "professional-investor-upon-request": "elective_professional",
  "well-informed-investor": "well_informed",
};

/**
 * The KYC summary derived from the answers. Values the answers don't state yet keep what the summary already had
 * (seeded accounts, or facts entered elsewhere), so the summary never loses information while a step is in progress.
 */
export function deriveKycSummary(a: OnboardingLike & { name: string }, previous?: Partial<KycSummary>): KycSummary {
  const d = a.onboarding.stepData;
  const prev: KycSummary = { holderNames: [], taxResidencies: [], pep: false, ubos: [], controllingPersons: [], ...(previous ?? {}) } as KycSummary;
  const entity = a.accountType === "entity";
  const out: KycSummary = { ...prev };
  if (!entity) {
    const h = d["individual-account-holder-details"] ?? {};
    const name = [str(h.firstName), str(h.lastName)].filter(Boolean).join(" ");
    const names = [name, str(h.jointHolderName)].filter((x): x is string => !!x);
    if (names.length) out.holderNames = names;
    if (str(h.dateOfBirth)) out.dateOfBirth = str(h.dateOfBirth);
    if (str(h.nationality)) out.nationality = str(h.nationality);
    if (str(h.address)) out.address = [str(h.address), h.residenceCountry && !String(h.address).includes(countryName(h.residenceCountry)) ? countryName(h.residenceCountry) : undefined].filter(Boolean).join(", ");
  } else {
    const e = d["legal-entity-entity-details"] ?? d["legal-entity-intermediary-details"] ?? d["legal-entity-details"] ?? {};
    if (str(e.legalName)) out.holderNames = [str(e.legalName)!];
    if (str(e.registrationNumber)) out.registrationNumber = str(e.registrationNumber);
    if (str(e.incorporationCountry)) out.incorporationCountry = str(e.incorporationCountry);
    if (str(e.registeredAddress)) out.address = str(e.registeredAddress);
  }
  if (!out.holderNames.length) out.holderNames = [a.name];
  const tax = d[entity ? "legal-entity-tax-residency" : "individual-tax-residency"];
  if (Array.isArray(tax?.residencies) && tax.residencies.length) out.taxResidencies = (tax.residencies as { country?: string; tin?: string }[]).filter((r) => r.country).map((r) => ({ country: r.country!, tin: str(r.tin) }));
  const pep = d[entity ? "legal-entity-pep-status" : "individual-pep-status"];
  if (pep && typeof pep.isPep === "boolean") {
    out.pep = pep.isPep;
    out.pepDetails = pep.isPep ? [str(pep.pepName) ? `${pep.pepName}` : undefined, str(pep.pepPosition), str(pep.details)].filter(Boolean).join(" — ") || undefined : undefined;
  }
  const sow = d[entity ? "legal-entity-source-of-wealth" : "individual-source-of-wealth"];
  if (sow && (str(sow.description) || (Array.isArray(sow.sources) && sow.sources.length))) {
    const srcs = (Array.isArray(sow.sources) ? sow.sources : []).map((x) => label(SOURCES_OF_WEALTH, x)).filter(Boolean);
    out.sourceOfWealth = str(sow.description) ?? srcs.join(", ");
  }
  const aml = d["legal-entity-aml"];
  if (!out.sourceOfWealth && str(aml?.sourceOfFunds)) out.sourceOfWealth = str(aml?.sourceOfFunds);
  const cat = d[entity ? "legal-entity-investor-category" : "individual-investor-category"];
  if (cat && str(cat.category)) {
    out.investorCategory = label(ROYC_INVESTOR_CATEGORIES, cat.category);
    out.professionalStatus = CATEGORY_STATUS[String(cat.category)] ?? out.professionalStatus;
  }
  const screening = d[entity ? "legal-entity-professional-screening" : "individual-professional-screening"];
  if (Array.isArray(screening?.criteria) && screening.criteria.length) {
    const c = screening.criteria as string[];
    out.investorCategory = "Wholesale client (Corporations Act s 761G)";
    out.professionalStatus = entity || c.includes("controls-at-least-10m") || c.includes("holds-afsl") ? "per_se_professional" : "elective_professional";
  }
  const bo = d["legal-entity-beneficial-owners"];
  if (bo && Array.isArray(bo.owners) && bo.hasBeneficialOwners !== false) out.ubos = (bo.owners as Values[]).filter((o) => str(o.name)).map((o) => ({ name: str(o.name)!, pct: Number(o.pct) || 0, country: str(o.country) ?? str(o.nationality), dateOfBirth: str(o.dateOfBirth), pep: false }));
  if (bo && bo.hasBeneficialOwners === false) out.ubos = [];
  const persons: KycSummary["controllingPersons"] = [];
  const add = (name: unknown, role: string, country?: unknown) => {
    const n = str(name);
    if (n && !persons.some((p) => p.name.toLowerCase() === n.toLowerCase() && p.role === role)) persons.push({ name: n, role, country: str(country) });
  };
  for (const p of (d["legal-entity-controlling-persons"]?.persons ?? []) as Values[]) add(p.name, label(CONTROLLING_PERSON_ROLES, p.role) ?? "Controlling person", p.country);
  for (const p of (d["legal-entity-company-directors"]?.directors ?? []) as Values[]) add(p.name, str(p.role) ?? "Director", p.country ?? p.nationality);
  for (const p of (d["legal-entity-authorised-signatories"]?.signatories ?? []) as Values[]) add(p.name, str(p.title) ? `Authorised signatory (${p.title})` : "Authorised signatory");
  for (const p of (bo?.seniorManagingOfficers ?? []) as Values[]) add(p.name, str(p.role) ?? "Senior managing official", p.country);
  const t = d["legal-entity-trust-individual-trustee-details"];
  if (t) add([str(t.firstName), str(t.lastName)].filter(Boolean).join(" "), "Trustee", t.residenceCountry);
  const ct = d["legal-entity-trust-entity-trustee-details"];
  if (ct) add(ct.legalName, "Corporate trustee", ct.incorporationCountry);
  if (str(aml?.settlorName)) add(aml?.settlorName, "Settlor");
  if (persons.length) out.controllingPersons = persons;
  const rem = d[entity ? "legal-entity-fund-remittance" : "individual-fund-remittance"];
  if (rem && str(rem.iban)) out.bankAccount = { bankName: str(rem.bankName) ?? "", iban: str(rem.iban)!, bic: str(rem.bic), holder: str(rem.accountHolder) ?? out.holderNames.join(" & "), currency: (str(rem.currency) as Currency | undefined) ?? prev.bankAccount?.currency };
  const us = d[entity ? "legal-entity-us-tax-status" : "individual-us-tax-status"];
  if (us && typeof us.usPerson === "boolean") out.usPerson = us.usPerson;
  return out;
}
