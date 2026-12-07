import "server-only";
import { withAiLogContext } from "../../ai-log";
import { nowIso, persist, ready } from "../db";
import type { DocumentProcessing, UploadErrorCode, UploadStep } from "../types";
import { loadDocument, MAX_PDF_PAGES, type LoadedDocument } from "./files";

/**
 * Upload processing jobs, run in the server process (ROYC upload-file-job-runner, simplified): an upload creates its
 * entity at once with `processing.step = QUEUED`; the job then moves it READING → EXTRACTING → MATCHING → READY (or
 * FAILED with an error code), persisting each step so the UI can show a processing panel. Jobs run a few at a time.
 * Each step re-reads the entity by id, so a job whose entity disappeared (demo reset, discard) just stops.
 */

export class DocumentUploadFailure extends Error {
  constructor(
    readonly errorCode: UploadErrorCode,
    message?: string,
  ) {
    super(message ?? errorCode);
  }
}
/** The entity is gone or the job was superseded (retry, reset): stop quietly. */
class JobGone extends Error {}

export interface Processable {
  processing?: DocumentProcessing;
}

export interface JobRun<T extends Processable> {
  readonly step: UploadStep;
  /** The entity, re-read from the store; throws when it disappeared. */
  target(): T;
  advance(to: "READING" | "EXTRACTING" | "MATCHING", patch?: Partial<DocumentProcessing>): void;
  patch(p: Partial<DocumentProcessing>): void;
  /** Load the stored file: PDF bytes + text items (or text lines). Refuses password-protected and over-long PDFs. */
  loadDocument(fileId: string): Promise<LoadedDocument>;
  finish(step?: "READY" | "REVIEW"): void;
}

const g = globalThis as unknown as { __ipDocJobs?: { queue: { key: string; run: () => Promise<void> }[]; running: Set<string>; resumed: Set<string> } };
const state = (g.__ipDocJobs ??= { queue: [], running: new Set(), resumed: new Set() });
const CONCURRENCY = 3;

function pump() {
  while (state.running.size < CONCURRENCY && state.queue.length) {
    const next = state.queue.shift()!;
    if (state.running.has(next.key)) continue;
    state.running.add(next.key);
    next
      .run()
      .catch((err) => console.error(`[documents] job ${next.key} crashed:`, err))
      .finally(() => {
        state.running.delete(next.key);
        pump();
      });
  }
}

export const isActive = (p?: DocumentProcessing) => !!p && (p.step === "QUEUED" || p.step === "READING" || p.step === "EXTRACTING" || p.step === "MATCHING");

/** A fresh QUEUED processing state (attempt counts retries). */
export function queued(by: string, previous?: DocumentProcessing): DocumentProcessing {
  return { step: "QUEUED", attempt: (previous?.attempt ?? 0) + 1, queuedAt: nowIso(), by };
}

/**
 * Queue a job for an entity. `get` re-reads the entity by id; `work` does the reading. Errors fail the job from the
 * step it reached (DocumentUploadFailure carries the error code; anything else is AI_FAILED).
 */
export function enqueueDocumentJob<T extends Processable>(key: string, get: () => T | undefined, work: (run: JobRun<T>) => Promise<void>) {
  const attempt = get()?.processing?.attempt ?? 0;
  const run = async () => {
    await ready();
    const target = () => {
      const t = get();
      if (!t?.processing || t.processing.attempt !== attempt) throw new JobGone();
      return t;
    };
    let step: UploadStep = "QUEUED";
    const set = (p: Partial<DocumentProcessing>) => {
      const t = target();
      t.processing = { ...t.processing!, ...p };
      persist();
    };
    try {
      if (target().processing!.step !== "QUEUED") return;
      step = "READING";
      set({ step, startedAt: nowIso(), errorCode: undefined, failedStep: undefined, error: undefined, finishedAt: undefined, fieldsRead: [], linesRead: 0 });
      const jobRun: JobRun<T> = {
        get step() {
          return step;
        },
        target,
        advance: (to, patch) => {
          step = to;
          set({ ...patch, step: to });
        },
        patch: set,
        loadDocument: async (fileId) => {
          let doc: LoadedDocument;
          try {
            doc = await loadDocument(fileId);
          } catch (err) {
            throw new DocumentUploadFailure("FILE_MISSING", err instanceof Error ? err.message : String(err));
          }
          if (doc.passwordProtected) throw new DocumentUploadFailure("PASSWORD_PROTECTED");
          if (doc.pdf && doc.pages.length > MAX_PDF_PAGES) throw new DocumentUploadFailure("TOO_MANY_PAGES", `${doc.pages.length} pages, over the limit of ${MAX_PDF_PAGES}`);
          return doc;
        },
        finish: (to = "READY") => {
          step = to;
          set({ step: to, finishedAt: nowIso() });
        },
      };
      await withAiLogContext({ kind: "document", id: key, label: documentJobLabel(key), owner: target().processing?.by }, () => work(jobRun));
      if (isActive(get()?.processing) && get()?.processing?.attempt === attempt) jobRun.finish();
    } catch (err) {
      if (err instanceof JobGone) return;
      const code: UploadErrorCode = err instanceof DocumentUploadFailure ? err.errorCode : "AI_FAILED";
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`[documents] job ${key} failed at ${step}: ${message}`);
      try {
        set({ step: "FAILED", errorCode: code, failedStep: step === "QUEUED" ? "READING" : (step as "READING" | "EXTRACTING" | "MATCHING"), error: message.slice(0, 500), finishedAt: nowIso() });
      } catch {}
    }
  };
  state.queue.push({ key, run });
  pump();
}

/** Prefix of a document-job key → label in the AI log. Areas add their own (e.g. "pre" for prefill reads). */
export const JOB_LABELS: Record<string, string> = { pre: "Onboarding prefill read", kyc: "KYC document read", doc: "Document read", sum: "Document summary" };

/** "gpn:<id>" → "GP notice read <id>" (the AI log's label for a document job). */
export function documentJobLabel(key: string): string {
  const i = key.indexOf(":");
  const prefix = i > 0 ? key.slice(0, i) : key;
  return JOB_LABELS[prefix] ? `${JOB_LABELS[prefix]} · ${key.slice(i + 1)}` : key;
}

/** Run `resume` once per server process: re-queue jobs a restart interrupted. */
export function resumeOnce(kind: string, resume: () => void) {
  if (state.resumed.has(kind)) return;
  state.resumed.add(kind);
  try {
    resume();
  } catch (err) {
    console.error("[documents] resume failed:", err);
  }
}
