"use client";

import { ArrowRight, Bot, Check, CheckCircle2, FileSearch, FileText, Info, Sparkles, Trash2, Upload, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { DocumentPane } from "@/components/documents/DocumentPane";
import { ProcessingStep, VerificationDot, isProcessing } from "@/components/documents/checks";
import { DOCUMENT_ACCEPT, fmtSize, screenFiles, uploadFiles, type UploadedFileMeta } from "@/components/documents/upload";
import { Alert, Pill, Select } from "@/components/ops";
import { Button, Card, EmptyState, Spinner, callTool, cn, useTool } from "@/components/ui";
import type { KycDocType } from "@/lib/portal/types";
import { KYC_TYPE_LABELS, UPLOAD_TYPES } from "@/lib/portal/workflows/index";
import { VERIFICATION_TEXT } from "./shared";
import type { OnboardingView, PrefillView, SuggestionRow, WizardLinks } from "./types";

interface Staged {
  file: UploadedFileMeta;
  kycType: KycDocType;
  confident: boolean;
}

/**
 * AI prefill: upload KYC documents → their types are detected (and can be corrected) → "Start reading" runs a cited
 * read per document → suggestions per step field, each with the quote and its highlighted source, to accept or
 * dismiss. The same workspace serves the investor portal and the admin account page.
 */
export function PrefillWorkspace({ accountId, links, mode, welcome }: { accountId: string; links: WizardLinks; mode: "investor" | "admin"; welcome?: boolean }) {
  const { data: v, refresh: refreshOnb } = useTool<OnboardingView>("get_onboarding", { accountId }, { interval: 0 });
  const [poll, setPoll] = useState(0);
  const { data: pf, error, refresh } = useTool<PrefillView>("get_prefill", { accountId }, { interval: poll });
  const active = !!pf && (pf.status === "queued" || pf.status === "reading" || pf.documents.some((d) => isProcessing(d.processing)));
  if (active && poll !== 3000) setPoll(3000);
  if (!active && poll !== 0 && pf) setPoll(0);

  if (error) return <EmptyState icon={Info} title="Account not found">It may belong to another investor, or the link is out of date.</EmptyState>;
  if (!pf || !v) return <Spinner />;
  const entity = pf.account.accountType === "entity";
  return (
    <div className="space-y-6">
      {pf.canEdit ? (
        <UploadCard
          accountId={accountId}
          entity={entity}
          v={v}
          readIds={pf.documents.map((d) => d.id)}
          welcome={welcome}
          links={links}
          onStarted={() => {
            setPoll(3000);
            refresh();
            refreshOnb();
          }}
        />
      ) : (
        <Alert tone="amber">The onboarding of {pf.account.number} is {pf.account.status.replace(/_/g, " ")} — documents can no longer prefill it.</Alert>
      )}
      {pf.documents.length > 0 && <ReadingCard pf={pf} mode={mode} />}
      {pf.suggestions.length > 0 && <Suggestions pf={pf} links={links} onChanged={() => (refresh(), refreshOnb())} />}
      {pf.status === "ready" && pf.suggestions.length === 0 && (
        <Card className="p-6">
          <EmptyState icon={FileSearch} title="Nothing new to suggest">
            The documents confirm what is already saved, or they do not cover the open questions. <Link href={links.step(v.evaluation.nextStepId)} className="text-primary-700 hover:underline">Continue the onboarding</Link>
          </EmptyState>
        </Card>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------

function UploadCard({ accountId, entity, v, readIds, welcome, links, onStarted }: { accountId: string; entity: boolean; v: OnboardingView; readIds: string[]; welcome?: boolean; links: WizardLinks; onStarted: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [staged, setStaged] = useState<Staged[]>([]);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const existing = [...v.documents.requirements.flatMap((r) => r.documents), ...v.documents.other].filter((d, i, a) => a.findIndex((x) => x.id === d.id) === i && !readIds.includes(d.id));
  const [reread, setReread] = useState<string[]>([]);
  const types = UPLOAD_TYPES[entity ? "entity" : "individual"];

  const add = async (list: FileList | null) => {
    if (!list?.length) return;
    const { ok, refused } = screenFiles([...list]);
    setErr(refused.length ? refused.join("; ") : null);
    if (!ok.length) return;
    setBusy("upload");
    const up = await uploadFiles(ok, "prefill");
    if (up.errors.length) setErr(up.errors.join("; "));
    if (up.files.length) {
      const c = await callTool<{ fileId: string; kycType: KycDocType; confident: boolean }[]>("classify_kyc_files", { fileIds: up.files.map((f) => f.id) });
      const det = c.ok ? c.data : [];
      setStaged((s) => [...s, ...up.files.map((f) => ({ file: f, kycType: det.find((d) => d.fileId === f.id)?.kycType ?? "other", confident: det.find((d) => d.fileId === f.id)?.confident ?? false }))]);
    }
    setBusy(null);
  };

  const start = async () => {
    setBusy("start");
    setErr(null);
    const r = await callTool("start_prefill", { accountId, fileIds: staged.map((s) => s.file.id), types: Object.fromEntries(staged.map((s) => [s.file.id, s.kycType])), documentIds: reread });
    setBusy(null);
    if (!r.ok) return setErr(r.error);
    setStaged([]);
    setReread([]);
    onStarted();
  };

  const count = staged.length + reread.length;
  return (
    <Card className="overflow-hidden">
      <div className="border-b border-gray-200 px-6 py-5">
        <h2 className="flex items-center gap-2 text-lg font-bold text-gray-800">
          <Sparkles size={18} className="text-primary-700" /> {welcome ? "Start with your documents" : "Prefill from documents"}
        </h2>
        <p className="mt-1 max-w-3xl text-sm text-gray-600">
          Upload {entity ? "the register extract, shareholder register, articles, signatory list, W-8BEN-E or trust deed" : "passports, a proof of address, a bank statement, a W-8BEN or source-of-wealth evidence"}. We read every document, quote where each answer comes from and suggest it on the right step — nothing is saved until it has been checked.
        </p>
      </div>
      <div className="px-6 py-5">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            add(e.dataTransfer.files);
          }}
          onClick={() => input.current?.click()}
          className={cn("flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 py-8 text-center transition-colors", drag ? "border-primary-600 bg-primary-100/50" : "border-gray-300 hover:border-gray-400")}
        >
          <Upload size={22} className="text-gray-500" />
          <p className="mt-2 text-sm font-medium text-gray-800">{busy === "upload" ? "Uploading and detecting document types…" : "Drop PDFs here or click to choose"}</p>
          <p className="mt-0.5 text-xs text-gray-500">PDF or text, up to 32 MB each · scans are read too (values then need a closer check)</p>
          <input ref={input} type="file" multiple accept={DOCUMENT_ACCEPT} className="hidden" onChange={(e) => (add(e.target.files), (e.target.value = ""))} />
        </div>

        {staged.length > 0 && (
          <div className="mt-4 divide-y divide-gray-200 rounded-lg border border-gray-300">
            {staged.map((s, i) => (
              <div key={s.file.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                <FileText size={15} className="shrink-0 text-gray-400" />
                <span className="min-w-0 flex-1 truncate text-sm text-gray-800">{s.file.name}</span>
                <span className="text-xs text-gray-500">
                  {s.file.pages ? `${s.file.pages} p · ` : ""}
                  {fmtSize(s.file.size)}
                  {s.file.textSource === "none" ? " · scan" : ""}
                </span>
                <Select className="w-56" value={s.kycType} onChange={(e) => setStaged((x) => x.map((y, n) => (n === i ? { ...y, kycType: e.target.value as KycDocType, confident: true } : y)))}>
                  {[...new Set([...types, s.kycType])].map((t) => (
                    <option key={t} value={t}>
                      {KYC_TYPE_LABELS[t]}
                    </option>
                  ))}
                </Select>
                {!s.confident && <Pill tone="amber">Check the type</Pill>}
                <button type="button" onClick={() => setStaged((x) => x.filter((_, n) => n !== i))} className="text-gray-400 hover:text-red-700" aria-label="Remove">
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        )}

        {existing.length > 0 && (
          <div className="mt-4">
            <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-gray-500">Already on the account — read these too</p>
            <div className="flex flex-wrap gap-2">
              {existing.map((d) => {
                const on = reread.includes(d.id);
                return (
                  <button key={d.id} type="button" onClick={() => setReread((x) => (on ? x.filter((y) => y !== d.id) : [...x, d.id]))} className={cn("inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs", on ? "border-primary-600 bg-primary-100/60 text-primary-800" : "border-gray-300 text-gray-700 hover:border-gray-400")}>
                    {on ? <Check size={11} /> : <FileText size={11} />} {d.title}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {err && <Alert className="mt-4">{err}</Alert>}
        <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
          <Link href={links.step(v.evaluation.nextStepId)} className="mr-auto text-sm text-gray-600 hover:text-gray-800">
            {welcome ? "Skip — fill in the questions myself" : "Back to the onboarding"}
          </Link>
          <Button variant="primary" busy={busy === "start"} disabled={!count || !!busy} onClick={start}>
            <FileSearch size={15} /> Start reading{count ? ` ${count} document${count === 1 ? "" : "s"}` : ""}
          </Button>
        </div>
      </div>
    </Card>
  );
}

function ReadingCard({ pf, mode }: { pf: PrefillView; mode: "investor" | "admin" }) {
  const reading = pf.status === "queued" || pf.status === "reading";
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-6 py-4">
        <p className="flex items-center gap-2 text-sm font-semibold text-gray-800">
          {reading ? <Sparkles size={15} className="animate-pulse text-primary-700" /> : <CheckCircle2 size={15} className="text-primary-600" />}
          {reading ? "Reading the documents…" : `Read ${pf.documents.filter((d) => d.read).length} of ${pf.documents.length} documents`}
        </p>
        {pf.runId && (
          <span className="inline-flex items-center gap-1.5 text-xs text-gray-600">
            <Bot size={13} /> The Onboarding Prefill assistant double-checks the documents
            {mode === "admin" && (
              <Link href={`/admin/runs/${pf.runId}`} className="font-medium text-primary-700 hover:underline">
                View run
              </Link>
            )}
          </span>
        )}
      </div>
      <div className="divide-y divide-gray-200">
        {pf.documents.map((d) => (
          <div key={d.id} className="flex flex-wrap items-center gap-3 px-6 py-2.5 text-sm">
            <FileText size={14} className="shrink-0 text-gray-400" />
            <span className="min-w-0 flex-1 truncate text-gray-800">{d.title}</span>
            <Pill>{d.typeLabel}</Pill>
            {d.read && <span className="text-xs text-gray-500">{d.read.values} facts{d.read.persons ? ` · ${d.read.persons} persons` : ""}{d.read.mode === "scan" ? " · scan" : ""}</span>}
            <span className="w-44 text-right">
              <ProcessingStep p={d.processing} compact />
            </span>
          </div>
        ))}
      </div>
      {pf.error && !reading && <p className="border-t border-gray-200 px-6 py-2.5 text-xs text-red-700">{pf.error}</p>}
    </Card>
  );
}

function Suggestions({ pf, links, onChanged }: { pf: PrefillView; links: WizardLinks; onChanged: () => void }) {
  const [sel, setSel] = useState<string | null>(pf.suggestions.find((s) => s.status === "suggested")?.key ?? pf.suggestions[0]?.key ?? null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [show, setShow] = useState<"open" | "all">("open");
  const current = pf.suggestions.find((s) => s.key === sel) ?? null;
  const rows = pf.suggestions.filter((s) => show === "all" || s.status === "suggested");
  const groups = useMemo(() => {
    const out: { stepId: string; step: string; items: SuggestionRow[] }[] = [];
    for (const s of rows) {
      const g = out.find((x) => x.stepId === s.stepId);
      if (g) g.items.push(s);
      else out.push({ stepId: s.stepId, step: s.step, items: [s] });
    }
    return out;
  }, [rows]);

  const act = async (key: string, tool: "apply_prefill_suggestions" | "dismiss_prefill_suggestion", input: Record<string, unknown>) => {
    setBusy(key);
    setErr(null);
    const r = await callTool(tool, { accountId: pf.account.id, ...input });
    setBusy(null);
    if (!r.ok) setErr(r.error);
    onChanged();
  };
  const emptyPending = pf.suggestions.filter((s) => s.status === "suggested" && !s.conflict).length;

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,520px)]">
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-6 py-4">
          <div>
            <p className="text-sm font-semibold text-gray-800">Suggested from your documents</p>
            <p className="mt-0.5 text-xs text-gray-500">
              {pf.counts.pending} to review across {pf.counts.steps} step{pf.counts.steps === 1 ? "" : "s"}
              {pf.counts.conflicts ? ` · ${pf.counts.conflicts} differ from saved answers` : ""}
              {pf.counts.applied ? ` · ${pf.counts.applied} accepted` : ""}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setShow(show === "open" ? "all" : "open")} className="text-xs text-gray-600 hover:text-gray-800">
              {show === "open" ? "Show accepted & dismissed" : "Show open only"}
            </button>
            {pf.canEdit && emptyPending > 0 && (
              <Button size="sm" variant="primary" busy={busy === "all"} disabled={!!busy} onClick={() => act("all", "apply_prefill_suggestions", {})}>
                <Check size={13} /> Accept {emptyPending} for empty fields
              </Button>
            )}
          </div>
        </div>
        {err && <Alert className="mx-6 mt-4">{err}</Alert>}
        {groups.length === 0 && <p className="px-6 py-8 text-center text-sm text-gray-500">Everything has been reviewed.</p>}
        {groups.map((g) => (
          <div key={g.stepId} className="border-b border-gray-200 last:border-b-0">
            <div className="flex items-center justify-between bg-gray-50 px-6 py-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-600">{g.step}</p>
              <Link href={links.step(g.stepId)} className="inline-flex items-center gap-1 text-xs font-medium text-primary-700 hover:underline">
                Open step <ArrowRight size={11} />
              </Link>
            </div>
            {g.items.map((s) => (
              <div key={s.key} onClick={() => setSel(s.key)} className={cn("cursor-pointer px-6 py-3 transition-colors", sel === s.key ? "bg-primary-100/40" : "hover:bg-gray-50")}>
                <div className="flex flex-wrap items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-gray-500">{s.label}</p>
                    <p className="mt-0.5 text-sm font-medium text-gray-800">{s.display}</p>
                    {s.conflict && s.status === "suggested" && <p className="mt-0.5 text-xs text-amber-800">Saved answer: {s.currentDisplay}</p>}
                    <p className="mt-1 flex items-start gap-1.5 text-xs text-gray-600">
                      <span className="mt-1">
                        <VerificationDot c={{ sourceText: s.sourceText ?? s.quote, spans: s.spans, verification: s.verification ?? "unverified" }} />
                      </span>
                      <span className="min-w-0">
                        “{s.quote.length > 110 ? `${s.quote.slice(0, 110)}…` : s.quote}” — {s.sourceDoc?.title ?? "document"}
                        {s.verification && s.verification !== "verified" && s.verification !== "derived" && <span className="text-amber-800"> · {VERIFICATION_TEXT[s.verification] ?? s.verification}</span>}
                        {s.suggestedBy === "agent" && <span className="text-gray-500"> · suggested by the AI assistant</span>}
                      </span>
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                    {s.status === "suggested" && pf.canEdit ? (
                      <>
                        <Button size="xs" variant="primary" busy={busy === s.key} disabled={!!busy} onClick={() => act(s.key, "apply_prefill_suggestions", { keys: [s.key] })}>
                          <Check size={12} /> {s.conflict ? "Replace" : "Accept"}
                        </Button>
                        <Button size="xs" variant="ghost" disabled={!!busy} onClick={() => act(s.key, "dismiss_prefill_suggestion", { key: s.key })}>
                          <X size={12} /> {s.conflict ? "Keep mine" : "Dismiss"}
                        </Button>
                      </>
                    ) : (
                      <Pill tone={s.status === "applied" ? "green" : "gray"}>{s.status === "applied" ? "Accepted" : s.status === "dismissed" ? "Dismissed" : "Suggested"}</Pill>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        ))}
        <div className="flex justify-end border-t border-gray-200 bg-gray-50 px-6 py-3">
          <Link href={links.step(pf.suggestions.find((s) => s.status === "suggested")?.stepId ?? pf.suggestions[0]?.stepId ?? "account-type")} className="inline-flex items-center gap-1 text-sm font-medium text-primary-700 hover:underline">
            Continue in the onboarding <ArrowRight size={14} />
          </Link>
        </div>
      </Card>
      <div className="xl:sticky xl:top-4 xl:h-fit">
        {current?.sourceDoc ? (
          <DocumentPane
            file={{ id: current.sourceDoc.fileId, name: current.sourceDoc.title, mediaType: current.sourceDoc.mediaType, pages: current.sourceDoc.pages }}
            active={current.spans.length ? { sourceText: current.sourceText ?? current.quote, spans: current.spans, verification: current.verification ?? "unverified" } : null}
            maxHeight="calc(100vh - 160px)"
          />
        ) : (
          <Card className="p-6">
            <EmptyState icon={FileText} title="Select a suggestion">
              Its source is shown here with the quoted text highlighted.
            </EmptyState>
          </Card>
        )}
      </div>
    </div>
  );
}
