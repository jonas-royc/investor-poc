// Sample KYC documents for the onboarding prefill demo (Area B). Run: node scripts/make-samples.mjs
// Writes PDFs with a real text layer to samples/kyc/, so the cited read can quote and highlight every value.
// Erik & Karin Lindqvist (joint account NH-1001-03) and their companies; fictitious people, numbers and addresses.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderPdf } from "../src/lib/portal/documents/pdf-render.ts";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.join(root, "samples", "kyc");
mkdirSync(out, { recursive: true });

const mrz = (s) => s.padEnd(44, "<").slice(0, 44);

const passport = (p) => [
  { kind: "text", text: "KONUNGARIKET SVERIGE · KINGDOM OF SWEDEN", bold: true, size: 11 },
  { kind: "title", text: "PASS · PASSPORT", size: 20 },
  { kind: "space", h: 4 },
  {
    kind: "kv",
    labelWidth: 220,
    rows: [
      ["Typ / Type", "P"],
      ["Landskod / Code of issuing State", "SWE"],
      ["Passnummer / Passport No.", p.number],
      ["Efternamn / Surname", p.surname],
      ["Förnamn / Given names", p.given],
      ["Nationalitet / Nationality", "SVENSK / SWEDISH"],
      ["Födelsedatum / Date of birth", p.dob],
      ["Personnummer / Personal No.", p.pin],
      ["Kön / Sex", p.sex],
      ["Födelseort / Place of birth", p.place],
      ["Utfärdandedatum / Date of issue", p.issued],
      ["Myndighet / Authority", "POLISMYNDIGHETEN"],
      ["Giltig till / Date of expiry", p.expiry],
    ],
  },
  { kind: "space", h: 18 },
  { kind: "rule" },
  { kind: "text", text: mrz(`P<SWE${p.surname}<<${p.given.replace(/ /g, "<")}`), size: 10 },
  { kind: "text", text: mrz(`${p.number}<4SWE${p.mrzDob}${p.sex === "M" ? "M" : "F"}${p.mrzExp}<${p.pin.replace(/-/g, "")}`), size: 10 },
  { kind: "space", h: 12 },
  { kind: "text", text: "Specimen document generated for the Nordhavn investor portal demo. Not a valid travel document.", color: "muted", size: 8 },
];

const docs = [
  {
    file: "passport-erik-lindqvist.pdf",
    title: "Passport — Erik Lindqvist",
    blocks: passport({ number: "AB4417621", surname: "LINDQVIST", given: "ERIK JOHAN", dob: "07 MAJ/MAY 1965", pin: "650507-4417", sex: "M", place: "STOCKHOLM", issued: "14 MAR 2022", expiry: "14 MAR 2032", mrzDob: "650507", mrzExp: "320314" }),
  },
  {
    file: "passport-karin-lindqvist.pdf",
    title: "Passport — Karin Lindqvist",
    blocks: passport({ number: "AC9032158", surname: "LINDQVIST", given: "KARIN ELISABET", dob: "14 SEP/SEP 1972", pin: "720914-2386", sex: "F", place: "GÖTEBORG", issued: "24 JUL 2023", expiry: "24 JUL 2033", mrzDob: "720914", mrzExp: "330724" }),
  },
  {
    file: "proof-of-address-stockholm-exergi.pdf",
    title: "Invoice — Stockholm Exergi (proof of address)",
    blocks: [
      { kind: "columns", left: ["Stockholm Exergi AB", "Box 1215, 111 82 Stockholm", "Org. nr 556040-6034"], right: ["FAKTURA / INVOICE", "Invoice no. 7731 2209 115", "Invoice date: 12 November 2026", "Due date: 30 November 2026"], boldFirst: true },
      { kind: "space", h: 18 },
      { kind: "text", text: "Customer", bold: true },
      { kind: "text", text: "Erik Lindqvist" },
      { kind: "text", text: "Strandvägen 27" },
      { kind: "text", text: "114 56 Stockholm" },
      { kind: "text", text: "Sweden" },
      { kind: "space", h: 14 },
      { kind: "kv", rows: [["Customer number", "4410 2287"], ["Supply address", "Strandvägen 27, 114 56 Stockholm"], ["Product", "District heating — Fjärrvärme Bas"], ["Period", "1 October 2026 – 31 October 2026"]] },
      { kind: "space", h: 10 },
      {
        kind: "table",
        columns: [{ header: "Description", width: 300 }, { header: "Quantity", width: 90, align: "right" }, { header: "Amount (SEK)", width: 90, align: "right" }],
        rows: [["Energy, October 2026", "2 140 kWh", "1 712,00"], ["Fixed charge", "1 month", "389,00"], ["VAT 25 %", "", "525,25"], ["Total to pay", "", "2 626,25"]],
        boldLastRow: true,
      },
      { kind: "space", h: 14 },
      { kind: "text", text: "Pay to bankgiro 5050-1055 with OCR reference 77312209115.", color: "muted", size: 9 },
    ],
  },
  {
    file: "bank-statement-lindqvist.pdf",
    title: "Account statement — Nordhavn Private Bank",
    blocks: [
      { kind: "columns", left: ["Nordhavn Private Bank A/S", "Stockholm branch", "Biblioteksgatan 9, 111 46 Stockholm"], right: ["ACCOUNT STATEMENT", "Statement date: 30 November 2026", "Period: 1 – 30 November 2026"], boldFirst: true },
      { kind: "space", h: 16 },
      { kind: "kv", labelWidth: 150, rows: [["Account holders", "Erik Lindqvist & Karin Lindqvist"], ["Address", "Strandvägen 27, 114 56 Stockholm, Sweden"], ["Account", "Joint investment cash account"], ["IBAN", "SE36 NHPB 3343 2818 5803 12"], ["BIC / SWIFT", "NHPBDKKK"], ["Currency", "EUR"]] },
      { kind: "space", h: 12 },
      {
        kind: "table",
        columns: [{ header: "Date", width: 80 }, { header: "Text", width: 250 }, { header: "Amount", width: 80, align: "right" }, { header: "Balance", width: 80, align: "right" }],
        rows: [
          ["01.11.2026", "Opening balance", "", "412 880,15"],
          ["05.11.2026", "Transfer from SEB savings", "50 000,00", "462 880,15"],
          ["15.11.2026", "Helix VIII capital call 4", "-12 500,00", "450 380,15"],
          ["28.11.2026", "Interest", "214,30", "450 594,45"],
          ["30.11.2026", "Closing balance", "", "450 594,45"],
        ],
        boldLastRow: true,
      },
    ],
  },
  {
    file: "w8ben-erik-lindqvist.pdf",
    title: "Form W-8BEN — Erik Lindqvist",
    blocks: [
      { kind: "text", text: "Form W-8BEN (Rev. October 2021) · Department of the Treasury · Internal Revenue Service", size: 9, color: "muted" },
      { kind: "title", text: "Certificate of Foreign Status of Beneficial Owner for United States Tax Withholding and Reporting (Individuals)", size: 13 },
      { kind: "space", h: 6 },
      { kind: "text", text: "Part I — Identification of Beneficial Owner", bold: true },
      {
        kind: "kv",
        labelWidth: 260,
        rows: [
          ["1 Name of individual who is the beneficial owner", "Erik Johan Lindqvist"],
          ["2 Country of citizenship", "Sweden"],
          ["3 Permanent residence address", "Strandvägen 27, 114 56 Stockholm, Sweden"],
          ["5 U.S. taxpayer identification number (SSN or ITIN)", "—"],
          ["6a Foreign tax identifying number", "19650507-4417"],
          ["8 Date of birth (MM-DD-YYYY)", "05-07-1965"],
        ],
      },
      { kind: "space", h: 6 },
      { kind: "text", text: "Part II — Claim of Tax Treaty Benefits", bold: true },
      { kind: "kv", labelWidth: 260, rows: [["9 I certify that the beneficial owner is a resident of", "Sweden"], ["  within the meaning of the income tax treaty between the United States and that country.", ""]] },
      { kind: "space", h: 6 },
      { kind: "text", text: "Part III — Certification", bold: true },
      { kind: "text", text: "Under penalties of perjury, I declare that I am the individual that is the beneficial owner of all the income to which this form relates, and that I am not a U.S. person.", size: 9 },
      { kind: "space", h: 6 },
      { kind: "kv", labelWidth: 260, rows: [["Signature of beneficial owner", "Erik Lindqvist"], ["Date (MM-DD-YYYY)", "11-20-2026"]] },
    ],
  },
  {
    file: "source-of-wealth-lindqvist.pdf",
    title: "Source of wealth confirmation — Lindqvist",
    blocks: [
      { kind: "columns", left: ["Öhrlings Revision & Rådgivning AB", "Kungsgatan 44, 111 35 Stockholm", "Authorised public accountants"], right: ["Stockholm, 18 November 2026", "Our ref. OR-2026-1187"], boldFirst: true },
      { kind: "space", h: 18 },
      { kind: "text", text: "To whom it may concern", bold: true },
      { kind: "space", h: 6 },
      { kind: "title", text: "Confirmation of source of wealth — Erik and Karin Lindqvist", size: 14 },
      { kind: "text", text: "We have acted as accountants to Erik Lindqvist (born 7 May 1965) and Karin Lindqvist (born 14 September 1972) since 2012." },
      { kind: "space", h: 6 },
      { kind: "text", text: "The wealth of Erik and Karin Lindqvist derives mainly from the sale of their shares in Lindqvist Software AB to Visma in 2019, for a total consideration of SEK 182 million." },
      { kind: "text", text: "Since the sale, the proceeds have been invested in listed securities and private market funds; dividends and interest have been reinvested." },
      { kind: "space", h: 6 },
      { kind: "kv", labelWidth: 200, rows: [["Sale of Lindqvist Software AB (2019)", "SEK 182,000,000"], ["Declared net wealth (31 Dec 2025)", "SEK 214,500,000"], ["Annual income (2025)", "SEK 6,850,000"]] },
      { kind: "space", h: 12 },
      { kind: "text", text: "We confirm that we have seen the share purchase agreement and the corresponding bank statements." },
      { kind: "space", h: 18 },
      { kind: "text", text: "Maria Öhrling, Authorised Public Accountant" },
    ],
  },
  {
    file: "register-extract-lindqvist-ventures-ab.pdf",
    title: "Registreringsbevis — Lindqvist Ventures AB",
    blocks: [
      { kind: "columns", left: ["BOLAGSVERKET", "Swedish Companies Registration Office", "851 81 Sundsvall"], right: ["REGISTRERINGSBEVIS", "Certificate of registration", "Utskriftsdatum / Printed: 2026-11-25"], boldFirst: true },
      { kind: "space", h: 14 },
      {
        kind: "kv",
        labelWidth: 210,
        rows: [
          ["Organisationsnummer / Reg. No.", "559321-4410"],
          ["Firma / Company name", "Lindqvist Ventures AB"],
          ["Bolagsform / Legal form", "Aktiebolag (limited company)"],
          ["Registrerat / Registered", "2021-03-15"],
          ["Säte / Registered office", "Stockholm"],
          ["Postadress / Address", "Strandvägen 27, 114 56 Stockholm"],
          ["Aktiekapital / Share capital", "SEK 100 000"],
        ],
      },
      { kind: "space", h: 8 },
      { kind: "text", text: "Verksamhet / Business activity", bold: true },
      { kind: "text", text: "The company shall own and manage securities and real estate, invest in private companies and funds, and conduct business compatible therewith." },
      { kind: "space", h: 8 },
      { kind: "text", text: "Styrelseledamöter, verkställande direktör / Board of directors, managing director", bold: true },
      {
        kind: "table",
        columns: [{ header: "Name", width: 170 }, { header: "Personal ID", width: 110 }, { header: "Role", width: 200 }],
        rows: [["Lindqvist, Erik Johan", "650507-4417", "Chair of the board, managing director"], ["Lindqvist, Karin Elisabet", "720914-2386", "Board member"], ["Berg, Jonas Anders", "780302-5531", "Deputy board member"]],
      },
      { kind: "space", h: 8 },
      { kind: "text", text: "Firmateckning / Signing rules", bold: true },
      { kind: "text", text: "The company is signed by the board. The company may also be signed by Erik Lindqvist and Karin Lindqvist jointly. The managing director may sign for day-to-day management." },
    ],
  },
  {
    file: "shareholder-register-lindqvist-ventures-ab.pdf",
    title: "Shareholder register — Lindqvist Ventures AB",
    blocks: [
      { kind: "title", text: "Aktiebok · Register of shareholders", size: 18 },
      { kind: "text", text: "Lindqvist Ventures AB (org. nr 559321-4410)", bold: true },
      { kind: "text", text: "Status as of 25 November 2026", color: "muted" },
      { kind: "space", h: 12 },
      {
        kind: "table",
        columns: [{ header: "Shareholder", width: 150 }, { header: "Personal ID", width: 90 }, { header: "Nationality", width: 70 }, { header: "Shares", width: 70, align: "right" }, { header: "Ownership", width: 70, align: "right" }],
        rows: [["Erik Lindqvist", "650507-4417", "Sweden", "600", "60.00%"], ["Karin Lindqvist", "720914-2386", "Sweden", "400", "40.00%"], ["Total", "", "", "1 000", "100.00%"]],
        boldLastRow: true,
      },
      { kind: "space", h: 14 },
      { kind: "text", text: "All shares are ordinary shares with one vote each. No share is pledged." },
      { kind: "space", h: 16 },
      { kind: "text", text: "Certified true and complete, Stockholm, 25 November 2026" },
      { kind: "text", text: "Erik Lindqvist, Chair of the board" },
    ],
  },
  {
    file: "w8bene-lindqvist-ventures-ab.pdf",
    title: "Form W-8BEN-E — Lindqvist Ventures AB",
    blocks: [
      { kind: "text", text: "Form W-8BEN-E (Rev. October 2021) · Department of the Treasury · Internal Revenue Service", size: 9, color: "muted" },
      { kind: "title", text: "Certificate of Status of Beneficial Owner for United States Tax Withholding and Reporting (Entities)", size: 13 },
      { kind: "text", text: "Part I — Identification of Beneficial Owner", bold: true },
      {
        kind: "kv",
        labelWidth: 270,
        rows: [
          ["1 Name of organization that is the beneficial owner", "Lindqvist Ventures AB"],
          ["2 Country of incorporation or organization", "Sweden"],
          ["4 Chapter 3 status (entity type)", "[X] Corporation"],
          ["5 Chapter 4 status (FATCA status)", "[X] Passive NFFE. Complete Part XXVI."],
          ["6 Permanent residence address", "Strandvägen 27, 114 56 Stockholm, Sweden"],
          ["8 U.S. taxpayer identification number (TIN)", "—"],
          ["9a GIIN", "—"],
          ["9b Foreign TIN", "559321-4410"],
        ],
      },
      { kind: "space", h: 6 },
      { kind: "text", text: "Part XXVI — Passive NFFE", bold: true },
      { kind: "text", text: "[X] 40a I certify that the entity identified in Part I is a foreign entity that is not a financial institution and is not certifying its status as a publicly traded NFFE, active NFFE, direct reporting NFFE or sponsored direct reporting NFFE.", size: 9 },
      { kind: "text", text: "[X] 41 I certify that the entity identified in Part I has no substantial U.S. owners (or, if applicable, no controlling U.S. persons).", size: 9 },
      { kind: "space", h: 6 },
      { kind: "text", text: "Part XXX — Certification", bold: true },
      { kind: "kv", labelWidth: 270, rows: [["Signature of individual authorized to sign", "Erik Lindqvist"], ["Capacity", "Managing director"], ["Date (MM-DD-YYYY)", "11-26-2026"]] },
    ],
  },
  {
    file: "trust-deed-lindqvist-family-trust.pdf",
    title: "Deed of Trust — Lindqvist Family Trust",
    blocks: [
      { kind: "title", text: "DEED OF TRUST", size: 20 },
      { kind: "text", text: "THE LINDQVIST FAMILY TRUST", bold: true, size: 13 },
      { kind: "space", h: 6 },
      { kind: "text", text: "THIS DEED OF SETTLEMENT is made on 3 June 2024 BETWEEN:" },
      { kind: "text", text: "(1) ERIK JOHAN LINDQVIST of Strandvägen 27, 114 56 Stockholm, Sweden, born 7 May 1965 (the \"Settlor\"); and" },
      { kind: "text", text: "(2) NORDIC FIDUCIARY SERVICES (JERSEY) LIMITED, a company incorporated in Jersey with registered number 118842, of 22 Esplanade, St Helier, Jersey JE2 3QA (the \"Original Trustee\")." },
      { kind: "space", h: 6 },
      { kind: "text", text: "1. Name and governing law", bold: true },
      { kind: "text", text: "The trust shall be known as the Lindqvist Family Trust. This Deed and the trusts declared by it shall be governed by the laws of Jersey." },
      { kind: "text", text: "2. Purpose", bold: true },
      { kind: "text", text: "The Trust Fund shall be held for the long-term preservation and growth of the family wealth for the benefit of the Beneficiaries." },
      { kind: "text", text: "3. Beneficiaries", bold: true },
      { kind: "text", text: "The Beneficiaries are the children and remoter issue of the Settlor, namely at the date of this Deed Anna Lindqvist (born 11 February 2001) and Johan Lindqvist (born 30 August 2004), and any person added under clause 9." },
      { kind: "text", text: "4. Protector", bold: true },
      { kind: "text", text: "KARIN ELISABET LINDQVIST, born 14 September 1972, shall be the first Protector of the Trust." },
      { kind: "space", h: 14 },
      { kind: "kv", labelWidth: 200, rows: [["Signed as a deed by the Settlor", "Erik Lindqvist"], ["Signed for the Original Trustee", "A. Le Brocq, Director"], ["Date", "3 June 2024"]] },
    ],
  },
];

for (const d of docs) {
  const bytes = await renderPdf(d.blocks, { title: d.title, author: "Nordhavn demo", footer: d.title });
  writeFileSync(path.join(out, d.file), bytes);
  console.log(`samples/kyc/${d.file}  ${(bytes.length / 1024).toFixed(1)} kB`);
}
