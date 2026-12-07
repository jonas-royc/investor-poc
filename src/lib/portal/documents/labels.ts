// Client-safe labels for upload processing and citation checks (ROYC operations-commons / operations-expenses strings).
import type { CitationVerification, UploadErrorCode, UploadStep } from "../types";

export const MAX_PDF_PAGES_LABEL = 100;

export const UPLOAD_STEP_LABELS: Record<UploadStep, string> = {
  QUEUED: "Queued",
  READING: "Reading document",
  EXTRACTING: "Extracting fields",
  MATCHING: "Matching fund",
  READY: "Ready",
  REVIEW: "Ready for review",
  FAILED: "Failed",
};

export const UPLOAD_ERROR_TEXT: Record<UploadErrorCode, string> = {
  UNREADABLE: "The document couldn't be read",
  AI_FAILED: "The fields couldn't be extracted",
  TOO_LARGE: "The file is too large to read",
  PASSWORD_PROTECTED: "This PDF is password-protected. Remove the password, then try again.",
  TOO_MANY_PAGES: `This PDF has more than ${MAX_PDF_PAGES_LABEL} pages. Split it, then try again.`,
  FILE_MISSING: "The uploaded file is missing from storage",
};

export const FAILED_AT: Record<"READING" | "EXTRACTING" | "MATCHING", string> = { READING: "Failed at reading", EXTRACTING: "Failed at extracting", MATCHING: "Failed at matching" };

/** ROYC citation-check messages; {printed} is the value as the document prints it. */
export function citationMessage(verification: CitationVerification | "edited", printed: string | null, kind: "date" | "number" | "currency" | "text" = "text"): string {
  const p = printed ?? "";
  switch (verification) {
    case "verified":
      return "Matches the PDF";
    case "ambiguous":
      return kind === "date"
        ? `The document prints “${p}”, which reads day-first or month-first. Check the date.`
        : kind === "number"
          ? `The document prints “${p}”, whose separator can mark decimals or thousands. Check the value.`
          : `The document prints “${p}”, which more than one currency uses. Check the currency.`;
    case "unparsed":
      return `Couldn't check “${p}” automatically — please confirm`;
    case "value-differs":
      return `Differs from the PDF, which prints ${p}`;
    case "order-differs":
      return `Differs from the PDF: other dates on its page show “${p}” has day and month the other way round from this value`;
    case "not-at-location":
      return "Printed on the document, but not where it is highlighted";
    case "not-in-pdf":
      return "Not found in the PDF — check this value";
    case "not-stated":
      return "Not found in the document";
    case "derived":
      return `Worked out: ${p}`;
    case "unverified":
      return "Read from a scan, check this value";
    case "edited":
      return "Edited — not checked against the PDF";
  }
}

export const READ_MODE_LABELS = { cited: "Read from the PDF text, every value checked", scan: "Read from a scan — no text layer to check against", text: "Read from the text document, every value checked" } as const;
