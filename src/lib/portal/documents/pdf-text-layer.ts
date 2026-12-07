// Port of ROYC apps/api/libs/services/src/document-citations/pdf-text-layer.ts.
// Text items per page (pdf.js getTextContent), the `[p<page>:<item>] text` listing the model cites from, the cited
// value schema and `toParsedValue`. A text document (.txt/.md/.csv) is read the same way: one page whose items are
// its lines, so text uploads get citations and checks too.
import { z } from "zod";
import type { CitationVerification, CitedReadValue, CitedTextSpan, DocumentCitation } from "../types";
import { type CitedFieldKind, verifyCitedValue } from "./verify-cited-value";

/** One page's text items, by index; an item drawing no text is an empty string. */
export type PageTextItems = string[];

/** A value the model read, with the text items it cites as where the document prints it. */
export const CitedValueSchema = z.object({
  value: z.string().nullable(),
  sourceText: z.string().nullable(),
  page: z.number().int().nullable(),
  itemIds: z.array(z.number().int()),
});
export type CitedValueType = z.infer<typeof CitedValueSchema>;

interface CitedValueInstructionsInput {
  document: string;
  /** The sentence telling the model which occurrence to cite when the document prints a value more than once. */
  whenPrintedTwice?: string;
  /** "pdf" (default): the PDF plus its text layer. "text": a text document whose items are its lines. */
  source?: "pdf" | "text";
}

export const citedValueInstructions = ({ document, whenPrintedTwice, source = "pdf" }: CitedValueInstructionsInput): string =>
  `${
    source === "pdf"
      ? `You receive the ${document} as a PDF and, after it, every text item of the PDF's text layer, one per line, as \`[p<page>:<item>] <text>\`. A value printed on the ${document} is made of one or more of these items.`
      : `You receive the ${document} as a text document, every non-empty line as one text item, as \`[p<page>:<item>] <text>\`. A value printed on the ${document} is made of one or more of these items.`
  }

For each value you report:
- sourceText: the value exactly as printed, e.g. "1.250,00 €" or "12 April 2025".
- page and itemIds: the page number and the ids of the items that print the value itself — not its label.${whenPrintedTwice === undefined ? "" : ` ${whenPrintedTwice}`} Empty itemIds and null page when value is null.`;

export const countTextItems = (pages: PageTextItems[]): number => pages.reduce((count, items) => count + items.filter((str) => str.trim()).length, 0);

export const textItemListing = (pages: PageTextItems[]): string =>
  pages
    .flatMap((items, pageIndex) => items.map((str, itemIndex) => (str.trim() ? `[p${pageIndex + 1}:${itemIndex}] ${str}` : null)))
    .filter((line) => line !== null)
    .join("\n");

/** A text document as one page whose items are its lines (the document pane renders it the same way). */
export const textDocumentPages = (text: string): PageTextItems[] => [text.replace(/\r\n?/g, "\n").split("\n")];

/**
 * Drops item ids the model invented or pointed at whitespace, so the portal only ever highlights text pdf.js really
 * drew. `value` is the normalised value to store, which may differ from the model's raw answer.
 */
export const toParsedValue = (answer: CitedValueType, kind: CitedFieldKind, pages: PageTextItems[], value: string | null = answer.value): CitedReadValue => {
  const pageIndex = answer.page === null ? -1 : answer.page - 1;
  const items = pages[pageIndex] ?? [];
  const spans: CitedTextSpan[] = [...new Set(answer.itemIds)]
    .filter((itemIndex) => items[itemIndex]?.trim())
    .sort((a, b) => a - b)
    .map((itemIndex) => ({ pageIndex, itemIndex, text: items[itemIndex] }));

  return {
    value,
    sourceText: answer.sourceText,
    spans,
    verification: verifyCitedValue({ kind, value, rawValue: answer.value, sourceText: answer.sourceText, spans, pages }),
  };
};

const PASSING_CHECKS = new Set<CitationVerification>(["verified", "derived"]);

/**
 * The citation of a value worked out from printed inputs: `derived` with the inputs' spans, or the first input's
 * verification when that input fails its own check. An input the document does not state makes it `not-stated`.
 */
export const derivedCitation = (inputs: readonly DocumentCitation[], sourceText: string): DocumentCitation => {
  const failing = inputs.find(({ verification }) => verification === "not-stated") ?? inputs.find(({ verification }) => !PASSING_CHECKS.has(verification));
  return { sourceText, spans: inputs.flatMap(({ spans }) => spans), verification: failing?.verification ?? "derived" };
};

/** A value read from a scan (no text layer): nothing to check it against. */
export const unverified = (value: string | null, notStated = value === null): CitedReadValue => ({
  value,
  sourceText: null,
  spans: [],
  verification: notStated ? "not-stated" : "unverified",
});

/** A value the AI chose itself (a category), printed nowhere: no citation and no check. */
export const ownChoice = (value: string | null): CitedReadValue => ({ value, sourceText: null, spans: [], verification: value === null ? "not-stated" : "verified" });
