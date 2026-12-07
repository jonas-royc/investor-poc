import "server-only";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../../users";
import { db, newId, nowIso, persist } from "../db";
import type { StoredFile } from "../types";
import { PortalError } from "../util";
import { type PageTextItems, textDocumentPages } from "./pdf-text-layer";

/**
 * Uploaded files: bytes in data/files/<id>.<ext>, metadata in the `files` collection. `text` is what agents, MCP
 * clients and checks read: the file itself for text/CSV, the PDF's text layer, or (for a scan) the AI transcription
 * the scan read writes back.
 */
export const FILES_DIR = path.join(DATA_DIR, "files");
export const MAX_FILE_BYTES = 32 * 1024 * 1024;
/** Pages the model can take in one read (the Anthropic PDF limit; ROYC's budget is 200). */
export const MAX_PDF_PAGES = 100;

export const PDF = "application/pdf";
const TEXT_TYPES: Record<string, string> = { ".txt": "text/plain", ".md": "text/markdown", ".csv": "text/csv", ".pdf": PDF };
export const ACCEPTED_EXTENSIONS = Object.keys(TEXT_TYPES);

export function mediaTypeOf(name: string, declared?: string): string | null {
  const ext = path.extname(name).toLowerCase();
  if (TEXT_TYPES[ext]) return TEXT_TYPES[ext];
  if (declared === PDF || declared?.startsWith("text/")) return declared;
  return null;
}

const fileOnDisk = (f: Pick<StoredFile, "id" | "mediaType">) => path.join(FILES_DIR, `${f.id}${f.mediaType === PDF ? ".pdf" : ".txt"}`);

export const isPdf = (f: Pick<StoredFile, "mediaType">) => f.mediaType === PDF;

/** The files collection (created on a store loaded before the collection existed). */
export const files = (): StoredFile[] => (db().files ??= []);

export function getStoredFile(id: string): StoredFile {
  const f = files().find((x) => x.id === id);
  if (!f) throw new PortalError(`Unknown file ${id}`);
  return f;
}

export function readFileBytes(f: Pick<StoredFile, "id" | "mediaType">): Buffer {
  const p = fileOnDisk(f);
  if (!existsSync(p)) throw new PortalError(`The file ${f.id} is missing from storage`);
  return readFileSync(p);
}

const PASSWORD = /password/i;

/** Pages, text-layer text and text items of a PDF; `passwordProtected` when pdf.js needs a password. */
export async function inspectPdf(bytes: Uint8Array): Promise<{ pages: number; items: PageTextItems[]; text: string; passwordProtected?: boolean; error?: string }> {
  const { getDocumentProxy } = await import("unpdf");
  let pdf;
  try {
    // A copy: pdf.js may transfer and detach the buffer it is handed.
    pdf = await getDocumentProxy(new Uint8Array(bytes));
  } catch (err) {
    const name = (err as { name?: string })?.name ?? "";
    const message = err instanceof Error ? err.message : String(err);
    if (name === "PasswordException" || PASSWORD.test(message)) return { pages: 0, items: [], text: "", passwordProtected: true };
    return { pages: 0, items: [], text: "", error: message };
  }
  try {
    const items: PageTextItems[] = [];
    const lines: string[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      const strs = content.items.map((item) => ("str" in item ? item.str : ""));
      items.push(strs);
      // Plain text of the page for agents: items in order, a line break where pdf.js marks the end of a line.
      let line = "";
      const out: string[] = [];
      for (const item of content.items) {
        if (!("str" in item)) continue;
        line += item.str;
        if (item.hasEOL) {
          out.push(line);
          line = "";
        }
      }
      if (line) out.push(line);
      lines.push(`--- Page ${n} ---`, ...out);
    }
    const hasText = items.some((p) => p.some((s) => s.trim()));
    return { pages: pdf.numPages, items, text: hasText ? lines.join("\n") : "" };
  } finally {
    await pdf.loadingTask?.destroy?.().catch(() => {});
  }
}

/** Store an uploaded file (bytes + metadata). Text files are decoded as UTF-8. Persists. */
export async function storeFile(input: { name: string; bytes: Uint8Array; mediaType?: string; uploadedBy: string; purpose?: string }): Promise<StoredFile> {
  const mediaType = mediaTypeOf(input.name, input.mediaType);
  if (!mediaType) throw new PortalError(`${input.name}: only PDF, .txt, .md and .csv files can be uploaded`);
  if (input.bytes.byteLength > MAX_FILE_BYTES) throw new PortalError(`${input.name} is larger than 32 MB`);
  if (!input.bytes.byteLength) throw new PortalError(`${input.name} is empty`);
  const f: StoredFile = { id: newId("fil"), name: input.name, mediaType, size: input.bytes.byteLength, text: "", textSource: "none", uploadedAt: nowIso(), uploadedBy: input.uploadedBy, purpose: input.purpose };
  if (mediaType === PDF) {
    if (Buffer.from(input.bytes.subarray(0, 5)).toString("latin1") !== "%PDF-") throw new PortalError(`${input.name} is not a PDF`);
    const info = await inspectPdf(input.bytes);
    f.pages = info.pages || undefined;
    if (info.text) {
      f.text = info.text;
      f.textSource = "pdf_text";
    }
  } else {
    f.text = Buffer.from(input.bytes).toString("utf8");
    f.textSource = "plain";
  }
  mkdirSync(FILES_DIR, { recursive: true });
  writeFileSync(fileOnDisk(f), input.bytes);
  files().push(f);
  persist();
  return f;
}

/** Store pasted/inline text as a file (synchronous; used by tools that still take `content`). */
export function storeTextFile(name: string, content: string, uploadedBy: string, purpose?: string): StoredFile {
  const fileName = /\.(txt|md|csv)$/i.test(name) ? name : `${name}.txt`;
  const f: StoredFile = { id: newId("fil"), name: fileName, mediaType: mediaTypeOf(fileName) ?? "text/plain", size: Buffer.byteLength(content), text: content, textSource: "plain", uploadedAt: nowIso(), uploadedBy, purpose };
  mkdirSync(FILES_DIR, { recursive: true });
  writeFileSync(fileOnDisk(f), content, "utf8");
  files().push(f);
  return f;
}

/** Store generated bytes synchronously (seeds attach sample PDFs this way). The caller persists. */
export function storeBytesSync(f: Omit<StoredFile, "size"> & { bytes: Uint8Array }): StoredFile {
  const { bytes, ...meta } = f;
  const stored: StoredFile = { ...meta, size: bytes.byteLength };
  mkdirSync(FILES_DIR, { recursive: true });
  writeFileSync(fileOnDisk(stored), bytes);
  files().push(stored);
  return stored;
}

/** A loaded document, ready to read: PDF bytes and text items, or a text document's lines. */
export interface LoadedDocument {
  file: StoredFile;
  pdf: Buffer | null;
  pages: PageTextItems[];
  passwordProtected?: boolean;
}

export async function loadDocument(fileId: string): Promise<LoadedDocument> {
  const file = getStoredFile(fileId);
  const bytes = readFileBytes(file);
  if (!isPdf(file)) return { file, pdf: null, pages: textDocumentPages(bytes.toString("utf8")) };
  const info = await inspectPdf(bytes);
  if (info.pages && !file.pages) file.pages = info.pages;
  return { file, pdf: bytes, pages: info.items, passwordProtected: info.passwordProtected };
}

/** Short file metadata for tool results and pages. */
export const fileMeta = (id?: string) => {
  if (!id) return null;
  const f = files().find((x) => x.id === id);
  return f ? { id: f.id, name: f.name, mediaType: f.mediaType, size: f.size, pages: f.pages ?? null, textSource: f.textSource } : null;
};
