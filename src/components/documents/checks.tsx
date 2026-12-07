"use client";

import { AlertTriangle, Calculator, Loader2, CheckCircle2, ChevronRight, CircleAlert, FileType2, HelpCircle, Pencil, RotateCcw, XCircle } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Pill } from "@/components/ops";
import { Button, cn, relativeTime } from "@/components/ui";
import { FAILED_AT, READ_MODE_LABELS, UPLOAD_ERROR_TEXT, UPLOAD_STEP_LABELS, citationMessage } from "@/lib/portal/documents/labels";
import type { CitationVerification, CitedReadValue, DocumentCitation, DocumentProcessing } from "@/lib/portal/types";

type CheckStatus = CitationVerification | "edited" | "warning";

const TONE: Record<CheckStatus, string> = {
  verified: "text-accent",
  ambiguous: "text-warn",
  unparsed: "text-muted",
  "value-differs": "text-danger",
  "order-differs": "text-danger",
  "not-at-location": "text-warn",
  "not-in-pdf": "text-danger",
  "not-stated": "text-muted",
  derived: "text-muted",
  unverified: "text-warn",
  edited: "text-muted",
  warning: "text-warn",
};
const ICON: Record<CheckStatus, typeof CheckCircle2> = {
  verified: CheckCircle2,
  ambiguous: AlertTriangle,
  unparsed: HelpCircle,
  "value-differs": AlertTriangle,
  "order-differs": AlertTriangle,
  "not-at-location": AlertTriangle,
  "not-in-pdf": AlertTriangle,
  "not-stated": AlertTriangle,
  derived: Calculator,
  unverified: AlertTriangle,
  edited: Pencil,
  warning: AlertTriangle,
};

/** One line under a field saying how its value checks against the document (ROYC CheckLine). */
export function CheckLine({ status, message, className }: { status: CheckStatus; message: string; className?: string }) {
  const Icon = ICON[status];
  return (
    <span className={cn("flex items-center gap-1 text-[11.5px] leading-tight", TONE[status], className)}>
      <Icon size={12} className="shrink-0" />
      <span>{message}</span>
    </span>
  );
}

export type CitedKind = "text" | "date" | "number" | "currency";

/**
 * The check line of a cited field: "Edited" when the current value differs from what was read, otherwise the
 * verification of the read value. Nothing for a read value that is verified and unchanged unless `showVerified`.
 */
export function CitationCheck({ read, edited, kind = "text", showVerified = true }: { read?: CitedReadValue | null; edited?: boolean; kind?: CitedKind; showVerified?: boolean }) {
  if (!read) return null;
  if (edited) return <CheckLine status="edited" message={read.value ? `Edited — the document reads ${read.sourceText ?? read.value}` : citationMessage("edited", null)} />;
  if (read.verification === "verified" && !showVerified) return null;
  if (read.verification === "not-stated") return <CheckLine status="not-stated" message={citationMessage("not-stated", null)} />;
  return <CheckLine status={read.verification} message={citationMessage(read.verification, read.sourceText ?? read.value, kind)} />;
}

/** A small badge for compact tables: ✓ / ! per verification. */
export function VerificationDot({ c }: { c?: DocumentCitation | null }) {
  if (!c) return null;
  const ok = c.verification === "verified" || c.verification === "derived";
  const muted = c.verification === "not-stated";
  return <span title={citationMessage(c.verification, c.sourceText)} className={cn("inline-block h-1.5 w-1.5 shrink-0 rounded-full", ok ? "bg-accent" : muted ? "bg-line-strong" : c.verification === "unverified" || c.verification === "ambiguous" || c.verification === "not-at-location" ? "bg-warn" : "bg-danger")} />;
}

/** ROYC SumCheck: a banner saying whether a sum adds up. */
export function SumCheck({ status, children }: { status: "adds-up" | "rounding" | "does-not-add-up"; children: ReactNode }) {
  return (
    <div className={cn("flex items-start gap-2 rounded-lg px-3 py-2 text-[13px]", status === "adds-up" ? "bg-accent-soft text-accent" : status === "rounding" ? "bg-warn-soft text-warn" : "bg-danger-soft text-danger")}>
      {status === "adds-up" ? <CheckCircle2 size={14} className="mt-0.5 shrink-0" /> : status === "rounding" ? <AlertTriangle size={14} className="mt-0.5 shrink-0" /> : <XCircle size={14} className="mt-0.5 shrink-0" />}
      <span>{children}</span>
    </div>
  );
}

/** Summary of a read: how it was read and how many values match the document. */
export function ReadSummary({ mode, values, className }: { mode?: "cited" | "scan" | "text"; values: (CitedReadValue | null | undefined)[]; className?: string }) {
  if (!mode) return null;
  const vs = values.filter((v): v is CitedReadValue => !!v && v.verification !== "not-stated");
  const ok = vs.filter((v) => v.verification === "verified" || v.verification === "derived").length;
  const toCheck = vs.length - ok;
  return (
    <div className={cn("flex flex-wrap items-center gap-2 text-[12px]", className)}>
      <Pill tone={mode === "scan" ? "amber" : "green"}>
        <FileType2 size={11} /> {mode === "scan" ? "Scan" : mode === "text" ? "Text document" : "PDF text layer"}
      </Pill>
      <span className="text-muted">{READ_MODE_LABELS[mode]}</span>
      {mode !== "scan" && vs.length > 0 && (
        <span className={toCheck ? "text-warn" : "text-accent"}>
          · {ok} of {vs.length} values match the document{toCheck ? `, ${toCheck} to check` : ""}
        </span>
      )}
    </div>
  );
}

const ACTIVE_STEPS = ["QUEUED", "READING", "EXTRACTING", "MATCHING"];
export const isProcessing = (p?: DocumentProcessing | null) => !!p && ACTIVE_STEPS.includes(p.step);
export const hasFailed = (p?: DocumentProcessing | null) => p?.step === "FAILED";

/** The progress cell of one upload: spinner + step, or what failed. */
export function ProcessingStep({ p, compact }: { p?: DocumentProcessing | null; compact?: boolean }) {
  if (!p) return <span className="text-faint">—</span>;
  if (isProcessing(p)) {
    const detail = p.step === "EXTRACTING" && p.fieldsRead?.length ? ` · ${p.fieldsRead.length} field${p.fieldsRead.length === 1 ? "" : "s"}${p.linesRead ? `, ${p.linesRead} line${p.linesRead === 1 ? "" : "s"}` : ""}` : p.step === "READING" && p.textLayer ? ` · ${p.textLayer.pages} page${p.textLayer.pages === 1 ? "" : "s"}` : "";
    return (
      <span className="inline-flex items-center gap-1.5 text-[12.5px] text-ink-soft">
        <Loader2 size={13} className="animate-spin text-muted" />
        {UPLOAD_STEP_LABELS[p.step]}
        {!compact && <span className="text-faint">{detail}{p.mode === "scan" ? " · scan" : ""}</span>}
      </span>
    );
  }
  if (p.step === "FAILED")
    return (
      <span className="inline-flex flex-col text-[12.5px] text-danger">
        <span className="inline-flex items-center gap-1">
          <CircleAlert size={13} /> {p.failedStep ? FAILED_AT[p.failedStep] : "Failed"}
        </span>
        {!compact && <span className="text-[11.5px] text-muted">{p.errorCode ? UPLOAD_ERROR_TEXT[p.errorCode] : p.error}</span>}
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 text-[12.5px] text-accent">
      <CheckCircle2 size={13} /> {UPLOAD_STEP_LABELS[p.step]}
      {p.mode === "scan" && <span className="text-warn">· scan</span>}
    </span>
  );
}

export interface ProcessingRow {
  id: string;
  fileName: string;
  processing?: DocumentProcessing | null;
  href?: string;
  /** What was read (vendor, fund, amount …) once ready. */
  summary?: ReactNode;
}

/**
 * The upload processing panel (ROYC DocumentProcessingPanel): recent uploads with their step, what was read, and
 * failures with Retry. Shows rows that are processing, failed, or finished in the last `recentMinutes`.
 */
export function ProcessingPanel({ rows, noun = "document", onRetry, onRemove, recentMinutes = 30, title }: { rows: ProcessingRow[]; noun?: string; onRetry?: (id: string) => void; onRemove?: (id: string) => void; recentMinutes?: number; title?: string }) {
  const cutoff = Date.now() - recentMinutes * 60_000;
  const visible = rows.filter((r) => r.processing && (isProcessing(r.processing) || hasFailed(r.processing) || new Date(r.processing.finishedAt ?? r.processing.queuedAt).getTime() > cutoff));
  if (!visible.length) return null;
  const busy = visible.filter((r) => isProcessing(r.processing)).length;
  const failed = visible.filter((r) => hasFailed(r.processing)).length;
  const plural = (n: number) => `${n} ${noun}${n === 1 ? "" : "s"}`;
  return (
    <div className="rounded-lg border border-line bg-white">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <span className="text-[13px] font-medium text-ink">{title ?? (busy ? `Processing ${plural(busy)}` : failed ? `${failed} file${failed === 1 ? "" : "s"} couldn’t be read` : `${plural(visible.length)} read`)}</span>
        {busy > 0 && <span className="text-[12px] text-muted">We read each document, check every value against it, then match it. You can keep working — rows update as they finish.</span>}
        {!busy && failed > 0 && visible.length > failed && <span className="text-[12px] text-muted">· {plural(visible.length - failed)} read</span>}
      </div>
      <table className="w-full text-[13px]">
        <tbody>
          {visible.map((r) => (
            <tr key={r.id} className="border-t border-line first:border-t-0">
              <td className="max-w-[260px] px-4 py-2">
                <span className="flex items-center gap-1.5 truncate text-ink">
                  <FileType2 size={13} className={cn("shrink-0", /\.pdf$/i.test(r.fileName) ? "text-danger" : "text-muted")} />
                  <span className="truncate">{r.fileName}</span>
                </span>
                {r.processing?.queuedAt && <span className="text-[11px] text-faint">{relativeTime(r.processing.queuedAt)}{(r.processing.attempt ?? 1) > 1 ? ` · attempt ${r.processing.attempt}` : ""}</span>}
              </td>
              <td className="px-2 py-2">
                <ProcessingStep p={r.processing} />
              </td>
              <td className="px-2 py-2 text-[12.5px] text-muted">{!isProcessing(r.processing) && !hasFailed(r.processing) ? r.summary : null}</td>
              <td className="whitespace-nowrap px-4 py-2 text-right">
                {hasFailed(r.processing) && onRetry && (
                  <Button size="xs" onClick={() => onRetry(r.id)}>
                    <RotateCcw size={11} /> Retry
                  </Button>
                )}
                {hasFailed(r.processing) && onRemove && (
                  <Button size="xs" className="ml-1" onClick={() => onRemove(r.id)}>
                    Remove
                  </Button>
                )}
                {r.href && !isProcessing(r.processing) && !hasFailed(r.processing) && (
                  <Link href={r.href} className="inline-flex items-center gap-0.5 text-[12.5px] font-medium text-accent hover:underline">
                    Open <ChevronRight size={12} />
                  </Link>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
