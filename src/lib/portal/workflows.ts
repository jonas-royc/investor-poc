// Onboarding workflow step sequences (client-safe). Area B: the full data-driven definitions live in ./workflows/
// (step specs with fields, the conditional sequence resolvers ported from vault-repo account-setup
// implementations/{royc,isquared-aut}, validation, document requirements). This module keeps the foundation's small
// API (used by the seed) on top of them.

import type { AccountType, EntityType, WorkflowKey } from "./types";
import { resolveSequence } from "./workflows/sequence";
import { stepSpec } from "./workflows/steps";

export { ACCOUNT_TYPE_STEP_ID } from "./workflows/steps";
export { ROYC_INDIVIDUAL_STEPS, ROYC_ENTITY_STEPS, ISQUARED_AUT_INDIVIDUAL_STEPS, ISQUARED_AUT_ENTITY_STEPS, resolveSequence } from "./workflows/sequence";

/**
 * A typical sequence for an account before its answers are known (the seed uses it): the conditional steps are
 * resolved with the usual answers of a Nordic client — CRS passive NFE holding companies and trusts (controlling
 * persons), foreign proprietary companies for iSquared (directors, beneficial owners, signatories), and "other" trusts.
 * Real accounts resolve their sequence from their answers (workflows/sequence.ts).
 */
export function baseSequence(workflowKey: WorkflowKey, accountType: AccountType, entityType?: EntityType): string[] {
  const stepData: Record<string, Record<string, unknown>> = {};
  if (accountType === "entity") {
    stepData["legal-entity-crs-classification"] = entityType === "pension_fund" ? { crsEntityType: "financialInstitution" } : { crsEntityType: "passiveNonFinancialInstitution" };
    if (workflowKey === "isquared-aut") {
      stepData["legal-entity-aml"] = entityType === "company" ? { isAustralianCompany: false, companyStructureType: "proprietary", regulated: false, listed: false } : { trustType: "otherTrustType" };
    }
  }
  return resolveSequence({ workflowKey, accountType, entityType, stepData });
}

/** Human label of a step id ("legal-entity-beneficial-owners" → "Beneficial owners"). */
export function stepLabel(stepId: string, workflowKey: WorkflowKey = "royc"): string {
  const spec = stepSpec(workflowKey, stepId) ?? stepSpec(workflowKey === "royc" ? "isquared-aut" : "royc", stepId);
  if (spec) return spec.title;
  const s = stepId.replace(/^(individual|legal-entity)-/, "");
  return s.charAt(0).toUpperCase() + s.slice(1).replace(/-/g, " ");
}
