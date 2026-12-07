// Area A — Investor portal: client-safe shared definitions (no server imports). Used by tools/investor.ts and the
// investor pages: subscription wizard steps per GP workflow, professional-screening questions (isquared-aut), source
// of funds options, and indicative FX rates for "≈ EUR" portfolio totals.

import type { Currency, WorkflowKey } from "./types";

// ---------- Indicative FX (portfolio totals in EUR are marked "≈") ----------

/** Units of EUR per 1 unit of the currency. Indicative only — used to aggregate a multi-currency portfolio. */
export const FX_TO_EUR: Record<string, number> = { EUR: 1, USD: 0.92, GBP: 1.17, CHF: 1.06, SEK: 0.087, DKK: 0.134, NOK: 0.085 };
export const FX_AS_OF_LABEL = "Indicative rates (ECB reference, rounded)";
export const toEur = (n: number, ccy: string) => n * (FX_TO_EUR[ccy] ?? 1);

// ---------- Subscription wizard ----------

export type SubscriptionStepId =
  | "professional-screening"
  | "investment-details"
  | "source-of-funds"
  | "bank-account"
  | "fund-documents"
  | "subscription-summary"
  | "signature";

/**
 * Wizard steps per GP subscription workflow (vault-repo packages/common/.../subscription/implementations):
 * - royc: investment details (amount, share class, bank account, source of funds) → summary (incl. the fund
 *   documentation confirmation) → signature.
 * - isquared-aut: professional screening → investment details incl. share class → source of funds → bank account →
 *   fund documents acknowledgement → summary → signature.
 */
export const SUBSCRIPTION_STEPS: Record<WorkflowKey, SubscriptionStepId[]> = {
  royc: ["investment-details", "subscription-summary", "signature"],
  "isquared-aut": ["professional-screening", "investment-details", "source-of-funds", "bank-account", "fund-documents", "subscription-summary", "signature"],
};

export const SUBSCRIPTION_STEP_LABELS: Record<SubscriptionStepId, string> = {
  "professional-screening": "Professional screening",
  "investment-details": "Investment details",
  "source-of-funds": "Source of funds",
  "bank-account": "Bank account",
  "fund-documents": "Fund documents",
  "subscription-summary": "Summary",
  signature: "Signature",
};

export const SOURCE_OF_FUNDS_OPTIONS: { value: string; label: string }[] = [
  { value: "savings", label: "Savings" },
  { value: "salary", label: "Salary and bonus" },
  { value: "business-activity", label: "Business activity / retained earnings" },
  { value: "financial-investments", label: "Income from financial investments" },
  { value: "real-estate", label: "Sale of real estate" },
  { value: "inheritance", label: "Inheritance" },
  { value: "gift", label: "Gift" },
  { value: "pension", label: "Pension" },
  { value: "other", label: "Other" },
];
export const sourceOfFundsLabel = (v?: string) => SOURCE_OF_FUNDS_OPTIONS.find((o) => o.value === v)?.label ?? v ?? "—";

// ---------- Professional screening (isquared-aut; feature map isquared-professional-screening) ----------

export type ScreeningJurisdiction = "eea" | "switzerland" | "uk" | "other";

export interface ProfessionalScreeningAnswers {
  jurisdiction?: ScreeningJurisdiction;
  country?: string;
  investorType?: string;
  criteria?: string[];
  /** UK high-net-worth: stated annual income. */
  income?: number;
  wellInformed?: string;
  acceptsLossOfProtections?: boolean;
}

export const SCREENING_JURISDICTIONS: { value: ScreeningJurisdiction; label: string }[] = [
  { value: "eea", label: "EEA country (e.g. Sweden, Denmark, Norway, Germany, Austria)" },
  { value: "switzerland", label: "Switzerland" },
  { value: "uk", label: "United Kingdom" },
  { value: "other", label: "Other country" },
];

export const SCREENING_INVESTOR_TYPES: Record<ScreeningJurisdiction, { value: string; label: string; criteria: { value: string; label: string }[]; minCriteria: number }[]> = {
  eea: [
    {
      value: "mifid-elective",
      label: "MiFID elective professional investor",
      minCriteria: 2,
      criteria: [
        { value: "transactions", label: "I have carried out transactions of significant size on the relevant market at an average of 10 per quarter over the previous four quarters." },
        { value: "portfolio", label: "My financial instrument portfolio, including cash deposits, exceeds EUR 500,000." },
        { value: "experience", label: "I work or have worked in the financial sector for at least one year in a professional position requiring knowledge of the transactions envisaged." },
      ],
    },
  ],
  switzerland: [
    {
      value: "ch-qualified",
      label: "Switzerland qualified investor",
      minCriteria: 1,
      criteria: [
        { value: "ch-professional", label: "A \"Professional Investor\" under Art. 4 FinSA (e.g. a regulated financial intermediary or large company)." },
        { value: "ch-hnwi", label: "A high-net-worth individual with eligible assets of at least CHF 2 million, or CHF 500,000 with the required knowledge and experience." },
      ],
    },
  ],
  uk: [
    {
      value: "uk-hnw",
      label: "High net worth investor",
      minCriteria: 1,
      criteria: [
        { value: "uk-income", label: "An annual income of £100,000 or more in the last financial year." },
        { value: "uk-assets", label: "Net assets of £250,000 or more throughout the last financial year (excluding primary residence and pension)." },
      ],
    },
    {
      value: "uk-sophisticated",
      label: "Self-certified sophisticated investor",
      minCriteria: 1,
      criteria: [
        { value: "uk-pe-experience", label: "I have worked in private equity or in providing finance for small and medium enterprises in the last two years." },
        { value: "uk-director", label: "I have been a director of a company with an annual turnover of at least £1 million in the last two years." },
        { value: "uk-angel", label: "I have made more than one investment in an unlisted company in the last two years." },
      ],
    },
  ],
  other: [],
};

export const WELL_INFORMED_OPTIONS: { value: string; label: string }[] = [
  { value: "min-125k", label: "I invest at least EUR 125,000 in the fund" },
  { value: "credit-institution", label: "Credit institution or other regulated financial sector professional" },
  { value: "bank-assessment", label: "Assessed by a credit institution / investment firm as having the expertise, experience and knowledge to understand the investment" },
  { value: "institutional", label: "Institutional or professional investor within the meaning of MiFID II" },
];

/** Problems with the screening answers (empty = complete). `professionalRequired`: the fund is for professional investors only. */
export function screeningProblems(a: ProfessionalScreeningAnswers | undefined, professionalRequired = false): string[] {
  const out: string[] = [];
  if (!a?.jurisdiction) return ["Choose the jurisdiction you are resident or incorporated in"];
  const types = SCREENING_INVESTOR_TYPES[a.jurisdiction];
  if (types.length) {
    const t = types.find((x) => x.value === a.investorType);
    if (!t) out.push("Choose your investor type");
    else {
      const n = (a.criteria ?? []).filter((c) => t.criteria.some((x) => x.value === c)).length;
      if (n < t.minCriteria) out.push(t.minCriteria > 1 ? `Please choose at least ${t.minCriteria} options` : "Please select at least one option");
      if (a.investorType === "uk-hnw" && (a.criteria ?? []).includes("uk-income") && !(Number(a.income) > 0)) out.push("Invalid net income value");
    }
  } else if (professionalRequired) {
    out.push("This fund is for professional investors only — investors from this jurisdiction cannot qualify through the screening");
  }
  if (!a.wellInformed) out.push("Choose your well-informed investor type");
  if (!a.acceptsLossOfProtections) out.push("Confirm that you understand the loss of retail investor protections");
  return out;
}

export const SUBSCRIPTION_OPEN_STATUSES = ["draft", "awaiting_signature"] as const;
export const SUBSCRIPTION_PENDING_STATUSES = ["draft", "awaiting_signature", "signed", "submitted_to_gp"] as const;

/** Simulated e-signature reference ("NH-ES-…") shown on the signed agreement. */
export const signatureRef = (subscriptionId: string, at: string) => `NH-ES-${subscriptionId.slice(-6).toUpperCase()}-${at.replace(/\D/g, "").slice(2, 12)}`;

export type InvestorCurrency = Currency;
