import "server-only";
import { audit } from "../audit";
import { db, newId } from "../db";
import { ADVISOR, ADVISOR2, GP, SEED_ACTOR, ago, agoIso, chance, int, pick, rand, sid, userAt } from "./kit";
import type {
  AccountStatus,
  AccountType,
  Actor,
  BankAccount,
  Currency,
  EntityType,
  InvestmentAccount,
  Investor,
  KycSummary,
  RiskProfile,
  Segment,
  WorkflowKey,
} from "../types";
import { baseSequence } from "../workflows";
import { seedDocument } from "./pdf";

// ---------- plans ----------

export interface AccountPlan {
  id?: string;
  type: AccountType;
  entityType?: EntityType;
  /** Holder name; defaults to the investor's name. */
  name?: string;
  workflow: WorkflowKey;
  status: AccountStatus;
  /** Fraction of steps completed for onboarding/draft/changes_requested accounts. */
  progress?: number;
  /** Days since the onboarding was last touched. */
  idleDays?: number;
  /** Days since the account was created. */
  ageDays?: number;
  changeRequest?: { message: string; fields?: string[]; daysAgo: number };
  /** Number of holdings the portfolio seed should give this account (approved accounts only). */
  holdings?: number;
  currency?: Currency;
  pep?: boolean;
  /** KYC documents to generate (kycType list) — for prefill / pre-check demos. */
  kycDocs?: ("passport" | "proof_of_address" | "register_extract" | "shareholder_register" | "w8bene" | "trust_deed")[];
  /** Planted issue for the KYC pre-check demo. */
  issue?: "expired_passport" | "ubo_sum" | "old_address";
  prefill?: boolean;
  ubos?: { name: string; pct: number; country: string; pep?: boolean }[];
  /** Fixed identity (so the sample KYC PDFs in samples/kyc match the seeded answers). */
  dateOfBirth?: string;
  tin?: string;
  /** Steps left empty although they fall in the completed range (e.g. holder details, so prefill has work to do). */
  blankSteps?: string[];
}

export interface InvestorPlan {
  id?: string;
  name: string;
  type: "person" | "organization";
  country: string;
  segment: Segment;
  risk: RiskProfile;
  status: Investor["status"];
  assets: number;
  liquidity: Investor["liquidityNeeds"];
  objectives: string;
  tags?: string[];
  advisor?: "advisor" | "advisor2";
  username?: string;
  email?: string;
  accounts: AccountPlan[];
  ageDays?: number;
  members?: { name: string; role: "owner" | "viewer" | "signatory" }[];
}

const LANG: Record<string, Investor["language"]> = { DK: "da", SE: "sv", NO: "no", DE: "de", CH: "de", GB: "en" };
const CCY: Record<string, Currency> = { DK: "EUR", SE: "EUR", NO: "EUR", DE: "EUR", CH: "CHF", GB: "GBP" };
const CITY: Record<string, [string, string]> = {
  DK: ["Strandvejen 112, 2900 Hellerup", "Denmark"],
  SE: ["Strandvägen 27, 114 56 Stockholm", "Sweden"],
  NO: ["Bygdøy allé 18, 0262 Oslo", "Norway"],
  DE: ["Elbchaussee 214, 22605 Hamburg", "Germany"],
  CH: ["Seefeldstrasse 45, 8008 Zürich", "Switzerland"],
  GB: ["14 Cheyne Walk, London SW3 5RA", "United Kingdom"],
};
const TIN = (country: string, seed: number) =>
  ({ DK: `${String(100000 + (seed % 899999)).padStart(6, "0")}-${1000 + (seed % 8999)}`, SE: `19${60 + (seed % 30)}0${1 + (seed % 9)}12-${1000 + (seed % 8999)}`, NO: `${10000000000 + seed * 7919}`.slice(0, 11), DE: `${12000000000 + seed * 104729}`.slice(0, 11), CH: `756.${1000 + (seed % 8999)}.${1000 + ((seed * 7) % 8999)}.${10 + (seed % 89)}`, GB: `QQ${100000 + (seed % 899999)}C` })[country] ?? `${seed}`;

/** Personal tax ids derived from the date of birth (DK CPR, SE personnummer, NO fødselsnummer); other countries as before. */
function personalTin(country: string, dob: string, seed: number): string {
  const [y, m, d] = dob.split("-");
  const serial = String(1000 + (seed % 8999));
  if (country === "DK") return `${d}${m}${y.slice(2)}-${serial}`;
  if (country === "SE") return `${y}${m}${d}-${serial}`;
  if (country === "NO") return `${d}${m}${y.slice(2)}${String(10000 + (seed % 89999))}`;
  return TIN(country, seed);
}

/** Country-correct IBAN length (DK 18, SE 24, NO 15, DE 22, CH 21, GB 22) with valid mod-97 check digits. */
const IBAN_BBAN: Record<string, () => string> = {
  DK: () => `5299${digits(10)}`,
  SE: () => `6000${digits(16)}`,
  NO: () => `9710${digits(7)}`,
  DE: () => `50070010${digits(10)}`,
  CH: () => `08390${digits(12)}`,
  GB: () => `NHPB${digits(6)}${digits(8)}`,
};
function digits(n: number): string {
  let out = "";
  for (let k = 0; k < n; k++) out += String(int(0, 9));
  return out;
}
function seedIban(country: string): string {
  const cc = IBAN_BBAN[country] ? country : "DK";
  const bban = IBAN_BBAN[cc]();
  const num = `${bban}${cc}00`.replace(/[A-Z]/g, (ch) => String(ch.charCodeAt(0) - 55));
  let rem = 0;
  for (const ch of num) rem = (rem * 10 + Number(ch)) % 97;
  const iban = `${cc}${String(98 - rem).padStart(2, "0")}${bban}`;
  return iban.replace(/(.{4})/g, "$1 ").trim();
}
const BIC: Record<string, string> = { DK: "NHPBDKKK", SE: "NHPBSESS", NO: "NHPBNOKK", DE: "NHPBDEFF", CH: "NHPBCHZZ", GB: "NHPBGB2L" };

/** Email-safe ASCII for a name part: Schäfer → schaefer, Søren → soeren, Åsa → aasa. */
function asciiName(x: string): string {
  return x
    .toLowerCase()
    .replace(/ä|æ/g, "ae")
    .replace(/ö|ø/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/å/g, "aa")
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z]/g, "");
}

const OBJECTIVES = [
  "Long-term capital growth; comfortable with illiquidity for part of the portfolio.",
  "Diversify away from listed equities; steady income and inflation protection.",
  "Preserve capital in real terms with a moderate allocation to private markets.",
  "Build a private markets programme over 4–5 years with regular commitments.",
  "Generate regular income to fund philanthropic activities.",
];

const PERSONS: [string, string, Segment][] = [
  ["Lars Mikkelsen", "DK", "Private Banking"],
  ["Anders Kristensen", "DK", "Wealth Management"],
  ["Camilla Juhl", "DK", "Private Banking"],
  ["Henrik Dahl", "DK", "Wealth Management"],
  ["Freja Nørgaard", "DK", "Private Banking"],
  ["Johan Ekström", "SE", "Private Banking"],
  ["Elsa Bergqvist", "SE", "Wealth Management"],
  ["Oskar Nyberg", "SE", "Private Banking"],
  ["Maja Sjöberg", "SE", "Private Banking"],
  ["Ingrid Solberg", "NO", "Wealth Management"],
  ["Magnus Haugen", "NO", "Private Banking"],
  ["Kari Nilsen", "NO", "Private Banking"],
  ["Klaus Weber", "DE", "Wealth Management"],
  ["Anna Schäfer", "DE", "Private Banking"],
  ["Matthias Krüger", "DE", "Private Banking"],
  ["Laurent Favre", "CH", "Wealth Management"],
  ["Beatrice Keller", "CH", "Private Banking"],
  ["Oliver Bennett", "GB", "Wealth Management"],
  ["Charlotte Hughes", "GB", "Private Banking"],
  ["James Whitfield", "GB", "Private Banking"],
  ["Thomas Berg", "NO", "Private Banking"],
  ["Sara Lindgren", "SE", "Private Banking"],
  ["Peter Holm", "DK", "Private Banking"],
  ["Nina Vestergaard", "DK", "Wealth Management"],
  ["Astrid Lund", "NO", "Private Banking"],
  ["Viktor Hedlund", "SE", "Private Banking"],
  ["Mads Thomsen", "DK", "Private Banking"],
  ["Lukas Brandt", "DE", "Wealth Management"],
  ["Emma Clarke", "GB", "Private Banking"],
  ["Nils Aas", "NO", "Private Banking"],
  ["Ida Holmberg", "SE", "Wealth Management"],
  ["Rasmus Kjeldsen", "DK", "Private Banking"],
];

const ORGS: [string, string, EntityType, Segment][] = [
  ["Fjellheim Capital AS", "NO", "company", "Family Office"],
  ["Nørrebro Family Foundation", "DK", "foundation", "Family Office"],
  ["Ekström Invest AB", "SE", "company", "Family Office"],
  ["Solberg Holding AS", "NO", "company", "Wealth Management"],
  ["Weber Familienstiftung", "DE", "foundation", "Family Office"],
  ["Alpenrose Trust", "CH", "trust", "Family Office"],
  ["Bennett Family Trust", "GB", "trust", "Family Office"],
  ["Kattegat Pension Fund", "DK", "pension_fund", "Institutional"],
  ["Havblik Partners K/S", "DK", "partnership", "Family Office"],
  ["Krüger Beteiligungs GmbH", "DE", "company", "Wealth Management"],
  ["Thames Gate Holdings Ltd", "GB", "company", "Family Office"],
];

/** The plans: Erik and Sofia first (demo logins), then a spread over every status. */
function plans(): InvestorPlan[] {
  const out: InvestorPlan[] = [
    {
      id: "inv_lindqvist",
      name: "Erik Lindqvist",
      type: "person",
      country: "SE",
      segment: "Private Banking",
      risk: "growth",
      status: "active",
      assets: 6_500_000,
      liquidity: "medium",
      objectives: "Grow wealth over 10+ years; build a diversified private markets allocation of about 25% of investable assets. Interested in infrastructure and the energy transition.",
      tags: ["key-client", "infrastructure-interest"],
      advisor: "advisor",
      username: "investor",
      email: "erik.lindqvist@example.se",
      ageDays: 1500,
      members: [{ name: "Karin Lindqvist", role: "viewer" }],
      accounts: [
        { id: "acc_lindqvist_ind", type: "individual", workflow: "royc", status: "approved", holdings: 4, ageDays: 1480, kycDocs: ["passport", "proof_of_address"], dateOfBirth: "1965-05-07", tin: "19650507-4417" },
        {
          id: "acc_lindqvist_ab",
          type: "entity",
          entityType: "company",
          name: "Lindqvist Holding AB",
          workflow: "isquared-aut",
          status: "approved",
          holdings: 2,
          ageDays: 900,
          kycDocs: ["register_extract", "shareholder_register", "w8bene"],
          ubos: [
            { name: "Erik Lindqvist", pct: 70, country: "SE" },
            { name: "Karin Lindqvist", pct: 30, country: "SE" },
          ],
        },
        // Holder details left empty: "Fill in with AI" with the samples/kyc PDFs (passports, W-8BEN, bank statement) fills them.
        { id: "acc_lindqvist_joint", type: "joint", name: "Erik & Karin Lindqvist", workflow: "royc", status: "onboarding", progress: 0.35, idleDays: 3, ageDays: 9, kycDocs: ["passport", "proof_of_address"], prefill: true, dateOfBirth: "1965-05-07", tin: "19650507-4417", blankSteps: ["individual-account-holder-details"] },
      ],
    },
    {
      id: "inv_andersen",
      name: "Sofia Andersen",
      type: "person",
      country: "DK",
      segment: "Private Banking",
      risk: "balanced",
      status: "onboarding",
      assets: 1_200_000,
      liquidity: "medium",
      objectives: "Steady income and some growth; first private markets investment, interested in Aurora Private Credit.",
      tags: ["new-client"],
      advisor: "advisor2",
      username: "investor2",
      email: "sofia.andersen@example.dk",
      ageDays: 40,
      accounts: [
        {
          id: "acc_andersen_ind",
          type: "individual",
          workflow: "isquared-aut",
          status: "changes_requested",
          progress: 1,
          idleDays: 6,
          ageDays: 38,
          kycDocs: ["passport", "proof_of_address"],
          issue: "old_address",
          changeRequest: {
            message: "Your proof of address is dated more than three months ago. Please upload a recent utility bill or bank statement (issued within the last 3 months), and add your Danish CPR number as tax identification number.",
            fields: ["individual-account-holder-details.proofOfAddress", "individual-tax-residency.tin"],
            daysAgo: 6,
          },
        },
      ],
    },
  ];

  // Active clients with approved accounts and holdings.
  const persons = [...PERSONS];
  const orgs = [...ORGS];
  for (let i = 0; i < 18; i++) {
    const [name, country, segment] = persons.shift()!;
    const risk = pick(["conservative", "balanced", "balanced", "growth", "growth", "aggressive"] as const);
    const accounts: AccountPlan[] = [{ type: chance(0.2) ? "joint" : "individual", workflow: chance(0.6) ? "royc" : "isquared-aut", status: "approved", holdings: int(1, 3), ageDays: int(300, 1600) }];
    if (i % 3 === 0) accounts.push({ type: "individual", workflow: "isquared-aut", status: "approved", holdings: 1, ageDays: int(100, 500), name: `${name} (pension)` });
    out.push({ name, type: "person", country, segment, risk, status: "active", assets: Math.round((800_000 + rand() * 9_000_000) / 50_000) * 50_000, liquidity: pick(["low", "medium", "medium", "high"] as const), objectives: pick(OBJECTIVES), advisor: i % 3 === 0 ? "advisor2" : "advisor", ageDays: int(400, 1800), accounts });
  }
  for (let i = 0; i < 7; i++) {
    const [name, country, entityType, segment] = orgs.shift()!;
    out.push({
      name,
      type: "organization",
      country,
      segment,
      risk: pick(["balanced", "growth", "growth"] as const),
      status: "active",
      assets: Math.round((5_000_000 + rand() * 60_000_000) / 500_000) * 500_000,
      liquidity: pick(["low", "medium"] as const),
      objectives: pick(OBJECTIVES),
      advisor: i % 2 ? "advisor2" : "advisor",
      ageDays: int(500, 1800),
      members: [
        { name: `${pick(["Ole", "Lena", "Hans", "Eva", "Mark"])} ${name.split(" ")[0]}`, role: "owner" },
        { name: `${pick(["Ida", "Per", "Jens", "Sofie"])} ${pick(["Larsen", "Berg", "Moe", "Frank"])}`, role: "signatory" },
      ],
      accounts: [{ type: "entity", entityType, workflow: chance(0.5) ? "royc" : "isquared-aut", status: "approved", holdings: int(2, 3), ageDays: int(400, 1600) }],
    });
  }

  // Onboarding in progress (some stalled for weeks), drafts, submitted, changes requested, rejected, inactive.
  const onboarding: [number, number, number][] = [
    // progress, idleDays, ageDays
    [0.5, 21, 35],
    [0.25, 33, 45],
    [0.7, 2, 12],
    [0.15, 18, 20],
    [0.85, 1, 8],
  ];
  onboarding.forEach(([progress, idleDays, ageDays], k) => {
    const [name, country, segment] = persons.shift()!;
    out.push({ name, type: "person", country, segment, risk: pick(["balanced", "growth"] as const), status: "onboarding", assets: 900_000 + k * 350_000, liquidity: "medium", objectives: pick(OBJECTIVES), advisor: k % 2 ? "advisor2" : "advisor", ageDays: ageDays + 5, accounts: [{ type: "individual", workflow: k % 2 ? "isquared-aut" : "royc", status: "onboarding", progress, idleDays, ageDays }] });
  });
  {
    const [name, country, entityType, segment] = orgs.shift()!;
    out.push({ name, type: "organization", country, segment, risk: "balanced", status: "onboarding", assets: 25_000_000, liquidity: "low", objectives: pick(OBJECTIVES), advisor: "advisor", ageDays: 30, accounts: [{ type: "entity", entityType, workflow: "royc", status: "onboarding", progress: 0.4, idleDays: 16, ageDays: 28 }] });
  }
  {
    const [name, country, segment] = persons.shift()!;
    out.push({ name, type: "person", country, segment, risk: "conservative", status: "onboarding", assets: 600_000, liquidity: "high", objectives: pick(OBJECTIVES), advisor: "advisor2", ageDays: 4, accounts: [{ type: "individual", workflow: "royc", status: "draft", progress: 0, idleDays: 4, ageDays: 4 }] });
  }
  // Submitted (awaiting GP) — pre-check demo cases.
  {
    const [name, country, entityType, segment] = orgs.shift()!; // Krüger Beteiligungs GmbH
    out.push({
      name,
      type: "organization",
      country,
      segment,
      risk: "growth",
      status: "onboarding",
      assets: 18_000_000,
      liquidity: "low",
      objectives: pick(OBJECTIVES),
      advisor: "advisor",
      ageDays: 25,
      accounts: [
        {
          type: "entity",
          entityType,
          workflow: "isquared-aut",
          status: "submitted",
          progress: 1,
          idleDays: 2,
          ageDays: 22,
          kycDocs: ["register_extract", "shareholder_register"],
          issue: "ubo_sum",
          ubos: [
            { name: "Matthias Krüger", pct: 60, country: "DE" },
            { name: "Sabine Krüger", pct: 25, country: "DE" },
          ],
        },
      ],
    });
  }
  {
    const [name, country, segment] = persons.shift()!;
    out.push({ name, type: "person", country, segment, risk: "growth", status: "onboarding", assets: 2_400_000, liquidity: "medium", objectives: pick(OBJECTIVES), advisor: "advisor2", ageDays: 15, accounts: [{ type: "individual", workflow: "royc", status: "submitted", progress: 1, idleDays: 1, ageDays: 14, kycDocs: ["passport", "proof_of_address"], issue: "expired_passport" }] });
  }
  {
    const [name, country, segment] = persons.shift()!;
    out.push({ name, type: "person", country, segment, risk: "balanced", status: "onboarding", assets: 1_600_000, liquidity: "medium", objectives: pick(OBJECTIVES), advisor: "advisor", ageDays: 11, accounts: [{ type: "individual", workflow: "isquared-aut", status: "submitted", progress: 1, idleDays: 4, ageDays: 10, pep: true }] });
  }
  // Changes requested.
  {
    const [name, country, entityType, segment] = orgs.shift()!;
    out.push({
      name,
      type: "organization",
      country,
      segment,
      risk: "balanced",
      status: "onboarding",
      assets: 9_000_000,
      liquidity: "medium",
      objectives: pick(OBJECTIVES),
      advisor: "advisor2",
      ageDays: 50,
      accounts: [{ type: "entity", entityType, workflow: "royc", status: "changes_requested", progress: 1, idleDays: 19, ageDays: 48, changeRequest: { message: "Please provide the certified shareholder register showing the ultimate beneficial owners, and identification for the managing director.", fields: ["legal-entity-beneficial-owners"], daysAgo: 19 } }],
    });
  }
  // An active client with a second account whose onboarding needs changes.
  out[3].accounts.push({ type: "entity", entityType: "company", name: `${out[3].name.split(" ")[1]} Invest ApS`, workflow: "royc", status: "changes_requested", progress: 1, idleDays: 9, ageDays: 30, changeRequest: { message: "The W-8BEN-E form is missing; please upload a signed W-8BEN-E for the company.", fields: ["legal-entity-us-tax-status"], daysAgo: 9 } });
  // Rejected and inactive.
  {
    const [name, country, segment] = persons.shift()!;
    out.push({ name, type: "person", country, segment, risk: "aggressive", status: "inactive", assets: 500_000, liquidity: "high", objectives: pick(OBJECTIVES), advisor: "advisor", ageDays: 200, accounts: [{ type: "individual", workflow: "isquared-aut", status: "rejected", progress: 1, idleDays: 150, ageDays: 190 }] });
  }
  {
    const [name, country, segment] = persons.shift()!;
    out.push({ name, type: "person", country, segment, risk: "conservative", status: "inactive", assets: 700_000, liquidity: "high", objectives: pick(OBJECTIVES), advisor: "advisor2", ageDays: 1300, accounts: [{ type: "individual", workflow: "royc", status: "inactive", ageDays: 1290 }] });
  }
  // Invited (no accounts yet) — invites seeded in engagement.ts.
  for (let k = 0; k < 3; k++) {
    const [name, country, segment] = persons.shift() ?? ["Prospect " + k, "DK", "Private Banking"];
    out.push({ name, type: "person", country, segment, risk: "balanced", status: "invited", assets: 1_000_000 + k * 500_000, liquidity: "medium", objectives: "To be discussed.", advisor: k % 2 ? "advisor2" : "advisor", ageDays: 3 + k * 6, accounts: [] });
  }
  return out;
}

// ---------- step data ----------

function stepData(stepId: string, inv: Investor, acc: InvestmentAccount, k: KycSummary): Record<string, unknown> {
  const [street, countryName] = CITY[inv.country] ?? CITY.DK;
  switch (stepId) {
    case "account-type":
      return { accountType: acc.accountType, entityType: acc.entityType };
    case "individual-account-holder-details":
      return {
        firstName: acc.name.split(" ")[0],
        lastName: inv.name.split(" ").slice(-1)[0],
        dateOfBirth: k.dateOfBirth,
        nationality: inv.country,
        address: `${street}, ${countryName}`,
        email: inv.email,
        phone: inv.phone,
        ...(acc.accountType === "joint" ? { jointHolder: { name: k.holderNames[1], dateOfBirth: "1972-09-14", nationality: inv.country } } : {}),
      };
    case "individual-investor-category":
    case "legal-entity-investor-category":
      return { category: k.professionalStatus, label: k.investorCategory };
    case "individual-pep-status":
    case "legal-entity-pep-status":
      return { isPep: k.pep, details: k.pepDetails };
    case "individual-source-of-wealth":
    case "legal-entity-source-of-wealth":
      return { sources: [k.sourceOfWealth], description: k.sourceOfWealth };
    case "individual-fund-remittance":
    case "legal-entity-fund-remittance":
      return { bankName: k.bankAccount?.bankName, iban: k.bankAccount?.iban, bic: k.bankAccount?.bic, accountHolder: k.bankAccount?.holder };
    case "individual-us-tax-status":
    case "legal-entity-us-tax-status":
      return { usPerson: false, form: acc.accountType === "entity" ? "W-8BEN-E" : "W-8BEN" };
    case "individual-tax-residency":
    case "legal-entity-tax-residency":
      return { residencies: k.taxResidencies };
    case "legal-entity-entity-details":
    case "legal-entity-details":
      return { legalName: acc.name, registrationNumber: k.registrationNumber, incorporationCountry: k.incorporationCountry, registeredAddress: `${street}, ${countryName}`, entityType: acc.entityType };
    case "legal-entity-beneficial-owners":
      return { owners: k.ubos };
    case "legal-entity-controlling-persons":
    case "legal-entity-company-directors":
    case "legal-entity-authorised-signatories":
      return { persons: k.controllingPersons };
    case "legal-entity-crs-classification":
      return { crs: acc.entityType === "pension_fund" ? "Financial institution" : "Passive NFE", fatca: "Passive NFFE" };
    case "legal-entity-aml":
      return { businessActivity: "Holding and investment company", sourceOfFunds: k.sourceOfWealth, listed: false, regulated: acc.entityType === "pension_fund" };
    case "individual-professional-screening":
    case "legal-entity-professional-screening":
      return { status: k.professionalStatus, portfolioOver500k: true, experienceYears: 8 };
    default:
      return {};
  }
}

// ---------- seeding ----------

export const ACCOUNT_PLANS = new Map<string, AccountPlan>();

export async function seedInvestors() {
  const s = db();
  const all = plans();
  let clientNo = 1001;
  for (const p of all) {
    const id = p.id ?? sid("inv");
    const createdAt = agoIso(p.ageDays ?? 300);
    const first = asciiName(p.name.split(" ")[0]);
    const last = asciiName(p.name.split(" ").slice(-1)[0]);
    const inv: Investor = {
      id,
      clientNumber: `NH-${clientNo++}`,
      name: p.name,
      type: p.type,
      email: p.email ?? (p.type === "person" ? `${first}.${last}@example.${p.country.toLowerCase() === "gb" ? "co.uk" : p.country.toLowerCase()}` : `office@${first}${last}.example`),
      phone: `+${{ DK: 45, SE: 46, NO: 47, DE: 49, CH: 41, GB: 44 }[p.country] ?? 45} ${int(20, 99)} ${int(10, 99)} ${int(10, 99)} ${int(10, 99)}`,
      country: p.country,
      language: LANG[p.country] ?? "en",
      advisor: p.advisor ?? "advisor",
      status: p.status,
      segment: p.segment,
      riskProfile: p.risk,
      investmentObjectives: p.objectives,
      liquidityNeeds: p.liquidity,
      investableAssets: p.assets,
      tags: p.tags ?? [],
      members: (p.members ?? []).map((m) => ({ id: newId("mbr"), name: m.name, email: `${m.name.split(" ")[0].toLowerCase()}@example.com`, role: m.role, status: "active" as const })),
      username: p.username,
      createdAt,
      lastLoginAt: p.status === "active" || p.status === "onboarding" ? agoIso(int(0, 20)) : undefined,
      activity: [],
    };
    if (p.username) inv.members.unshift({ id: newId("mbr"), name: p.name, email: inv.email, role: "owner", username: p.username, status: "active" });
    s.investors.push(inv);
    const advisorActor: Actor = inv.advisor === "advisor2" ? ADVISOR2 : ADVISOR;
    audit({ actor: advisorActor }, "investor.create", "investor", id, id, `Client profile created for ${p.name}`, undefined, { at: createdAt });
    if (p.status !== "invited") {
      let accNo = 1;
      for (const ap of p.accounts) await seedAccount(inv, ap, accNo++, advisorActor);
    }
  }
}

async function seedAccount(inv: Investor, ap: AccountPlan, accNo: number, advisorActor: Actor) {
  const s = db();
  const id = ap.id ?? sid("acc");
  ACCOUNT_PLANS.set(id, ap);
  const name = ap.name ?? inv.name;
  const ageDays = ap.ageDays ?? 300;
  const seedNum = Math.floor(rand() * 1e6);
  const [street, countryName] = CITY[inv.country] ?? CITY.DK;
  const entity = ap.type === "entity";
  const ccy: Currency = ap.currency ?? CCY[inv.country] ?? "EUR";
  const bank: BankAccount = {
    id: newId("bnk"),
    bankName: "Nordhavn Private Bank",
    iban: seedIban(inv.country),
    bic: BIC[inv.country] ?? "NHPBDKKK",
    holder: name,
    currency: ccy,
    primary: true,
    verified: ap.status === "approved",
  };
  const dob = ap.dateOfBirth ?? `19${int(55, 85)}-${String(int(1, 12)).padStart(2, "0")}-${String(int(1, 28)).padStart(2, "0")}`;
  const ubos = ap.ubos ?? (entity ? [{ name: inv.members[0]?.name ?? inv.name, pct: ap.entityType === "pension_fund" ? 0 : 100, country: inv.country }] : []);
  const professional = entity || inv.investableAssets > 2_000_000;
  const kyc: KycSummary = {
    holderNames: ap.type === "joint" ? [inv.name, ap.name?.includes("&") ? `${ap.name.split("&")[1].trim().split(" ")[0]} ${inv.name.split(" ").slice(-1)[0]}` : `${pick(["Karin", "Anna", "Lena"])} ${inv.name.split(" ").slice(-1)[0]}`] : [name],
    taxResidencies: [{ country: inv.country, tin: ap.issue === "old_address" ? undefined : (ap.tin ?? (entity ? TIN(inv.country, seedNum) : personalTin(inv.country, dob, seedNum))) }],
    pep: Boolean(ap.pep),
    pepDetails: ap.pep ? "Member of the regional council (2019–2023)" : undefined,
    sourceOfWealth: entity ? pick(["Retained earnings from operating business", "Sale of a family business", "Investment income and dividends"]) : pick(["Salary and bonus as executive", "Sale of shares in a technology company", "Inheritance and investment income", "Business ownership"]),
    investorCategory: professional ? (entity ? "Professional investor (MiFID II per se)" : "Elective professional investor") : "Retail – well-informed investor",
    professionalStatus: entity ? "per_se_professional" : professional ? "elective_professional" : "well_informed",
    ubos: ubos.map((u) => ({ ...u, pep: u.pep ?? false })),
    controllingPersons: entity ? inv.members.filter((m) => m.role !== "viewer").map((m) => ({ name: m.name, role: m.role === "owner" ? "Managing director" : "Authorised signatory", country: inv.country })) : [],
    bankAccount: { bankName: bank.bankName, iban: bank.iban, bic: bank.bic, holder: bank.holder, currency: ccy },
    usPerson: false,
    dateOfBirth: entity ? undefined : dob,
    nationality: entity ? undefined : inv.country,
    address: `${street}, ${countryName}`,
    registrationNumber: entity ? `${inv.country}-${int(100000, 999999)}-${int(1000, 9999)}` : undefined,
    incorporationCountry: entity ? inv.country : undefined,
  };
  const sequence = baseSequence(ap.workflow, ap.type, ap.entityType);
  const fullyDone = ["approved", "submitted", "changes_requested", "rejected", "inactive"].includes(ap.status);
  const doneCount = fullyDone ? sequence.length : Math.round((ap.progress ?? 0) * (sequence.length - 1));
  const completed = sequence.slice(0, doneCount).filter((st) => !ap.blankSteps?.includes(st));
  const acc: InvestmentAccount = {
    id,
    number: `${inv.clientNumber}-${String(accNo).padStart(2, "0")}`,
    investorId: inv.id,
    name,
    accountType: ap.type,
    entityType: ap.entityType,
    workflowKey: ap.workflow,
    currency: ccy,
    status: ap.status,
    onboarding: {
      stepData: {},
      completedStepIds: completed,
      sequence,
      startedAt: agoIso(ageDays),
      updatedAt: agoIso(ap.idleDays ?? Math.max(0, ageDays - 10)),
      changeRequests: [],
    },
    kycSummary: kyc,
    riskRating: ap.status === "approved" || ap.status === "submitted" ? (ap.pep ? "high" : pick(["low", "low", "medium"] as const)) : undefined,
    bankAccounts: [bank],
    documents: [],
    kycExpiresAt: ap.status === "approved" ? ago(-int(30, 700)) : undefined,
    access: [{ username: inv.username, email: inv.email, name: inv.name, role: "owner", status: "active" }],
    createdAt: agoIso(ageDays),
    createdBy: inv.username ? userAt(inv.username, inv.name) : advisorActor,
    activity: [],
  };
  for (const stepId of completed) acc.onboarding.stepData[stepId] = stepData(stepId, inv, acc, kyc);
  // Partly filled next step for in-progress onboardings.
  if (!fullyDone && sequence[doneCount] && doneCount > 0 && !ap.blankSteps?.includes(sequence[doneCount])) acc.onboarding.stepData[sequence[doneCount]] = { ...stepData(sequence[doneCount], inv, acc, kyc), _partial: true };
  s.accounts.push(acc);

  const ctxInv = { actor: inv.username ? userAt(inv.username, inv.name) : advisorActor };
  audit(ctxInv, "account.create", "account", id, inv.id, `Opened investment account ${acc.number} (${name})`, undefined, { at: acc.createdAt });

  // Lifecycle events.
  const submittedDays = ap.status === "submitted" ? (ap.idleDays ?? 2) : Math.max(1, ageDays - int(10, 25));
  if (["approved", "submitted", "changes_requested", "rejected", "inactive"].includes(ap.status)) {
    acc.onboarding.submittedAt = agoIso(ap.changeRequest ? ap.changeRequest.daysAgo + int(3, 8) : submittedDays);
    acc.onboarding.gpReference = `ROYC-KYC-${int(10000, 99999)}`;
    audit(ctxInv, "onboarding.submit", "account", id, inv.id, `Submitted the KYC package of ${acc.number} to the GP`, undefined, { at: acc.onboarding.submittedAt });
  }
  if (ap.status === "approved" || ap.status === "inactive") {
    acc.onboarding.decidedAt = agoIso(Math.max(0, ageDays - int(26, 40)));
    audit({ actor: GP }, "onboarding.approve", "account", id, inv.id, `The GP approved account ${acc.number}`, undefined, { at: acc.onboarding.decidedAt });
  }
  if (ap.status === "rejected") {
    acc.onboarding.decidedAt = agoIso(Math.max(0, ageDays - 30));
    audit({ actor: GP }, "onboarding.reject", "account", id, inv.id, `The GP rejected account ${acc.number}: source of wealth could not be verified`, undefined, { at: acc.onboarding.decidedAt });
  }
  if (ap.changeRequest) {
    const cr = { id: newId("chg"), at: agoIso(ap.changeRequest.daysAgo), by: "ROYC Investor Services", message: ap.changeRequest.message, fields: ap.changeRequest.fields };
    acc.onboarding.changeRequests.push(cr);
    audit({ actor: GP }, "onboarding.changes_requested", "account", id, inv.id, `The GP requested changes to ${acc.number}: ${cr.message}`, undefined, { at: cr.at });
  }
  if (ap.status === "inactive") acc.status = "inactive";

  // KYC documents (generated PDFs) for prefill and pre-check demos.
  for (const t of ap.kycDocs ?? []) {
    const d = await kycDocument(t, inv, acc, kyc, ap);
    acc.documents.push(d.id);
  }
  if (ap.prefill) {
    acc.onboarding.prefill = undefined; // documents uploaded, prefill not yet run: the demo starts it.
  }
  // Admin-uploaded vs investor-uploaded is recorded on the documents; activity for the account itself:
  acc.activity.push({ id: newId("act"), at: acc.createdAt, actor: ctxInv.actor, kind: "account.create", text: `Account opened (${acc.workflowKey} workflow)` });
  if (ap.status === "onboarding" && (ap.idleDays ?? 0) > 14 && chance(0.6)) {
    audit({ actor: SEED_ACTOR }, "onboarding.reminder", "account", id, inv.id, `Automatic reminder sent: onboarding of ${acc.number} not completed`, undefined, { at: agoIso((ap.idleDays ?? 14) - 7) });
  }
}

async function kycDocument(t: NonNullable<AccountPlan["kycDocs"]>[number], inv: Investor, acc: InvestmentAccount, k: KycSummary, ap: AccountPlan) {
  const uploadedBy = inv.username ?? inv.advisor;
  const uploadedAt = agoIso(Math.max(0, (ap.ageDays ?? 30) - 2));
  const holder = k.holderNames[k.holderNames.length > 1 && t !== "w8bene" ? 1 : 0] ?? acc.name;
  const base = { investorId: inv.id, accountId: acc.id, category: "kyc" as const, uploadedBy, uploadedAt, visibleToInvestor: true };
  switch (t) {
    case "passport": {
      const expired = ap.issue === "expired_passport";
      const expiry = expired ? ago(25) : ago(-int(600, 2500));
      const no = `${inv.country === "SE" ? "AA" : inv.country === "DK" ? "DK" : "P"}${int(1000000, 9999999)}`;
      const isJoint = acc.accountType === "joint";
      const person = isJoint ? k.holderNames[1] : k.holderNames[0];
      return seedDocument(
        { ...base, title: `Passport — ${person}`, kycType: "passport", expiresAt: expiry, date: ago(3000) },
        [
          { kind: "title", text: `PASSPORT` },
          { kind: "text", text: `${(CITY[inv.country] ?? CITY.DK)[1]} — Personal data page (copy)`, color: "muted" },
          { kind: "space" },
          {
            kind: "kv",
            rows: [
              ["Surname", person.split(" ").slice(-1)[0].toUpperCase()],
              ["Given names", person.split(" ").slice(0, -1).join(" ").toUpperCase()],
              ["Nationality", (CITY[inv.country] ?? CITY.DK)[1]],
              ["Date of birth", isJoint ? "1972-09-14" : (k.dateOfBirth ?? "1975-01-01")],
              ["Passport number", no],
              ["Date of issue", ago(3650 - 400)],
              ["Date of expiry", expiry],
              ["Authority", "National Police"],
            ],
          },
          { kind: "space" },
          { kind: "text", text: `P<${inv.country}${person.split(" ").slice(-1)[0].toUpperCase()}<<${person.split(" ")[0].toUpperCase()}<<<<<<<<<<<<<<<<<<<<`, size: 9 },
          { kind: "text", text: `Certified true copy — Nordhavn Private Bank, ${ago(Math.max(0, (ap.ageDays ?? 30) - 2))}`, size: 8, color: "muted" },
        ],
        { fileName: `passport-${person.replace(/\s+/g, "-").toLowerCase()}.pdf`, author: "Scan" },
      );
    }
    case "proof_of_address": {
      const old = ap.issue === "old_address";
      const date = old ? ago(150) : ago(int(10, 50));
      const [street, countryName] = CITY[inv.country] ?? CITY.DK;
      const person = acc.accountType === "joint" ? k.holderNames[1] : k.holderNames[0];
      return seedDocument(
        { ...base, title: `Proof of address — utility bill (${person})`, kycType: "proof_of_address", date },
        [
          { kind: "title", text: inv.country === "SE" ? "Stockholm Exergi AB" : inv.country === "DK" ? "Ørsted Salg & Service A/S" : "City Energy" },
          { kind: "text", text: "Electricity and district heating — invoice", color: "muted" },
          { kind: "space" },
          { kind: "columns", left: [person, street, countryName], right: [`Invoice date: ${date}`, `Customer no: ${int(100000, 999999)}`, `Period: ${ago(old ? 240 : 100)} – ${date}`] },
          { kind: "space" },
          {
            kind: "table",
            columns: [
              { header: "Description", width: 300 },
              { header: "Amount", width: 120, align: "right" },
            ],
            rows: [
              ["Electricity", `${inv.country === "SE" ? "SEK" : "DKK"} ${int(900, 2400)}.00`],
              ["District heating", `${inv.country === "SE" ? "SEK" : "DKK"} ${int(1200, 3600)}.00`],
            ],
          },
          { kind: "space" },
          { kind: "text", text: "Supply address", bold: true },
          { kind: "text", text: `${street}, ${countryName}` },
        ],
        { fileName: `utility-bill-${person.replace(/\s+/g, "-").toLowerCase()}.pdf`, author: "Utility" },
      );
    }
    case "register_extract":
      return seedDocument(
        { ...base, title: `Register extract — ${acc.name}`, kycType: "register_extract", date: ago(int(20, 60)) },
        [
          { kind: "title", text: inv.country === "SE" ? "Bolagsverket — Registreringsbevis" : inv.country === "DE" ? "Handelsregister — Aktueller Ausdruck" : "Business register extract" },
          { kind: "text", text: "Certificate of registration (English translation)", color: "muted" },
          { kind: "space" },
          {
            kind: "kv",
            rows: [
              ["Company name", acc.name],
              ["Registration number", k.registrationNumber ?? "—"],
              ["Legal form", inv.country === "SE" ? "Aktiebolag (AB)" : inv.country === "DE" ? "GmbH" : "Limited company"],
              ["Registered office", (CITY[inv.country] ?? CITY.DK).join(", ")],
              ["Date of registration", ago(int(2000, 6000))],
              ["Share capital", inv.country === "SE" ? "SEK 100,000" : "EUR 25,000"],
              ["Business activity", "Holding and management of securities and real estate"],
            ],
          },
          { kind: "space" },
          { kind: "text", text: "Board of directors and authorised signatories", bold: true },
          ...k.controllingPersons.map((c) => ({ kind: "text" as const, text: `• ${c.name} — ${c.role}` })),
          ...(k.controllingPersons.length ? [] : [{ kind: "text" as const, text: `• ${inv.name} — Managing director, sole signatory` }]),
        ],
        { fileName: `register-extract-${acc.number.toLowerCase()}.pdf`, author: "Business register" },
      );
    case "shareholder_register":
      return seedDocument(
        { ...base, title: `Shareholder register — ${acc.name}`, kycType: "shareholder_register", date: ago(int(20, 60)) },
        [
          { kind: "title", text: `Shareholder register` },
          { kind: "text", text: acc.name, color: "muted" },
          { kind: "space" },
          {
            kind: "table",
            columns: [
              { header: "Shareholder", width: 200 },
              { header: "Country", width: 80 },
              { header: "Shares", width: 90, align: "right" },
              { header: "Ownership", width: 90, align: "right" },
            ],
            rows: [
              ...k.ubos.map((u) => [u.name, u.country ?? inv.country, String(u.pct * 10), `${u.pct.toFixed(2)}%`]),
              ...(ap.issue === "ubo_sum" ? [["Treasury / other shareholders (below 25%)", "—", "150", "15.00%"]] : []),
            ],
          },
          { kind: "space" },
          { kind: "text", text: `Certified correct by the board, ${ago(int(20, 60))}.`, size: 9, color: "muted" },
        ],
        { fileName: `shareholder-register-${acc.number.toLowerCase()}.pdf`, author: acc.name },
      );
    case "w8bene":
      return seedDocument(
        { ...base, title: `W-8BEN-E — ${acc.name}`, kycType: "w8bene", date: ago(int(100, 400)), expiresAt: ago(-int(400, 900)) },
        [
          { kind: "title", text: "Form W-8BEN-E" },
          { kind: "text", text: "Certificate of Status of Beneficial Owner for United States Tax Withholding and Reporting (Entities)", color: "muted", size: 9 },
          { kind: "space" },
          {
            kind: "kv",
            rows: [
              ["1 Name of organization", acc.name],
              ["2 Country of incorporation", (CITY[inv.country] ?? CITY.DK)[1]],
              ["4 Chapter 3 status", "Corporation"],
              ["5 Chapter 4 status (FATCA)", "Passive NFFE"],
              ["6 Permanent residence address", (CITY[inv.country] ?? CITY.DK).join(", ")],
              ["9b Foreign TIN", k.registrationNumber ?? "—"],
            ],
          },
          { kind: "space" },
          { kind: "text", text: `Signed: ${inv.name}, Managing director — ${ago(int(100, 400))}` },
        ],
        { fileName: `w8bene-${acc.number.toLowerCase()}.pdf`, author: acc.name },
      );
    case "trust_deed":
      return seedDocument(
        { ...base, title: `Trust deed — ${acc.name}`, kycType: "trust_deed", date: ago(int(1000, 4000)) },
        [
          { kind: "title", text: `Deed of Trust — ${acc.name}` },
          { kind: "text", text: `Settlor: ${inv.name}. Trustees: ${k.controllingPersons.map((c) => c.name).join(", ") || inv.name}. Beneficiaries: the settlor's descendants.` },
        ],
        { author: acc.name },
      );
  }
}
