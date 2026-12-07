// KYC document requirements per workflow and account type — after vault-repo
//   royc/models/natural-person-documents.ts  (source of wealth always; proof of address unless the residence country
//                                              has a national address registry: SE, NO, DK; ID optional)
//   royc/models/legal-entity-documents.ts    (company / partnership / trust-or-foundation / financial intermediary
//                                              tables; BO proof of address when an owner lives outside a registry country)
//   isquared-aut natural-person / legal-entity documents (ID + proof of address for every natural person, W-8BEN-E…)
// Client-safe.
import type { AccountType, EntityType, KycDocType, WorkflowKey } from "../types";
import { isqBeneficialOwnersRequired, isqDirectorsRequired, isqKind, isqSignatoriesRequired } from "./sequence";

export type RequirementLevel = "required" | "conditional" | "optional";

export interface DocumentKindDef {
  id: string;
  label: string;
  description: string;
  /** Document types (PortalDocument.kycType) that satisfy it. */
  accepts: KycDocType[];
  /** Type to record when uploaded into this slot. */
  defaultType: KycDocType;
}

export const DOCUMENT_KINDS: Record<string, DocumentKindDef> = {
  identity: { id: "identity", label: "Passport or national ID", description: "Colour copy of the personal data page, valid for at least 3 more months.", accepts: ["passport", "national_id", "drivers_license"], defaultType: "passport" },
  proof_of_address: { id: "proof_of_address", label: "Proof of address", description: "Utility bill, bank statement or tax letter issued within the last 3 months.", accepts: ["proof_of_address", "bank_statement"], defaultType: "proof_of_address" },
  bank_statement: { id: "bank_statement", label: "Bank statement", description: "Shows the bank, IBAN and the account holder of the remittance account.", accepts: ["bank_statement"], defaultType: "bank_statement" },
  tax_form: { id: "tax_form", label: "W-8BEN / W-8BEN-E / W-9", description: "US tax self-certification of the investor.", accepts: ["w8ben", "w8bene", "w9", "tax_residency_certificate"], defaultType: "w8ben" },
  source_of_wealth: { id: "source_of_wealth", label: "Source of wealth evidence", description: "e.g. a sale agreement, payslips, an inheritance deed or an accountant's letter.", accepts: ["source_of_wealth_evidence"], defaultType: "source_of_wealth_evidence" },
  shareholder_register: { id: "shareholder_register", label: "Shareholder register / ownership", description: "Current share register or ownership chart, certified by a director.", accepts: ["shareholder_register"], defaultType: "shareholder_register" },
  ubo_identity: { id: "ubo_identity", label: "IDs of beneficial owners and directors", description: "Passport or national ID of every beneficial owner (and director).", accepts: ["passport", "national_id"], defaultType: "passport" },
  ubo_address: { id: "ubo_address", label: "Proof of address of beneficial owners", description: "For owners resident outside Sweden, Norway or Denmark.", accepts: ["proof_of_address", "bank_statement"], defaultType: "proof_of_address" },
  incorporation: { id: "incorporation", label: "Certificate of incorporation / register extract", description: "Extract from the business register, not older than 6 months.", accepts: ["certificate_of_incorporation", "register_extract"], defaultType: "register_extract" },
  constitution: { id: "constitution", label: "Articles of association", description: "Current articles / constitutional documents.", accepts: ["articles_of_association", "foundation_charter"], defaultType: "articles_of_association" },
  trust_instrument: { id: "trust_instrument", label: "Trust deed / foundation charter", description: "The deed (and amendments) naming settlor, trustees, protector and beneficiaries.", accepts: ["trust_deed", "foundation_charter"], defaultType: "trust_deed" },
  signatory_list: { id: "signatory_list", label: "Authorised signatory list", description: "Who may sign for the entity, with specimen signatures (a register extract showing the signing rules is accepted).", accepts: ["authorised_signatory_list", "register_extract"], defaultType: "authorised_signatory_list" },
  aml_letter: { id: "aml_letter", label: "AML comfort letter", description: "Letter from the regulated intermediary confirming its own AML checks on the underlying investors.", accepts: ["other"], defaultType: "other" },
  accountant_certificate: { id: "accountant_certificate", label: "Qualified accountant's certificate", description: "Certifies net assets of at least AUD 2.5m or gross income of AUD 250,000 in each of the last two years.", accepts: ["other"], defaultType: "other" },
  structure_chart: { id: "structure_chart", label: "Structure chart", description: "Ownership and control structure of the trust or foundation.", accepts: ["other"], defaultType: "other" },
};

export interface DocumentRequirement {
  kind: string;
  label: string;
  description: string;
  level: RequirementLevel;
  /** Whether it must be present now (required, or a conditional whose condition holds). */
  needed: boolean;
  reason: string;
  accepts: KycDocType[];
  defaultType: KycDocType;
}

export const REGISTRY_COUNTRIES = ["SE", "NO", "DK"];

interface Input {
  workflowKey: WorkflowKey;
  accountType: AccountType;
  entityType?: EntityType;
  stepData: Record<string, Record<string, unknown> | undefined>;
}

const req = (kind: string, level: RequirementLevel, needed: boolean, reason: string): DocumentRequirement => {
  const k = DOCUMENT_KINDS[kind];
  return { kind, label: k.label, description: k.description, level, needed, reason, accepts: k.accepts, defaultType: k.defaultType };
};

function boResidenceCountries(d: Input["stepData"]): string[] {
  const owners = (d["legal-entity-beneficial-owners"]?.owners ?? []) as { country?: string }[];
  return owners.map((o) => o.country).filter((c): c is string => !!c);
}

/** The KYC documents an account needs (and may optionally add), in display order. */
export function documentRequirements(i: Input): DocumentRequirement[] {
  const d = i.stepData;
  if (i.accountType !== "entity") {
    const holder = d["individual-account-holder-details"] ?? {};
    const residence = typeof holder.residenceCountry === "string" ? holder.residenceCountry : undefined;
    if (i.workflowKey === "royc") {
      const poaNeeded = !!residence && !REGISTRY_COUNTRIES.includes(residence);
      return [
        req("source_of_wealth", "required", true, "Required of every account holder"),
        req("proof_of_address", "conditional", poaNeeded, residence ? (poaNeeded ? "Residence outside Sweden, Norway and Denmark" : "Not needed: the address is verified in the national registry") : "Required unless you live in Sweden, Norway or Denmark"),
        req("identity", "optional", false, "Recommended — speeds up the GP's identity check"),
        req("bank_statement", "optional", false, "Speeds up the verification of the remittance account"),
        req("tax_form", "optional", false, "W-8BEN (or W-9 for US persons)"),
      ];
    }
    const criteria = (d["individual-professional-screening"]?.criteria ?? []) as string[];
    return [
      req("identity", "required", true, "Required for every natural person (iSquared)"),
      req("proof_of_address", "required", true, "Required for every natural person (iSquared)"),
      req("accountant_certificate", "conditional", criteria.includes("accountant-certificate-provided"), "When you qualify through an accountant's certificate"),
      req("tax_form", "optional", false, "W-8BEN (or W-9 for US persons)"),
      req("bank_statement", "optional", false, "Speeds up the verification of the remittance account"),
    ];
  }
  const owners = boResidenceCountries(d);
  const boAddress = owners.length > 0 && !owners.some((c) => REGISTRY_COUNTRIES.includes(c));
  const boDeclared = d["legal-entity-beneficial-owners"]?.hasBeneficialOwners === true;
  if (i.workflowKey === "royc") {
    const tail = [
      req("ubo_address", "conditional", boAddress, "Beneficial owners resident outside Sweden, Norway and Denmark"),
      req("tax_form", "optional", false, "W-8BEN-E of the entity"),
      req("bank_statement", "optional", false, "Speeds up the verification of the remittance account"),
    ];
    switch (i.entityType) {
      case "partnership":
        return [
          req("incorporation", "required", true, "Partnerships"),
          req("constitution", "required", true, "Partnership agreement"),
          req("signatory_list", "required", true, "Partnerships"),
          req("shareholder_register", "required", true, "Partner ownership"),
          req("ubo_identity", "required", true, boDeclared ? "Beneficial owners declared" : "Partnerships"),
          req("source_of_wealth", "required", true, "Every entity"),
          ...tail,
        ];
      case "trust":
      case "foundation":
        return [
          req("trust_instrument", "required", true, "Trusts and foundations"),
          req("incorporation", "optional", false, "If the trust or foundation is registered"),
          req("structure_chart", "required", true, "Trusts and foundations"),
          req("signatory_list", "required", true, "Trusts and foundations"),
          req("ubo_identity", "required", true, "Settlor, trustees, protector and beneficiaries"),
          req("source_of_wealth", "required", true, "Every entity"),
          ...tail,
        ];
      case "financial_intermediary":
        return [req("incorporation", "required", true, "Financial intermediaries"), req("signatory_list", "required", true, "Financial intermediaries"), req("aml_letter", "required", true, "Financial intermediaries"), req("ubo_identity", "required", true, "Financial intermediaries"), req("source_of_wealth", "required", true, "Every entity"), ...tail];
      default:
        return [
          req("incorporation", "required", true, "Companies"),
          req("constitution", "required", true, "Companies"),
          req("signatory_list", "required", true, "Companies"),
          req("shareholder_register", "required", true, "Companies"),
          req("ubo_identity", "required", true, boDeclared ? "Beneficial owners declared" : "Senior managing officials"),
          req("source_of_wealth", "required", true, "Every entity"),
          ...tail,
        ];
    }
  }
  // isquared-aut entity
  const kind = isqKind(i.entityType);
  const aml = d["legal-entity-aml"];
  const criteria = (d["legal-entity-professional-screening"]?.criteria ?? []) as string[];
  const out: DocumentRequirement[] = [];
  if (kind !== "governmentBody") out.push(req("incorporation", kind === "trust" ? "optional" : "required", kind !== "trust", kind === "trust" ? "If the trust is registered" : "Every registered entity"));
  if (kind === "trust") out.push(req("trust_instrument", "required", true, "Trusts"));
  if (kind === "company" || kind === "association") out.push(req("constitution", "optional", false, "Constitution / rules, if any"));
  const persons = isqBeneficialOwnersRequired(kind, aml) || isqDirectorsRequired(kind, aml);
  out.push(req("ubo_identity", "conditional", persons || kind === "trust", kind === "trust" ? "Trustee(s) and settlor" : "Directors and beneficial owners collected"));
  if (kind === "company") out.push(req("signatory_list", "conditional", isqSignatoriesRequired(kind, aml), "Foreign companies"));
  if (kind === "company" || kind === "partnership") out.push(req("shareholder_register", "conditional", isqBeneficialOwnersRequired(kind, aml), "When beneficial owners are collected"));
  out.push(req("tax_form", "required", true, "W-8BEN-E of the entity"));
  out.push(req("accountant_certificate", "conditional", criteria.includes("accountant-certificate-provided"), "When qualifying through an accountant's certificate"));
  out.push(req("bank_statement", "optional", false, "Speeds up the verification of the remittance account"));
  return out;
}

/** Which requirement slot an uploaded document type fills first (for documents without a slot). */
export function kindForType(reqs: DocumentRequirement[], t?: KycDocType): string | undefined {
  if (!t) return undefined;
  return reqs.find((r) => r.accepts.includes(t) && r.needed)?.kind ?? reqs.find((r) => r.accepts.includes(t))?.kind;
}

export const KYC_TYPE_LABELS: Record<KycDocType, string> = {
  passport: "Passport",
  national_id: "National ID card",
  drivers_license: "Driving licence",
  proof_of_address: "Proof of address",
  certificate_of_incorporation: "Certificate of incorporation",
  register_extract: "Register extract",
  shareholder_register: "Shareholder register",
  articles_of_association: "Articles of association",
  trust_deed: "Trust deed",
  foundation_charter: "Foundation charter",
  w8ben: "W-8BEN",
  w8bene: "W-8BEN-E",
  w9: "W-9",
  bank_statement: "Bank statement",
  source_of_wealth_evidence: "Source of wealth evidence",
  tax_residency_certificate: "Tax residency certificate",
  authorised_signatory_list: "Authorised signatory list",
  other: "Other document",
};

/** Types an individual may upload vs an entity, for the upload type picker. */
export const UPLOAD_TYPES: Record<"individual" | "entity", KycDocType[]> = {
  individual: ["passport", "national_id", "drivers_license", "proof_of_address", "bank_statement", "w8ben", "w9", "source_of_wealth_evidence", "tax_residency_certificate", "other"],
  entity: ["register_extract", "certificate_of_incorporation", "articles_of_association", "shareholder_register", "authorised_signatory_list", "trust_deed", "foundation_charter", "w8bene", "passport", "national_id", "proof_of_address", "bank_statement", "source_of_wealth_evidence", "tax_residency_certificate", "other"],
};
