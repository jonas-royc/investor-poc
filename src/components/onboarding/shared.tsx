"use client";

import { AlertTriangle, CheckCircle2, Clock, Eye, FileText, Sparkles, Upload, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { DocumentPane } from "@/components/documents/DocumentPane";
import { UploadFilesModal } from "@/components/documents/UploadFilesModal";
import { VerificationDot } from "@/components/documents/checks";
import { Modal, Pill, fdate } from "@/components/ops";
import { callTool, cn } from "@/components/ui";
import type { CitationVerification, CitedTextSpan } from "@/lib/portal/types";
import type { KycDocRow, RequirementRow, SuggestionRow } from "./types";

// ---------- the source of a suggested value, highlighted in its document ----------

export interface SourceRef {
  title: string;
  fileId: string;
  mediaType: string;
  pages?: number | null;
  sourceText?: string | null;
  spans?: CitedTextSpan[];
  verification?: CitationVerification;
  label?: string;
}

export function SourceModal({ source, onClose }: { source: SourceRef | null; onClose: () => void }) {
  return (
    <Modal open={!!source} onClose={onClose} title={source?.label ? `Source: ${source.label}` : (source?.title ?? "Document")} width="max-w-4xl">
      {source && (
        <div className="space-y-3">
          {source.sourceText && (
            <p className="flex items-start gap-2 text-sm text-gray-700">
              <VerificationDot c={{ sourceText: source.sourceText, spans: source.spans ?? [], verification: source.verification ?? "unverified" }} />
              <span>
                “{source.sourceText}” <span className="text-gray-500">— {source.title}</span>
              </span>
            </p>
          )}
          <DocumentPane file={{ id: source.fileId, name: source.title, mediaType: source.mediaType, pages: source.pages }} active={source.spans?.length ? { sourceText: source.sourceText ?? null, spans: source.spans, verification: source.verification ?? "unverified" } : null} maxHeight="62vh" />
        </div>
      )}
    </Modal>
  );
}

export const VERIFICATION_TEXT: Partial<Record<CitationVerification, string>> = {
  verified: "Checked against the document",
  derived: "Combined from values printed in the document",
  ambiguous: "Printed more than once — check the highlight",
  "not-at-location": "Found in the document, not exactly where cited",
  "value-differs": "The document prints a different value — check it",
  "not-in-pdf": "Not found in the document text — check it",
  unverified: "Read from a scan — check it",
  unparsed: "Could not be interpreted — check it",
};

// ---------- "Suggested from your documents" ----------

export function SuggestionChip({ s, applied, onView, onUse, onDismiss, busy }: { s: SuggestionRow; applied: boolean; onView: () => void; onUse?: () => void; onDismiss?: () => void; busy?: boolean }) {
  const good = s.verification === "verified" || s.verification === "derived";
  if (s.conflict && !applied) {
    return (
      <div className="mt-1.5 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-[13px]">
        <p className="flex items-center gap-1.5 font-medium text-amber-900">
          <AlertTriangle size={13} /> Your document says: <span className="font-semibold">{s.display}</span>
        </p>
        <p className="mt-0.5 text-gray-700">
          “{s.quote}” — {s.sourceDoc?.title ?? "document"}
          {!good && s.verification && <span className="text-amber-800"> · {VERIFICATION_TEXT[s.verification] ?? s.verification}</span>}
        </p>
        <div className="mt-1.5 flex flex-wrap gap-3 text-xs font-medium">
          <button type="button" onClick={onView} className="inline-flex items-center gap-1 text-primary-700 hover:underline">
            <Eye size={12} /> View in document
          </button>
          {onUse && (
            <button type="button" disabled={busy} onClick={onUse} className="text-primary-700 hover:underline">
              Use the document’s value
            </button>
          )}
          {onDismiss && (
            <button type="button" disabled={busy} onClick={onDismiss} className="text-gray-600 hover:underline">
              Keep my answer
            </button>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-600">
      <span className={cn("inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium", good ? "bg-primary-100 text-primary-800" : "bg-amber-100 text-amber-900")}>
        <Sparkles size={11} /> {applied ? "From your documents" : "Suggested from your documents"}
      </span>
      <span className="min-w-0 truncate" title={s.quote}>
        “{s.quote.length > 80 ? `${s.quote.slice(0, 80)}…` : s.quote}”
      </span>
      {!good && s.verification && <span className="text-amber-800">{VERIFICATION_TEXT[s.verification] ?? s.verification}</span>}
      <button type="button" onClick={onView} className="inline-flex items-center gap-1 font-medium text-primary-700 hover:underline">
        <Eye size={12} /> {s.sourceDoc?.title ? "View source" : "View"}
      </button>
      {onDismiss && !applied && (
        <button type="button" disabled={busy} onClick={onDismiss} className="inline-flex items-center gap-0.5 text-gray-500 hover:text-gray-800" title="Clear the suggestion">
          <X size={12} /> Clear
        </button>
      )}
    </div>
  );
}

export const sourceOf = (s: SuggestionRow): SourceRef | null =>
  s.sourceDoc ? { title: s.sourceDoc.title, fileId: s.sourceDoc.fileId, mediaType: s.sourceDoc.mediaType, pages: s.sourceDoc.pages, sourceText: s.sourceText ?? s.quote, spans: s.spans, verification: s.verification, label: s.label } : null;

// ---------- KYC document requirements ----------

const REQ_TONE: Record<string, "green" | "amber" | "red" | "gray" | "blue"> = { provided: "green", expiring: "amber", missing: "red", expired: "red", outdated: "amber", not_needed: "gray" };
const REQ_LABEL: Record<string, string> = { provided: "Provided", expiring: "Expiring", missing: "Missing", expired: "Expired", outdated: "Too old", not_needed: "Optional" };

export function RequirementStatus({ r }: { r: RequirementRow }) {
  const label = r.status === "missing" && !r.needed ? "Optional" : REQ_LABEL[r.status];
  return <Pill tone={r.status === "not_needed" || (!r.needed && r.status === "missing") ? "gray" : REQ_TONE[r.status]}>{label}</Pill>;
}

export function DocLine({ d, onView, action }: { d: KycDocRow; onView?: () => void; action?: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-2 text-[13px]">
      <FileText size={13} className="shrink-0 text-gray-400" />
      <button type="button" onClick={onView} className="min-w-0 truncate text-left text-gray-800 hover:text-primary-700 hover:underline">
        {d.title}
      </button>
      {d.expired && <Pill tone="red">Expired {fdate(d.expiresAt)}</Pill>}
      {!d.expired && d.expiring && <Pill tone="amber">Expires {fdate(d.expiresAt)}</Pill>}
      {d.outdated && <Pill tone="amber">{d.undated ? "No date on document" : `Dated ${fdate(d.date)}`}</Pill>}
      {d.processing && ["QUEUED", "READING", "EXTRACTING", "MATCHING"].includes(d.processing.step) && (
        <span className="inline-flex items-center gap-1 text-xs text-amber-700">
          <Clock size={11} /> reading
        </span>
      )}
      <span className="ml-auto shrink-0">{action}</span>
    </div>
  );
}

/** Requirements (all, or those of one step) with their documents and an upload per requirement. */
export function RequirementList({ accountId, requirements, canUpload, onChanged, compact }: { accountId: string; requirements: RequirementRow[]; canUpload: boolean; onChanged: () => void; compact?: boolean }) {
  const [upload, setUpload] = useState<RequirementRow | null>(null);
  const [view, setView] = useState<SourceRef | null>(null);
  if (!requirements.length) return null;
  return (
    <div className={cn("divide-y divide-gray-200", !compact && "rounded-lg border border-gray-300 bg-white")}>
      {requirements.map((r) => (
        <div key={r.kind} className={cn("py-3", compact ? "" : "px-4")}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-sm font-medium text-gray-800">
                {r.status === "provided" ? <CheckCircle2 size={14} className="text-primary-600" /> : <span className="inline-block h-3.5 w-3.5 rounded-full border border-gray-400" />}
                {r.label}
                <RequirementStatus r={r} />
              </p>
              <p className="mt-0.5 text-xs leading-4 text-gray-500">
                {r.description} {r.level !== "required" && <span className="text-gray-600">· {r.reason}</span>}
                {r.note && <span className="text-amber-800"> · {r.note}</span>}
              </p>
            </div>
            {canUpload && (
              <button type="button" onClick={() => setUpload(r)} className="inline-flex shrink-0 items-center gap-1 rounded-md border border-gray-300 px-2.5 py-1 text-xs font-medium text-gray-700 hover:border-primary-600 hover:text-primary-700">
                <Upload size={12} /> {r.documents.length ? "Add" : "Upload"}
              </button>
            )}
          </div>
          {r.documents.length > 0 && (
            <div className="mt-2 space-y-1 pl-5">
              {r.documents.map((d) => (
                <DocLine key={d.id} d={d} onView={() => setView({ title: d.title, fileId: d.fileId, mediaType: d.mediaType })} />
              ))}
            </div>
          )}
        </div>
      ))}
      <UploadFilesModal
        open={!!upload}
        onClose={() => setUpload(null)}
        title={upload ? `Upload: ${upload.label}` : "Upload"}
        intro={upload ? <span>{upload.description}</span> : null}
        purpose="kyc"
        allowPaste={false}
        maxFiles={6}
        onUpload={async (fileIds) => {
          const r = await callTool("attach_kyc_documents", { accountId, fileIds, requirement: upload?.kind });
          if (!r.ok) return r.error;
          setUpload(null);
          onChanged();
          return null;
        }}
      />
      <SourceModal source={view} onClose={() => setView(null)} />
    </div>
  );
}

export const ACCOUNT_TYPE_LABEL: Record<string, string> = { individual: "Individual", joint: "Joint", entity: "Entity" };
export const typeLabel = (accountType: string, entityType?: string) => (accountType === "entity" ? (entityType ? entityType.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : "Entity") : ACCOUNT_TYPE_LABEL[accountType] ?? accountType);
