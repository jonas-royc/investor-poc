// Data-driven onboarding step definitions (client-safe: the wizard imports these directly).
//
// Every step of both GP workflows (royc, isquared-aut) is a StepSpec: a list of FieldSpecs that ONE generic wizard
// renders, validates (zod, built from the field specs) and summarises. Conditions are serialisable (`when`), so the
// same spec is handed to agents as JSON by get_onboarding_step_schema.
import { z } from "zod";
import type { AccountType, EntityType, WorkflowKey } from "../types";

export type FieldType =
  | "text"
  | "textarea"
  | "email"
  | "phone"
  | "date"
  | "country"
  | "select"
  | "radio"
  | "yesno"
  | "checkboxes"
  | "number"
  | "percent"
  | "iban"
  | "list"
  | "confirm";

export interface FieldOption {
  value: string;
  label: string;
  hint?: string;
}

/**
 * A condition on the step's own answers (`field`) or on the account (`$accountType`, `$entityType`, `$workflow`).
 * Exactly one of eq / ne / in / truthy / falsy applies.
 */
export interface Cond {
  field: string;
  eq?: unknown;
  ne?: unknown;
  in?: unknown[];
  truthy?: true;
  falsy?: true;
}

export interface FieldSpec {
  key: string;
  label: string;
  type: FieldType;
  /** Required when visible. */
  required?: boolean;
  options?: FieldOption[];
  /** All conditions must hold for the field to show (and count). */
  when?: Cond[];
  hint?: string;
  placeholder?: string;
  /** Half width in the form grid. */
  half?: boolean;
  /** number / percent bounds; list item counts. */
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  /** checkboxes: at least this many ticked. */
  minSelected?: number;
  /** list: the item's fields and the noun for one item ("beneficial owner"). */
  item?: FieldSpec[];
  itemLabel?: string;
  /** KYC documents can state this value (AI prefill maps onto it). */
  prefill?: boolean;
}

export type StepGroup = "Account" | "Account holder" | "Entity" | "Ownership & control" | "Compliance" | "Payments" | "Tax" | "Trustee" | "Review";

export interface StepSpec {
  id: string;
  title: string;
  /** Short line under the title in the wizard. */
  description: string;
  group: StepGroup;
  kind?: "form" | "summary";
  fields: FieldSpec[];
  /** KYC document kinds this step asks for (shown as upload slots on the step). */
  documents?: string[];
}

/** What conditions can see about the account. */
export interface StepContext {
  workflowKey: WorkflowKey;
  accountType: AccountType;
  entityType?: EntityType;
}

export type Values = Record<string, unknown>;

// ---------------------------------------------------------------------------------------------------------------
// Option lists
// ---------------------------------------------------------------------------------------------------------------

export const COUNTRIES: FieldOption[] = [
  ["DK", "Denmark"],
  ["SE", "Sweden"],
  ["NO", "Norway"],
  ["FI", "Finland"],
  ["IS", "Iceland"],
  ["DE", "Germany"],
  ["CH", "Switzerland"],
  ["GB", "United Kingdom"],
  ["NL", "Netherlands"],
  ["LU", "Luxembourg"],
  ["BE", "Belgium"],
  ["FR", "France"],
  ["AT", "Austria"],
  ["IE", "Ireland"],
  ["ES", "Spain"],
  ["PT", "Portugal"],
  ["IT", "Italy"],
  ["PL", "Poland"],
  ["EE", "Estonia"],
  ["LI", "Liechtenstein"],
  ["MC", "Monaco"],
  ["JE", "Jersey"],
  ["GG", "Guernsey"],
  ["IM", "Isle of Man"],
  ["CY", "Cyprus"],
  ["MT", "Malta"],
  ["US", "United States"],
  ["CA", "Canada"],
  ["AU", "Australia"],
  ["NZ", "New Zealand"],
  ["SG", "Singapore"],
  ["HK", "Hong Kong"],
  ["AE", "United Arab Emirates"],
  ["KY", "Cayman Islands"],
  ["VG", "British Virgin Islands"],
].map(([value, label]) => ({ value, label }));

const COUNTRY_NAME = new Map(COUNTRIES.map((c) => [c.value, c.label]));
export const countryName = (code?: unknown) => (typeof code === "string" ? (COUNTRY_NAME.get(code.toUpperCase()) ?? code) : "");
/** "Sweden" / "SE" / "Kingdom of Sweden" → "SE" (best effort). */
export function countryCode(text?: unknown): string | undefined {
  if (typeof text !== "string" || !text.trim()) return undefined;
  const t = text.trim();
  if (/^[A-Za-z]{2}$/.test(t) && COUNTRY_NAME.has(t.toUpperCase())) return t.toUpperCase();
  const lower = t.toLowerCase();
  const alias: Record<string, string> = { sverige: "SE", danmark: "DK", norge: "NO", deutschland: "DE", schweiz: "CH", suisse: "CH", "great britain": "GB", england: "GB", uk: "GB", usa: "US", "united states of america": "US", swedish: "SE", danish: "DK", norwegian: "NO", german: "DE", swiss: "CH", british: "GB", finnish: "FI", dutch: "NL" };
  if (alias[lower]) return alias[lower];
  for (const c of COUNTRIES) if (lower === c.label.toLowerCase() || lower.endsWith(` ${c.label.toLowerCase()}`) || lower.includes(c.label.toLowerCase())) return c.value;
  for (const [k, v] of Object.entries(alias)) if (lower.includes(k)) return v;
  return undefined;
}

export const YES_NO: FieldOption[] = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
];

export const SOURCES_OF_WEALTH: FieldOption[] = [
  { value: "employment_income", label: "Employment income" },
  { value: "business_activity", label: "Business activity" },
  { value: "corporate_dividends", label: "Corporate dividends" },
  { value: "dividends", label: "Dividends" },
  { value: "investments", label: "Investments" },
  { value: "proceeds_of_sale", label: "Proceeds of sale (business, shares or property)" },
  { value: "inheritance", label: "Inheritance or gift" },
  { value: "savings", label: "Savings" },
  { value: "equity_capital", label: "Equity capital" },
  { value: "bank_loans", label: "Bank loans" },
  { value: "other", label: "Other" },
];

/** ROYC investor categories (royc investor-category.ts) plus the well-informed investor of Luxembourg RAIF/SIF regimes. */
export const ROYC_INVESTOR_CATEGORIES: FieldOption[] = [
  { value: "regulated-financial-entity", label: "Regulated financial entity", hint: "Bank, investment firm, insurer, pension fund, UCITS/AIF or its manager" },
  { value: "large-corporate", label: "Large corporate", hint: "Meets two of: balance sheet ≥ EUR 20m, turnover ≥ EUR 40m, own funds ≥ EUR 2m" },
  { value: "governmental-body", label: "Governmental body", hint: "National or regional government, central bank, supranational institution" },
  { value: "other-institutional-investor", label: "Other institutional investor", hint: "Whose main activity is investing in financial instruments" },
  { value: "professional-investor-upon-request", label: "Professional investor upon request", hint: "MiFID II elective professional client — meets at least two of the criteria below" },
  { value: "well-informed-investor", label: "Well-informed investor", hint: "Commits at least EUR 125,000 and confirms in writing that they accept the risks" },
];

export const ELECTIVE_CRITERIA: FieldOption[] = [
  { value: "transactions", label: "Carried out at least 10 significant transactions per quarter in the relevant market over the last four quarters" },
  { value: "portfolio", label: "Financial instrument portfolio (incl. cash deposits) exceeds EUR 500,000" },
  { value: "experience", label: "Works or has worked in the financial sector for at least one year in a professional position requiring knowledge of the investments" },
];

export const FINANCIAL_INTERMEDIARY_CATEGORIES: FieldOption[] = [
  { value: "not-regulated-financial-institution", label: "Not a regulated financial institution" },
  { value: "regulated-financial-institution-principal", label: "Regulated financial institution investing as principal" },
  { value: "regulated-collective-investment-scheme", label: "Regulated collective investment scheme" },
  { value: "regulated-financial-institution-trustee", label: "Regulated financial institution acting as trustee" },
  { value: "regulated-financial-intermediary-discretionary", label: "Regulated intermediary — discretionary mandate for clients" },
  { value: "regulated-financial-intermediary-non-discretionary", label: "Regulated intermediary — non-discretionary, for clients" },
];

export const PEP_RELATIONS: FieldOption[] = [
  { value: "self", label: "I am / the person is a PEP" },
  { value: "familyMember", label: "Family member of a PEP" },
  { value: "closeAssociate", label: "Close associate of a PEP" },
];

export const CONTROLLING_PERSON_ROLES: FieldOption[] = [
  { value: "controlByOwnership", label: "Controls by ownership (> 25%)" },
  { value: "controlByOtherMeans", label: "Controls by other means" },
  { value: "seniorManagingOfficial", label: "Senior managing official" },
  { value: "settlor", label: "Settlor (trust)" },
  { value: "trustee", label: "Trustee (trust)" },
  { value: "protector", label: "Protector (trust)" },
  { value: "beneficiary", label: "Beneficiary (trust)" },
  { value: "other", label: "Other" },
];

export const PROFESSIONAL_SCREENING_CRITERIA: FieldOption[] = [
  { value: "holds-afsl", label: "Holds an Australian financial services licence" },
  { value: "controls-at-least-10m", label: "Controls gross assets of at least AUD 10 million (incl. associates)" },
  { value: "regulated-by-apra", label: "Is a body regulated by APRA (other than a trustee)" },
  { value: "superannuation-trustee-with-10m-net-assets", label: "Trustee of a superannuation fund with net assets of at least AUD 10 million" },
  { value: "financial-sector-data-act-registered", label: "Registered under the Financial Sector (Collection of Data) Act" },
  { value: "listed-entity-or-related-body-corporate", label: "A listed entity or a related body corporate of a listed entity" },
  { value: "exempt-public-authority", label: "An exempt public authority" },
  { value: "investment-business-body-corporate", label: "A body corporate or unincorporated body carrying on a business of investment" },
  { value: "foreign-equivalent", label: "A foreign entity that would qualify under one of the above if established in Australia" },
  { value: "investing-over-500k", label: "Investing at least AUD 500,000 in this offer" },
  { value: "accountant-certificate-provided", label: "A qualified accountant certifies net assets ≥ AUD 2.5m or gross income ≥ AUD 250,000 for two years" },
];

// ---------------------------------------------------------------------------------------------------------------
// Conditions
// ---------------------------------------------------------------------------------------------------------------

const isEmpty = (v: unknown) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
export { isEmpty };

function condValue(c: Cond, values: Values, ctx: StepContext): unknown {
  if (c.field === "$accountType") return ctx.accountType;
  if (c.field === "$entityType") return ctx.entityType;
  if (c.field === "$workflow") return ctx.workflowKey;
  return values[c.field];
}

export function condHolds(c: Cond, values: Values, ctx: StepContext): boolean {
  const v = condValue(c, values, ctx);
  if (c.truthy) return v === true || v === "yes" || (!isEmpty(v) && v !== false && v !== "no");
  if (c.falsy) return v === false || v === "no";
  if ("eq" in c) return v === c.eq;
  if ("ne" in c) return v !== c.ne;
  if (c.in) return c.in.includes(v as never);
  return true;
}

export const fieldVisible = (f: FieldSpec, values: Values, ctx: StepContext) => !f.when || f.when.every((c) => condHolds(c, values, ctx));

export const visibleFields = (step: StepSpec, values: Values, ctx: StepContext) => step.fields.filter((f) => fieldVisible(f, values, ctx));

/** Human text of a field's condition (for agents and the schema view). */
export function describeWhen(when?: Cond[]): string | undefined {
  if (!when?.length) return undefined;
  return when
    .map((c) => {
      const f = c.field.replace(/^\$/, "account.");
      if (c.truthy) return `${f} is yes`;
      if (c.falsy) return `${f} is no`;
      if ("eq" in c) return `${f} = ${JSON.stringify(c.eq)}`;
      if ("ne" in c) return `${f} ≠ ${JSON.stringify(c.ne)}`;
      if (c.in) return `${f} in ${JSON.stringify(c.in)}`;
      return f;
    })
    .join(" and ");
}

// ---------------------------------------------------------------------------------------------------------------
// Validation (zod, built from the specs)
// ---------------------------------------------------------------------------------------------------------------

const IBAN = /^[A-Z]{2}\d{2}[A-Z0-9 ]{8,40}$/i;
const PHONE = /^\+?[0-9 ()\-.]{6,24}$/;

function baseSchema(f: FieldSpec): z.ZodType {
  switch (f.type) {
    case "email":
      return z.string().trim().pipe(z.email({ message: "Enter a valid email address" }));
    case "phone":
      return z.string().trim().regex(PHONE, "Enter a phone number with country code, e.g. +46 70 123 45 67");
    case "date":
      return z.iso.date({ message: "Enter a date as YYYY-MM-DD" });
    case "country":
      return z.string().regex(/^[A-Z]{2}$/, "Choose a country");
    case "iban":
      return z.string().trim().regex(IBAN, "Enter a valid IBAN (country code, check digits and account number)");
    case "number":
    case "percent": {
      let n = z.number({ message: "Enter a number" });
      const min = f.min ?? (f.type === "percent" ? 0 : undefined);
      const max = f.max ?? (f.type === "percent" ? 100 : undefined);
      if (min !== undefined) n = n.min(min, `Must be at least ${min}`);
      if (max !== undefined) n = n.max(max, `Must be at most ${max}`);
      return n;
    }
    case "yesno":
      return z.boolean({ message: "Choose yes or no" });
    case "confirm":
      return z.literal(true, { message: "Please confirm" });
    case "select":
    case "radio": {
      const vals = (f.options ?? []).map((o) => o.value);
      return z.string().refine((v) => !vals.length || vals.includes(v), "Choose one of the options");
    }
    case "checkboxes": {
      const vals = (f.options ?? []).map((o) => o.value);
      let a = z.array(z.string().refine((v) => !vals.length || vals.includes(v), "Unknown option"));
      if (f.minSelected) a = a.min(f.minSelected, f.minSelected === 1 ? "Tick at least one" : `Tick at least ${f.minSelected}`);
      return a;
    }
    case "list": {
      const shape: Record<string, z.ZodType> = {};
      for (const it of f.item ?? []) shape[it.key] = it.required ? requiredSchema(it) : optionalSchema(it);
      let a = z.array(z.object(shape).loose());
      if (f.min) a = a.min(f.min, `Add at least ${f.min} ${f.itemLabel ?? "entry"}`);
      if (f.max) a = a.max(f.max, `At most ${f.max} ${f.itemLabel ?? "entries"}`);
      return a;
    }
    case "textarea":
    case "text":
    default: {
      let s = z.string().trim();
      if (f.minLength) s = s.min(f.minLength, `Write at least ${f.minLength} characters`);
      if (f.maxLength) s = s.max(f.maxLength, `At most ${f.maxLength} characters`);
      return s;
    }
  }
}

/** Required when visible: empty → "Required" (or a field-specific message); otherwise the type's own checks. */
function requiredSchema(f: FieldSpec): z.ZodType {
  const msg = f.type === "yesno" ? "Choose yes or no" : f.type === "confirm" ? "Please confirm" : f.type === "list" ? `Add at least one ${f.itemLabel ?? "entry"}` : f.type === "checkboxes" ? "Tick at least one" : "Required";
  return z.any().superRefine((v, ctx) => {
    if (isEmpty(v) || (f.type === "confirm" && v !== true)) {
      ctx.addIssue({ code: "custom", message: msg });
      return;
    }
    const r = baseSchema(f).safeParse(v);
    if (!r.success) for (const i of r.error.issues) ctx.addIssue({ code: "custom", message: i.message, path: i.path as (string | number)[] });
  });
}

/** Optional: empty passes; a given value must still be well-formed. */
function optionalSchema(f: FieldSpec): z.ZodType {
  return z.any().superRefine((v, ctx) => {
    if (isEmpty(v)) return;
    const r = baseSchema(f).safeParse(v);
    if (!r.success) for (const i of r.error.issues) ctx.addIssue({ code: "custom", message: i.message, path: i.path as (string | number)[] });
  }).optional();
}

export interface FieldIssue {
  field: string;
  message: string;
}

/** A zod object schema for the fields visible with these answers. */
export function stepSchema(step: StepSpec, values: Values, ctx: StepContext) {
  const shape: Record<string, z.ZodType> = {};
  for (const f of visibleFields(step, values, ctx)) shape[f.key] = f.required ? requiredSchema(f) : optionalSchema(f);
  return z.object(shape).loose();
}

/** Validate a step's answers: field issues (format + required) and the step's own cross-field rules. */
export function validateStepValues(step: StepSpec, values: Values, ctx: StepContext): { issues: FieldIssue[]; missing: string[] } {
  if (step.kind === "summary" && !step.fields.length) return { issues: [], missing: [] };
  // Every visible field is present (null when unanswered) so required fields report their own message.
  const input: Values = { ...Object.fromEntries(visibleFields(step, values, ctx).map((f) => [f.key, null])), ...values };
  const r = stepSchema(step, values, ctx).safeParse(input);
  const issues: FieldIssue[] = [];
  if (!r.success) {
    for (const i of r.error.issues) {
      const field = i.path.map(String).join(".") || "input";
      if (!issues.some((x) => x.field === field)) issues.push({ field, message: i.message.startsWith("Invalid input: expected") ? "Required" : i.message });
    }
  }
  for (const iss of STEP_RULES[step.id.replace(/^legal-entity-trust-entity-trustee-/, "legal-entity-")]?.(values, ctx) ?? []) if (!issues.some((x) => x.field === iss.field)) issues.push(iss);
  const missing = visibleFields(step, values, ctx)
    .filter((f) => f.required && isEmpty(values[f.key]))
    .map((f) => f.key);
  return { issues, missing };
}

// Cross-field rules (vault-repo validations/*: UBO sums, unique tax residencies, elective criteria, PEP).
const STEP_RULES: Record<string, (v: Values, ctx: StepContext) => FieldIssue[]> = {
  "legal-entity-beneficial-owners": (v) => {
    const owners = (Array.isArray(v.owners) ? v.owners : []) as { pct?: number; name?: string }[];
    const total = owners.reduce((a, o) => a + (Number(o.pct) || 0), 0);
    const out: FieldIssue[] = [];
    if (v.hasBeneficialOwners === true && total > 100.0001) out.push({ field: "owners", message: `Ownership adds up to ${total}% — it cannot exceed 100%` });
    const names = owners.map((o) => (o.name ?? "").trim().toLowerCase()).filter(Boolean);
    if (new Set(names).size !== names.length) out.push({ field: "owners", message: "The same person is listed twice" });
    return out;
  },
  "individual-tax-residency": (v) => uniqueCountries(v.residencies, "residencies"),
  "legal-entity-tax-residency": (v) => uniqueCountries(v.residencies, "residencies"),
  "legal-entity-trust-individual-trustee-tax-residency": (v) => uniqueCountries(v.residencies, "residencies"),
  "individual-investor-category": (v) =>
    v.category === "professional-investor-upon-request" && Array.isArray(v.electiveCriteria) && v.electiveCriteria.length < 2 ? [{ field: "electiveCriteria", message: "A professional investor upon request must meet at least two criteria" }] : [],
};

function uniqueCountries(list: unknown, field: string): FieldIssue[] {
  const rows = (Array.isArray(list) ? list : []) as { country?: string; tin?: string; noTinReason?: string }[];
  const cs = rows.map((r) => r.country).filter(Boolean);
  const out: FieldIssue[] = [];
  if (new Set(cs).size !== cs.length) out.push({ field, message: "Each country of tax residence only once" });
  rows.forEach((r, i) => {
    if (r.country && !r.tin && !r.noTinReason) out.push({ field: `${field}.${i}.tin`, message: `Enter the TIN for ${countryName(r.country)} or explain why there is none` });
  });
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Display
// ---------------------------------------------------------------------------------------------------------------

/** A field value as text for summaries ("Yes", "Sweden", option labels, list counts). */
export function displayValue(f: FieldSpec, v: unknown): string {
  if (isEmpty(v)) return "—";
  switch (f.type) {
    case "yesno":
      return v === true ? "Yes" : v === false ? "No" : String(v);
    case "confirm":
      return v === true ? "Confirmed" : "—";
    case "country":
      return countryName(v);
    case "select":
    case "radio":
      return f.options?.find((o) => o.value === v)?.label ?? String(v);
    case "checkboxes":
      return (v as string[]).map((x) => f.options?.find((o) => o.value === x)?.label ?? x).join("; ");
    case "percent":
      return `${v}%`;
    case "list": {
      const rows = v as Values[];
      return rows
        .map((r) =>
          (f.item ?? [])
            .filter((it) => !isEmpty(r[it.key]))
            .map((it) => displayValue(it, r[it.key]))
            .filter((x, i, all) => all.indexOf(x) === i)
            .slice(0, 4)
            .join(", "),
        )
        .join(" · ");
    }
    default:
      return String(v);
  }
}

/** The JSON view of a field for agents (no functions). */
export function fieldSchemaJson(f: FieldSpec): Record<string, unknown> {
  return {
    key: f.key,
    label: f.label,
    type: f.type,
    required: Boolean(f.required),
    ...(f.options ? { options: f.options.map((o) => o.value), optionLabels: Object.fromEntries(f.options.map((o) => [o.value, o.label])) } : {}),
    ...(f.when ? { shownWhen: describeWhen(f.when) } : {}),
    ...(f.hint ? { hint: f.hint } : {}),
    ...(f.item ? { item: f.item.map(fieldSchemaJson), itemLabel: f.itemLabel } : {}),
    ...(f.min !== undefined ? { min: f.min } : {}),
    ...(f.max !== undefined ? { max: f.max } : {}),
    ...(f.minSelected ? { minSelected: f.minSelected } : {}),
    ...(f.prefill ? { prefillable: true } : {}),
    format: FORMAT_HINT[f.type],
  };
}

const FORMAT_HINT: Partial<Record<FieldType, string>> = {
  date: "YYYY-MM-DD",
  country: "ISO 3166-1 alpha-2 code, e.g. SE",
  yesno: "boolean true/false",
  confirm: "boolean true",
  percent: "number 0–100",
  number: "number",
  checkboxes: "array of option values",
  list: "array of objects with the item fields",
  iban: "IBAN, e.g. SE45 5000 0000 0583 9825 7466",
  phone: "international format, e.g. +46 70 123 45 67",
};
