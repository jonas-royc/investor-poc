"use client";

import { BASE } from "@/lib/base";

export interface UploadedFileMeta {
  id: string;
  name: string;
  mediaType: string;
  size: number;
  pages: number | null;
  textSource: "plain" | "pdf_text" | "pdf_ai" | "none";
}

export const MAX_UPLOAD_MB = 32;
export const DOCUMENT_ACCEPT = ".pdf,.txt,.md,.csv,application/pdf,text/plain,text/markdown,text/csv";
const OK = /\.(pdf|txt|md|csv)$/i;

export const fileUrl = (id: string, download = false) => `${BASE}/api/files/${id}${download ? "?download=1" : ""}`;

/** Files the upload accepts: PDF, .txt, .md, .csv up to 32 MB. Returns the accepted files and a message per refused one. */
export function screenFiles(list: Iterable<File>, accept = OK): { ok: File[]; refused: string[] } {
  const ok: File[] = [];
  const refused: string[] = [];
  for (const f of list) {
    if (!accept.test(f.name)) refused.push(`${f.name}: not a PDF or text file`);
    else if (f.size > MAX_UPLOAD_MB * 1024 * 1024) refused.push(`${f.name}: larger than ${MAX_UPLOAD_MB} MB`);
    else if (!f.size) refused.push(`${f.name}: empty file`);
    else ok.push(f);
  }
  return { ok, refused };
}

/**
 * Upload files to /api/files, one request per file (so each can be up to 32 MB and reports on its own).
 * Returns the stored files and an error per file that failed.
 */
export async function uploadFiles(files: File[], purpose?: string, onProgress?: (done: number, total: number) => void): Promise<{ files: UploadedFileMeta[]; errors: string[] }> {
  const out: UploadedFileMeta[] = [];
  const errors: string[] = [];
  let done = 0;
  await Promise.all(
    files.map(async (f) => {
      const body = new FormData();
      body.append("files", f, f.name);
      if (purpose) body.append("purpose", purpose);
      try {
        const res = await fetch(`${BASE}/api/files`, { method: "POST", body });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) errors.push(json.error ?? `${f.name}: upload failed (${res.status})`);
        else {
          out.push(...(json.files as UploadedFileMeta[]));
          for (const e of json.errors ?? []) errors.push(e.error);
        }
      } catch (e) {
        errors.push(`${f.name}: ${String(e)}`);
      }
      onProgress?.(++done, files.length);
    }),
  );
  // Keep the order the person picked.
  out.sort((a, b) => files.findIndex((f) => f.name === a.name) - files.findIndex((f) => f.name === b.name));
  return { files: out, errors };
}

export const fmtSize = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);
