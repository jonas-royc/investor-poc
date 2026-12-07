"use client";

import { FileText, FileType2, Plus, Upload, X } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Alert, Field, Input, Modal, Textarea } from "@/components/ops";
import { Button, cn } from "@/components/ui";
import { DOCUMENT_ACCEPT, fmtSize, MAX_UPLOAD_MB, screenFiles, uploadFiles } from "./upload";

export interface PastedText {
  fileName: string;
  content: string;
}

/**
 * Drop zone for documents: PDFs (read with citations against their text layer, scans read by AI) and text files.
 * Picked files are uploaded to /api/files first; `onUpload` then gets the stored file ids (and any pasted text) and
 * calls the area's tool, which creates the entities and starts their processing jobs. Returns an error to show, or null.
 */
export function UploadFilesModal({
  open,
  onClose,
  title,
  intro,
  footerNote,
  purpose,
  multiple = true,
  allowPaste = true,
  accept = DOCUMENT_ACCEPT,
  maxFiles = 25,
  extra,
  canUpload = true,
  onUpload,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  intro: ReactNode;
  footerNote?: string;
  purpose?: string;
  multiple?: boolean;
  allowPaste?: boolean;
  accept?: string;
  maxFiles?: number;
  extra?: ReactNode;
  /** False while a required choice in `extra` is missing. */
  canUpload?: boolean;
  onUpload: (fileIds: string[], pasted: PastedText[]) => Promise<string | null>;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [pasteName, setPasteName] = useState("");
  const [paste, setPaste] = useState("");
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const exts = accept.split(",").filter((a) => a.startsWith("."));
  const pattern = new RegExp(`(${exts.map((e) => e.replace(".", "\\.")).join("|")})$`, "i");

  const add = (list: FileList | null) => {
    if (!list) return;
    const { ok, refused } = screenFiles([...list], pattern);
    setError(refused.length ? refused.join("; ") : null);
    setFiles((prev) => (multiple ? [...prev, ...ok].slice(0, maxFiles) : ok.slice(0, 1)));
  };
  const pastedNow = (): PastedText[] => (paste.trim() ? [{ fileName: pasteName.trim() || `Pasted document ${files.length + 1}.txt`, content: paste }] : []);
  const [pasted, setPasted] = useState<PastedText[]>([]);
  const reset = () => {
    setFiles([]);
    setPasted([]);
    setPaste("");
    setPasteName("");
    setError(null);
    setProgress(null);
  };
  const close = () => {
    if (busy) return;
    reset();
    onClose();
  };
  const submit = async () => {
    setBusy(true);
    setError(null);
    let ids: string[] = [];
    if (files.length) {
      setProgress(`Uploading ${files.length} file${files.length === 1 ? "" : "s"}…`);
      const r = await uploadFiles(files, purpose, (done, total) => setProgress(`Uploaded ${done} of ${total}…`));
      ids = r.files.map((f) => f.id);
      if (r.errors.length && !ids.length) {
        setBusy(false);
        setProgress(null);
        setError(r.errors.join("; "));
        return;
      }
      if (r.errors.length) setError(r.errors.join("; "));
    }
    setProgress("Starting…");
    const err = await onUpload(ids, [...pasted, ...pastedNow()]);
    setBusy(false);
    setProgress(null);
    if (err) {
      setError(err);
      return;
    }
    reset();
    onClose();
  };
  const count = files.length + pasted.length + (paste.trim() ? 1 : 0);
  return (
    <Modal
      open={open}
      onClose={close}
      title={title}
      width="max-w-2xl"
      footer={
        <>
          {footerNote && <span className="mr-auto text-[12px] text-faint">{progress ?? footerNote}</span>}
          {!footerNote && progress && <span className="mr-auto text-[12px] text-faint">{progress}</span>}
          <Button onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" busy={busy} disabled={!count || !canUpload} onClick={submit}>
            <Upload size={14} /> Upload {count || ""}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-[13px] text-muted">{intro}</p>
      {extra}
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
        className={cn("flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed px-6 py-8 text-center transition-colors", drag ? "border-accent bg-accent-soft" : "border-line-strong hover:bg-subtle")}
      >
        <Upload size={20} className="text-muted" />
        <p className="mt-2 text-sm text-ink">
          Drag and drop {exts.includes(".pdf") ? "PDFs or text files" : "files"} or <span className="text-accent underline">browse</span>
        </p>
        <p className="mt-0.5 text-[12px] text-faint">
          Format {exts.join(" ")}, max size {MAX_UPLOAD_MB} MB{multiple ? `, up to ${maxFiles} at a time` : ""}
        </p>
        <input ref={input} type="file" multiple={multiple} accept={accept} className="hidden" onChange={(e) => (add(e.target.files), (e.target.value = ""))} />
      </div>
      {(files.length > 0 || pasted.length > 0) && (
        <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
          {files.map((f, k) => (
            <li key={`f${k}`} className="flex items-center gap-2 px-3 py-2 text-[13px]">
              {/\.pdf$/i.test(f.name) ? <FileType2 size={14} className="text-danger" /> : <FileText size={14} className="text-muted" />}
              <span className="min-w-0 flex-1 truncate text-ink">{f.name}</span>
              <span className="text-[11px] text-faint">{fmtSize(f.size)}</span>
              <button disabled={busy} onClick={() => setFiles(files.filter((_, j) => j !== k))} className="text-muted hover:text-danger" aria-label="Remove">
                <X size={14} />
              </button>
            </li>
          ))}
          {pasted.map((f, k) => (
            <li key={`p${k}`} className="flex items-center gap-2 px-3 py-2 text-[13px]">
              <FileText size={14} className="text-muted" />
              <span className="min-w-0 flex-1 truncate text-ink">{f.fileName}</span>
              <span className="text-[11px] text-faint">{f.content.length.toLocaleString()} chars</span>
              <button disabled={busy} onClick={() => setPasted(pasted.filter((_, j) => j !== k))} className="text-muted hover:text-danger" aria-label="Remove">
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {allowPaste && (
        <details className="mt-4 rounded-lg border border-line px-3 py-2">
          <summary className="cursor-pointer text-[13px] font-medium text-ink-soft">Or paste the text of a document</summary>
          <div className="mt-3 space-y-2">
            <Field label="File name">
              <Input value={pasteName} onChange={(e) => setPasteName(e.target.value)} placeholder="Document.txt" />
            </Field>
            <Textarea rows={8} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="Paste the document text here" className="font-mono text-[12px]" />
            {multiple && (
              <Button
                size="sm"
                onClick={() => {
                  setPasted([...pasted, ...pastedNow()]);
                  setPaste("");
                  setPasteName("");
                }}
                disabled={!paste.trim()}
              >
                <Plus size={13} /> Add to the upload
              </Button>
            )}
          </div>
        </details>
      )}
      {error && <Alert className="mt-3">{error}</Alert>}
    </Modal>
  );
}
