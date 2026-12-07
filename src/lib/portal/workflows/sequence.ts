// Step sequence resolvers — ports of vault-repo
//   royc/workflow/step-sequence.ts         (financial-intermediary path, CRS/FATCA-driven controlling persons)
//   isquared-aut/workflow/step-sequence.ts (entity kinds, AML-derived steps, CRS controlling persons, trustee sub-flows)
// The sequence is a pure function of the account type and the answers given so far, so it grows as steps are answered.
import type { AccountType, EntityType, WorkflowKey } from "../types";
import { ACCOUNT_TYPE_STEP_ID } from "./steps";

type StepData = Record<string, Record<string, unknown> | undefined>;

export interface SequenceInput {
  workflowKey: WorkflowKey;
  accountType: AccountType;
  entityType?: EntityType;
  stepData: StepData;
}

export const ROYC_INDIVIDUAL_STEPS = [
  ACCOUNT_TYPE_STEP_ID,
  "individual-account-holder-details",
  "individual-investor-category",
  "individual-pep-status",
  "individual-source-of-wealth",
  "individual-fund-remittance",
  "individual-us-tax-status",
  "individual-tax-residency",
  "individual-summary",
];

export const ROYC_ENTITY_STEPS = [
  ACCOUNT_TYPE_STEP_ID,
  "legal-entity-investor-category",
  "legal-entity-entity-details",
  "legal-entity-pep-status",
  "legal-entity-beneficial-owners",
  "legal-entity-source-of-wealth",
  "legal-entity-fund-remittance",
  "legal-entity-us-tax-status",
  "legal-entity-tax-residency",
  "legal-entity-crs-classification",
  "legal-entity-summary",
];

export const ISQUARED_AUT_INDIVIDUAL_STEPS = [
  ACCOUNT_TYPE_STEP_ID,
  "individual-account-holder-details",
  "individual-pep-status",
  "individual-fund-remittance",
  "individual-us-tax-status",
  "individual-tax-residency",
  "individual-professional-screening",
  "individual-summary",
];

export const ISQUARED_AUT_ENTITY_STEPS = [
  ACCOUNT_TYPE_STEP_ID,
  "legal-entity-details",
  "legal-entity-aml",
  "legal-entity-fund-remittance",
  "legal-entity-us-tax-status",
  "legal-entity-tax-residency",
  "legal-entity-crs-classification",
  "legal-entity-professional-screening",
  "legal-entity-summary",
];

const yes = (v: unknown) => v === true || v === "yes";
const no = (v: unknown) => v === false || v === "no";

// ---------- royc ----------

/** royc validations/legal-entity-controlling-persons.ts: passive NFE, NPJ investment entity managed by an FI, or a passive NFFE. */
export function roycControllingPersonsRequired(d: StepData): boolean {
  const crs = d["legal-entity-crs-classification"] ?? {};
  if (crs.crsEntityType === "passiveNonFinancialInstitution") return true;
  if (crs.crsEntityType === "financialInstitution" && crs.fiCategory === "investmentEntity" && crs.investmentEntityType === "nonParticipatingJurisdictionManagedByFi") return true;
  const us = d["legal-entity-us-tax-status"] ?? {};
  return no(us.usPerson) && us.fatcaStatus === "passiveNffe";
}

function roycSequence(i: SequenceInput): string[] {
  if (i.accountType !== "entity") return [...ROYC_INDIVIDUAL_STEPS];
  const intermediary = i.entityType === "financial_intermediary";
  const controlling = roycControllingPersonsRequired(i.stepData);
  return ROYC_ENTITY_STEPS.flatMap((step) => {
    if (step === ACCOUNT_TYPE_STEP_ID && intermediary) return [step, "legal-entity-financial-intermediary-category"];
    if (step === "legal-entity-entity-details" && intermediary) return ["legal-entity-intermediary-details"];
    if (step === "legal-entity-crs-classification") return controlling ? [step, "legal-entity-controlling-persons"] : [step];
    return [step];
  });
}

// ---------- isquared-aut ----------

/** isquared-aut legal-entity/type: our entity types onto the deed's six legal-entity kinds. */
export type IsqKind = "company" | "trust" | "governmentBody" | "partnership" | "association";
export function isqKind(entityType?: EntityType): IsqKind | undefined {
  switch (entityType) {
    case "company":
      return "company";
    case "trust":
    case "foundation":
    case "pension_fund":
      return "trust";
    case "partnership":
      return "partnership";
    case "government_body":
      return "governmentBody";
    case "financial_intermediary":
    case "other":
      return "association";
    default:
      return undefined;
  }
}

type Aml = Record<string, unknown> | undefined;

/** directors/validation.ts: foreign companies, and Australian proprietary companies. */
export const isqDirectorsRequired = (kind: IsqKind | undefined, aml: Aml) => kind === "company" && !!aml && (no(aml.isAustralianCompany) || aml.companyStructureType === "proprietary");

/** beneficial-owners/validation.ts (deed Section 2). */
export function isqBeneficialOwnersRequired(kind: IsqKind | undefined, aml: Aml): boolean {
  if (kind === "partnership" || kind === "association") return true;
  if (kind !== "company" || !aml) return false;
  if (yes(aml.isAustralianCompany)) {
    if (yes(aml.regulated)) return false;
    if (aml.companyStructureType === "proprietary") return true;
    if (aml.companyStructureType === "public") return !yes(aml.listed);
    return false;
  }
  if (no(aml.isAustralianCompany)) return aml.companyStructureType === "proprietary" && !yes(aml.regulated);
  return false;
}

/** authorised-signatories/validation.ts: foreign companies. */
export const isqSignatoriesRequired = (kind: IsqKind | undefined, aml: Aml) => kind === "company" && !!aml && no(aml.isAustralianCompany);

/** pep-status/validation.ts: every legal-entity kind except government bodies. */
export const isqPepApplicable = (kind: IsqKind | undefined) => !!kind && kind !== "governmentBody";

/** trust/other-beneficiaries/validation.ts. */
export const isqTrustBeneficiariesRequired = (kind: IsqKind | undefined, aml: Aml) => kind === "trust" && aml?.trustType === "otherTrustType";

/** underlying-investor/validation.ts: acts in a non-personal capacity and is not a trust. */
export const isqUnderlyingInvestorRequired = (kind: IsqKind | undefined, details: Aml) => yes(details?.actsInNonPersonalCapacity) && kind !== "trust";

/** controlling-persons/validation.ts. */
export function isqControllingPersonsRequired(d: StepData): boolean {
  const crs = d["legal-entity-crs-classification"];
  if (!crs) return false;
  if (crs.crsEntityType === "passiveNonFinancialInstitution") return true;
  if (crs.crsEntityType === "financialInstitution") return yes(crs.isInvestmentEntityInNonParticipatingJurisdiction);
  return false;
}

const T = "legal-entity-trust-entity-trustee-";

function isqTrusteeSteps(kind: IsqKind | undefined, d: StepData): string[] {
  if (kind !== "trust") return [];
  const trusteeType = d["legal-entity-aml"]?.trusteeType;
  if (trusteeType === "individual") return ["legal-entity-trust-individual-trustee-details", "legal-entity-trust-individual-trustee-pep-status", "legal-entity-trust-individual-trustee-tax-residency"];
  if (trusteeType !== "entity") return [];
  const trusteeAml = d[`${T}aml`];
  const steps = [`${T}details`, `${T}aml`];
  if (isqDirectorsRequired("company", trusteeAml)) steps.push(`${T}company-directors`);
  if (isqBeneficialOwnersRequired("company", trusteeAml)) steps.push(`${T}beneficial-owners`);
  if (isqSignatoriesRequired("company", trusteeAml)) steps.push(`${T}authorised-signatories`);
  steps.push(`${T}pep-status`, `${T}tax-residency`);
  return steps;
}

function isqSequence(i: SequenceInput): string[] {
  if (i.accountType !== "entity") return [...ISQUARED_AUT_INDIVIDUAL_STEPS];
  const kind = isqKind(i.entityType);
  const d = i.stepData;
  const aml = d["legal-entity-aml"];
  const afterAml: string[] = [];
  if (isqTrustBeneficiariesRequired(kind, aml)) afterAml.push("legal-entity-trust-other-beneficiaries");
  if (isqDirectorsRequired(kind, aml)) afterAml.push("legal-entity-company-directors");
  if (isqBeneficialOwnersRequired(kind, aml)) afterAml.push("legal-entity-beneficial-owners");
  if (isqSignatoriesRequired(kind, aml)) afterAml.push("legal-entity-authorised-signatories");
  if (isqPepApplicable(kind)) afterAml.push("legal-entity-pep-status");
  const underlying = isqUnderlyingInvestorRequired(kind, d["legal-entity-details"]) ? ["legal-entity-underlying-investor-details"] : [];
  const controlling = isqControllingPersonsRequired(d) ? ["legal-entity-controlling-persons"] : [];
  const trustee = isqTrusteeSteps(kind, d);
  return ISQUARED_AUT_ENTITY_STEPS.flatMap((step) => {
    if (step === "legal-entity-details") return [step, ...underlying];
    if (step === "legal-entity-aml") return [step, ...afterAml];
    if (step === "legal-entity-crs-classification") return [step, ...controlling];
    if (step === "legal-entity-professional-screening") return [step, ...trustee];
    return [step];
  });
}

/** The ordered step path for an account, given its answers so far. */
export function resolveSequence(i: SequenceInput): string[] {
  return i.workflowKey === "royc" ? roycSequence(i) : isqSequence(i);
}

/** Why a conditional step is in the sequence (shown in the rail and the schema view). */
export function conditionalReason(workflow: WorkflowKey, stepId: string): string | undefined {
  const r: Record<string, string> = {
    "legal-entity-financial-intermediary-category": "Financial intermediaries only",
    "legal-entity-intermediary-details": "Financial intermediaries only",
    "legal-entity-controlling-persons": workflow === "royc" ? "Passive NFE / passive NFFE or an NPJ investment entity managed by an FI" : "Passive NFE or an investment entity in a non-participating jurisdiction",
    "legal-entity-underlying-investor-details": "The entity invests in a non-personal capacity",
    "legal-entity-trust-other-beneficiaries": "Other trust types",
    "legal-entity-company-directors": "Foreign companies and Australian proprietary companies",
    "legal-entity-beneficial-owners": workflow === "royc" ? "" : "Partnerships, associations, unregulated proprietary or unlisted companies",
    "legal-entity-authorised-signatories": "Foreign companies",
    "legal-entity-pep-status": workflow === "royc" ? "" : "All entity types except government bodies",
  };
  if (stepId.startsWith("legal-entity-trust-individual-trustee-")) return "Trusts with an individual trustee";
  if (stepId.startsWith(T)) return "Trusts with a corporate trustee";
  return r[stepId] || undefined;
}
