import "server-only";
import { z } from "zod";
import type { CitedReadValue, DocumentReadMode, KycDocType } from "../types";
import { readCitedDocument, readScannedPdf, TRANSCRIPT_INSTRUCTION, trackStreamedAnswer } from "./cited-pdf-read";
import type { LoadedDocument } from "./files";
import { isoDate, orNull, text } from "./normalise";
import { citedValueInstructions, CitedValueSchema, type CitedValueType, type PageTextItems, toParsedValue, unverified } from "./pdf-text-layer";
import type { CitedFieldKind } from "./verify-cited-value";

/**
 * KYC facts from one identity / address / company / tax / bank / trust document — after ROYC account-setup-prefill
 * and ai-kyc (extract-kyc-from-documents), on the portal's cited-read pipeline: the PDF plus its text items go to the
 * model, every value comes back with the text items that print it, and each value is verified against the PDF text
 * (verify-cited-value.ts). A scan without a text layer falls back to an uncited read (values marked unverified).
 * The onboarding service maps these facts onto workflow step fields as prefill suggestions.
 */

const CodedValueSchema = CitedValueSchema.extend({ code: z.string().nullable() });
type CodedValueType = z.infer<typeof CodedValueSchema>;

type Spec = { kind: CitedFieldKind | "coded"; normalise: (v: string) => string | null; describe: string };

const iso2 = (v: string) => (/^[A-Za-z]{2}$/.test(v.trim()) ? v.trim().toUpperCase() : null);
const oneOf = (codes: readonly string[]) => (v: string) => (codes.includes(v.trim()) ? v.trim() : codes.find((c) => c.toLowerCase() === v.trim().toLowerCase()) ?? null);
const upper = (max: number) => (v: string) => text(max)(v)?.toUpperCase() ?? null;

export const KYC_DOC_TYPES: KycDocType[] = [
  "passport",
  "national_id",
  "drivers_license",
  "proof_of_address",
  "bank_statement",
  "certificate_of_incorporation",
  "register_extract",
  "shareholder_register",
  "articles_of_association",
  "authorised_signatory_list",
  "trust_deed",
  "foundation_charter",
  "w8ben",
  "w8bene",
  "w9",
  "tax_residency_certificate",
  "source_of_wealth_evidence",
  "other",
];
const FATCA = ["activeNffe", "passiveNffe", "participatingFfi", "registeredDeemedCompliantFfi", "exemptBeneficialOwner", "other"] as const;
const SOW = ["employment_income", "business_activity", "corporate_dividends", "dividends", "investments", "proceeds_of_sale", "inheritance", "savings", "equity_capital", "bank_loans", "other"] as const;
export const PERSON_ROLES = ["director", "chair", "managing_director", "board_member", "signatory", "shareholder", "settlor", "trustee", "protector", "beneficiary", "account_holder", "other"] as const;

/** Read key → what the model reports. Key order is the order the answer streams in. */
const FIELDS = {
  // identity documents
  surname: { kind: "text", normalise: text(120), describe: "identity document: the holder's surname(s) as printed in the visual zone (not the machine-readable zone)." },
  givenNames: { kind: "text", normalise: text(120), describe: "identity document: the holder's given name(s)." },
  dateOfBirth: { kind: "date", normalise: isoDate, describe: "identity document or tax form: the holder's date of birth." },
  placeOfBirth: { kind: "text", normalise: text(120), describe: "identity document: place of birth." },
  nationality: { kind: "coded", normalise: iso2, describe: "identity document: nationality; code its ISO 3166-1 alpha-2 code." },
  documentNumber: { kind: "text", normalise: upper(40), describe: "identity document: the passport / ID card number." },
  expiryDate: { kind: "date", normalise: isoDate, describe: "identity document or tax form: date of expiry (a W-8 form has none: null)." },
  issuingCountry: { kind: "coded", normalise: iso2, describe: "identity document: issuing state; code ISO 3166-1 alpha-2." },
  // address / bank / dated documents
  holderName: { kind: "text", normalise: text(200), describe: "the person or entity the document is addressed to / issued for (account holder, invoice recipient, beneficial owner on a tax form), exactly as printed." },
  address: { kind: "text", normalise: text(300), describe: "the holder's residential or registered address as printed (street, postcode and city on one line; join lines with ', ')." },
  addressCountry: { kind: "coded", normalise: iso2, describe: "the country of that address; code ISO 3166-1 alpha-2 (a Swedish postcode and city is SE)." },
  documentDate: { kind: "date", normalise: isoDate, describe: "the issue / statement / invoice / signature date of the document." },
  bankName: { kind: "text", normalise: text(120), describe: "bank statement: the bank's name." },
  iban: { kind: "text", normalise: upper(42), describe: "bank statement: the account's IBAN as printed." },
  bic: { kind: "text", normalise: upper(11), describe: "bank statement: BIC / SWIFT code." },
  accountCurrency: { kind: "coded", normalise: (v) => (/^[A-Za-z]{3}$/.test(v.trim()) ? v.trim().toUpperCase() : null), describe: "bank statement: the account currency; code its ISO 4217 code." },
  // entity documents
  entityName: { kind: "text", normalise: text(200), describe: "company / trust / foundation document: the registered name of the entity (or the trust's name)." },
  registrationNumber: { kind: "text", normalise: text(60), describe: "company document: registration / organisation number as printed." },
  incorporationCountry: { kind: "coded", normalise: iso2, describe: "company or trust document: country of registration / incorporation (for a trust: the governing law's country); code ISO 3166-1 alpha-2." },
  registrationAuthority: { kind: "text", normalise: text(120), describe: "company document: the register or authority that issued it (e.g. Bolagsverket)." },
  dateOfIncorporation: { kind: "date", normalise: isoDate, describe: "company document: date of registration / incorporation; trust deed: the date of the deed." },
  legalForm: { kind: "text", normalise: text(120), describe: "company document: the legal form as printed (e.g. Aktiebolag)." },
  businessActivity: { kind: "text", normalise: text(300), describe: "company document: the registered business activity / objects." },
  // tax forms
  usPerson: { kind: "coded", normalise: oneOf(["yes", "no"]), describe: "tax form: whether the beneficial owner is a US person. A W-8BEN / W-8BEN-E certifies NOT a US person (code no; cite the form title); a W-9 a US person (code yes)." },
  usTin: { kind: "text", normalise: text(30), describe: "tax form: US TIN (SSN, ITIN or EIN) if printed." },
  taxResidenceCountry: { kind: "coded", normalise: iso2, describe: "tax form or certificate: the country of tax residence (W-8BEN line 9 / W-8BEN-E country of incorporation or residence); code ISO 3166-1 alpha-2." },
  foreignTin: { kind: "text", normalise: text(40), describe: "tax form: the foreign (non-US) tax identification number." },
  fatcaStatus: { kind: "coded", normalise: oneOf(FATCA), describe: `W-8BEN-E: the Chapter 4 (FATCA) status as printed; code one of ${FATCA.join(", ")}.` },
  giin: { kind: "text", normalise: upper(19), describe: "W-8BEN-E: the GIIN, if printed." },
  // source of wealth
  sourceOfWealth: { kind: "text", normalise: text(1500), describe: "source-of-wealth evidence: one or two sentences, as printed, that state where the wealth comes from." },
  sourceOfWealthCategory: { kind: "coded", normalise: oneOf(SOW), describe: `source-of-wealth evidence: cite the sentence; code the main source as one of ${SOW.join(", ")}.` },
  // trusts
  settlor: { kind: "text", normalise: text(200), describe: "trust deed: the settlor's name." },
  trustPurpose: { kind: "text", normalise: text(300), describe: "trust deed: the purpose / objects of the trust, briefly as printed." },
  beneficiaryClass: { kind: "text", normalise: text(300), describe: "trust deed: the class of beneficiaries as printed (e.g. the settlor's children and remoter issue)." },
} satisfies Record<string, Spec>;

export type KycReadKey = keyof typeof FIELDS;
export const KYC_READ_KEYS = Object.keys(FIELDS) as KycReadKey[];
const spec = (k: KycReadKey): Spec => FIELDS[k];

export interface KycPerson {
  name: CitedReadValue;
  role: string | null;
  ownershipPct: CitedReadValue;
  nationality: CitedReadValue;
  dateOfBirth: CitedReadValue;
}

export interface KycRead {
  fileId: string;
  fileName: string;
  mode: DocumentReadMode;
  readable: boolean;
  documentType: KycDocType | null;
  values: Partial<Record<KycReadKey, CitedReadValue>>;
  persons: KycPerson[];
  readAt: string;
}

// ---------- prompts ----------

const SCOPE = `The document was uploaded for the KYC (know-your-customer) onboarding of an investment account at Nordhavn Private Bank: an identity document (passport, ID card), a proof of address (utility bill, bank letter), a bank statement, a company register extract or certificate of incorporation, a shareholder register, articles of association, an authorised signatory list, a trust deed or foundation charter, a US tax form (W-8BEN, W-8BEN-E, W-9), a tax residency certificate, or source-of-wealth evidence. One document prints only some of the values below: answer null for the rest.

Report only what the document prints about its holder (the person or entity it identifies). Pre-printed labels, instructions and form text are not values. A checkbox counts only when ticked ("[X]", "☒", "✓").`;

const PERSONS = (cited: boolean) =>
  `- persons: the natural persons and companies the document names in a role: directors, chair, managing director, board members, authorised signatories, shareholders (with their ownership), settlor, trustees, protector, beneficiaries. For each: name${cited ? " (cited)" : ""}, role (your own choice: one of ${PERSON_ROLES.join(", ")}), ownershipPct${cited ? " (cited; value a number 0–100, or null)" : " (number 0–100 or null)"}, nationality${cited ? " (cited as printed; code ISO 3166-1 alpha-2)" : " (ISO alpha-2)"}, dateOfBirth${cited ? " (cited, YYYY-MM-DD)" : ""}. A person in several roles appears once per role. Empty for identity, address, bank and tax documents.`;

const DOCTYPE = `- documentType: your own classification of the document, exactly one of: ${KYC_DOC_TYPES.join(", ")}.`;

const fieldList = (cited: boolean) =>
  KYC_READ_KEYS.map((k) => `- ${k}: ${spec(k).describe}${spec(k).kind === "coded" && cited ? " value, sourceText, page and itemIds cite what the document prints; code is your normalised answer." : ""}`).join("\n");

const readSystemPrompt = (source: "pdf" | "text") => `You read one KYC document for Nordhavn Private Bank's investor onboarding and report where each value is printed, so an advisor can check every value against the document.

${SCOPE}

${citedValueInstructions({ document: "document", source, whenPrintedTwice: "When a value is printed more than once, cite the occurrence in the visual zone or the section that asks for it (not a machine-readable line)." })}

Report:
- readable: false only when the document cannot be read at all.
${DOCTYPE}
${fieldList(true)}
${PERSONS(true)}

Value formats: dates YYYY-MM-DD (convert "07 MAY 1965" → 1965-05-07); percentages a plain decimal without %. null when the document does not print the value — never guess or compute one.`;

const SCAN_SYSTEM_PROMPT = `You read one scanned KYC document for Nordhavn Private Bank's investor onboarding and extract its values.

${SCOPE}

FIELDS
- readable: false only when the document cannot be read at all.
${DOCTYPE}
${KYC_READ_KEYS.map((k) => `- ${k}: ${spec(k).describe}${spec(k).kind === "coded" ? " Answer the code." : ""}`).join("\n")}
${PERSONS(false)}
- ${TRANSCRIPT_INSTRUCTION}

Dates YYYY-MM-DD. If the document does not state a value, answer null — never guess.`;

// ---------- schemas ----------

// A document prints only some facts: the model may answer a whole fact as null.
const citedShape = Object.fromEntries(KYC_READ_KEYS.map((k) => [k, (spec(k).kind === "coded" ? CodedValueSchema : CitedValueSchema).nullable()])) as Record<KycReadKey, z.ZodNullable<typeof CitedValueSchema | typeof CodedValueSchema>>;
const CitedAnswerSchema = z.object({
  readable: z.boolean(),
  documentType: z.string().nullable(),
  ...citedShape,
  persons: z
    .array(z.object({ name: CitedValueSchema, role: z.string().nullable(), ownershipPct: CitedValueSchema.nullable(), nationality: CodedValueSchema.nullable(), dateOfBirth: CitedValueSchema.nullable() }))
    .nullable(),
});
type CitedAnswer = { readable: boolean; documentType: string | null; persons: { name: CitedValueType; role: string | null; ownershipPct: CitedValueType | null; nationality: CodedValueType | null; dateOfBirth: CitedValueType | null }[] | null } & Record<KycReadKey, CodedValueType | CitedValueType | null>;

const ScanAnswerSchema = z.object({
  readable: z.boolean().nullable(),
  documentType: z.string().nullable(),
  ...(Object.fromEntries(KYC_READ_KEYS.map((k) => [k, z.string().nullable()])) as Record<KycReadKey, z.ZodNullable<z.ZodString>>),
  persons: z.array(z.object({ name: z.string().nullable(), role: z.string().nullable(), ownershipPct: z.string().nullable(), nationality: z.string().nullable(), dateOfBirth: z.string().nullable() })).nullable(),
  transcript: z.string().nullable(),
});
type ScanAnswer = z.infer<typeof ScanAnswerSchema>;

// ---------- reading ----------

/** A coded value: the printed text is checked where cited; the stored value is the code. */
function codedValue(answer: CodedValueType, normalise: (v: string) => string | null, pages: PageTextItems[]): CitedReadValue {
  const shown = answer.sourceText ?? answer.value;
  const printed = toParsedValue({ value: shown, sourceText: shown, page: answer.page, itemIds: answer.itemIds }, "text", pages, orNull(shown, text(500)));
  const code = orNull(answer.code ?? answer.value, normalise);
  if (code === null) return { ...printed, value: null, verification: shown === null ? "not-stated" : "unparsed" };
  return { ...printed, value: code, sourceText: shown };
}

const NONE: CitedValueType = { value: null, sourceText: null, page: null, itemIds: [] };
const NONE_CODED: CodedValueType = { ...NONE, code: null };

function citedField(key: KycReadKey, answer: CitedValueType | CodedValueType | null | undefined, pages: PageTextItems[]): CitedReadValue {
  if (!answer) return unverified(null);
  const s = spec(key);
  if (s.kind === "coded") return codedValue(answer as CodedValueType, s.normalise, pages);
  return toParsedValue(answer, s.kind, pages, orNull(answer.value, s.normalise));
}

const pctNorm = (v: string) => {
  const n = Number(v.replace(/[%\s]/g, "").replace(",", "."));
  return Number.isFinite(n) && n >= 0 && n <= 100 ? String(n) : null;
};

const docTypeOf = (v: string | null | undefined): KycDocType | null => (v ? ((KYC_DOC_TYPES as string[]).includes(v.trim()) ? (v.trim() as KycDocType) : "other") : null);
const roleOf = (v: string | null | undefined) => (v && (PERSON_ROLES as readonly string[]).includes(v.trim()) ? v.trim() : v ? "other" : null);

export type KycReadEmit = (e: { type: "text-layer"; pages: number; items: number } | { type: "extracting" } | { type: "field"; key: string } | { type: "line"; index: number }) => void;

/** Read one KYC document: cited when it has a text layer, an uncited scan read otherwise. */
export async function readKycDocument(doc: LoadedDocument, emit: KycReadEmit = () => {}): Promise<KycRead> {
  const track = trackStreamedAnswer(KYC_READ_KEYS, "ownershipPct", emit);
  const read = await readCitedDocument(doc, {
    schema: CitedAnswerSchema,
    instructions: readSystemPrompt(doc.pdf ? "pdf" : "text"),
    userPrompt: (items) => `File name: ${doc.file.name}\n\nText items:\n${items}`,
    maxOutputTokens: 16_000,
    onTextLayer: (layer) => emit({ type: "text-layer", ...layer }),
    onJsonText: track,
  });
  if (read) {
    const a = read.output as unknown as CitedAnswer;
    const values: Partial<Record<KycReadKey, CitedReadValue>> = {};
    for (const k of KYC_READ_KEYS) {
      const v = citedField(k, a[k], read.pages);
      if (v.value !== null || v.sourceText) values[k] = v;
    }
    return {
      fileId: doc.file.id,
      fileName: doc.file.name,
      mode: doc.pdf ? "cited" : "text",
      readable: a.readable,
      documentType: docTypeOf(a.documentType),
      values,
      persons: (a.persons ?? [])
        .map((p) => ({
          name: toParsedValue(p.name, "text", read.pages, orNull(p.name.value, text(200))),
          role: roleOf(p.role),
          ownershipPct: toParsedValue(p.ownershipPct ?? NONE, "number", read.pages, orNull(p.ownershipPct?.value, pctNorm)),
          nationality: codedValue(p.nationality ?? NONE_CODED, iso2, read.pages),
          dateOfBirth: toParsedValue(p.dateOfBirth ?? NONE, "date", read.pages, orNull(p.dateOfBirth?.value, isoDate)),
        }))
        .filter((p) => p.name.value),
      readAt: new Date().toISOString(),
    };
  }
  if (!doc.pdf) throw new Error("The document has no text to read");
  // A scan: read without citations; every value is unverified.
  const scan = (await readScannedPdf(doc, { schema: ScanAnswerSchema, instructions: SCAN_SYSTEM_PROMPT, userPrompt: `File name: ${doc.file.name}. Read the document.` })) as ScanAnswer;
  const values: Partial<Record<KycReadKey, CitedReadValue>> = {};
  for (const k of KYC_READ_KEYS) {
    const raw = scan[k];
    const v = raw === null || raw === undefined ? null : spec(k).normalise(raw);
    if (v !== null) values[k] = unverified(v);
  }
  if (scan.transcript) {
    doc.file.text = scan.transcript;
    doc.file.textSource = "pdf_ai";
  }
  return {
    fileId: doc.file.id,
    fileName: doc.file.name,
    mode: "scan",
    readable: scan.readable !== false,
    documentType: docTypeOf(scan.documentType),
    values,
    persons: (scan.persons ?? [])
      .filter((p) => p.name)
      .map((p) => ({ name: unverified(p.name), role: roleOf(p.role), ownershipPct: unverified(p.ownershipPct ? pctNorm(p.ownershipPct) : null), nationality: unverified(p.nationality ? iso2(p.nationality) : null), dateOfBirth: unverified(p.dateOfBirth ? isoDate(p.dateOfBirth) : null) })),
    readAt: new Date().toISOString(),
  };
}

// ---------- classification (fast, from the text layer; the read's own documentType refines it) ----------

const RULES: [KycDocType, RegExp][] = [
  ["w8bene", /W-?8\s?BEN-?E\b|beneficial owner for united states tax withholding and reporting \(entities\)/i],
  ["w8ben", /W-?8\s?BEN\b|beneficial owner for united states tax withholding and reporting \(individuals\)/i],
  ["w9", /\bW-?9\b|request for taxpayer identification number/i],
  ["passport", /\bpassport\b|\bpass\b.*\bport\b|^P<[A-Z]{3}/im],
  ["national_id", /national identity card|identity card|ID-kort|nationellt id/i],
  ["drivers_license", /driving licen[cs]e|driver'?s licen[cs]e|körkort|kørekort/i],
  ["trust_deed", /deed of trust|trust deed|declaration of trust|settlement deed/i],
  ["foundation_charter", /foundation charter|statutes of the foundation|stiftelseurkund/i],
  ["shareholder_register", /shareholder register|register of (members|shareholders)|aktiebok|share register/i],
  ["authorised_signatory_list", /authori[sz]ed signator(y|ies) list|list of authori[sz]ed signatories|specimen signatures/i],
  ["articles_of_association", /articles of association|bolagsordning|vedtægter|constitution of/i],
  ["register_extract", /registreringsbevis|register extract|certificate of registration|handelsregister|companies house|bolagsverket|erhvervsstyrelsen|brønnøysund/i],
  ["certificate_of_incorporation", /certificate of incorporation/i],
  ["tax_residency_certificate", /certificate of (tax )?residence|tax residency certificate|hemvistintyg/i],
  ["source_of_wealth_evidence", /source of wealth|source of funds|origin of (the )?(wealth|funds)/i],
  ["bank_statement", /account statement|bank statement|kontoutdrag|kontoudtog|statement of account/i],
  ["proof_of_address", /invoice|utility|electricity|district heating|faktura|supply address|council tax/i],
];

/** Classify a KYC document from its file name and text layer; null when nothing matches. */
export function classifyKycDocument(fileName: string, text: string): KycDocType | null {
  const head = `${fileName}\n${text.slice(0, 4000)}`;
  for (const [t, re] of RULES) if (re.test(head)) return t;
  return null;
}
