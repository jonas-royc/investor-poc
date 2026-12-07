import "server-only";
import { storeFile } from "../documents/files";
import { renderPdf, type Block } from "../documents/pdf-render";
import { db, newId, nowIso } from "../db";
import type { PortalDocument } from "../types";

/**
 * Area C — generated documents (GP simulator notices and reports). Renders blocks with the platform PDF renderer,
 * stores the file (its text layer is what read_document and the Document Explainer read) and creates the document.
 */

/** "EUR 25,000.00" as printed on notices. */
export const amt = (ccy: string, n: number) => `${ccy} ${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export async function generateDocument(
  doc: Omit<PortalDocument, "id" | "fileId" | "readBy" | "visibleToInvestor" | "uploadedAt"> & { visibleToInvestor?: boolean; uploadedAt?: string },
  blocks: Block[],
  opts: { fileName?: string; author?: string; footer?: string } = {},
): Promise<PortalDocument> {
  const bytes = await renderPdf(blocks, { title: doc.title, author: opts.author ?? "Nordhavn Private Bank", footer: opts.footer });
  const name = opts.fileName ?? `${doc.title.replace(/[\\/:*?"<>|—]/g, "-").replace(/\s+/g, "-").toLowerCase()}.pdf`;
  const file = await storeFile({ name, bytes, mediaType: "application/pdf", uploadedBy: doc.uploadedBy, purpose: doc.category });
  const d: PortalDocument = { ...doc, uploadedAt: doc.uploadedAt ?? nowIso(), id: newId("doc"), fileId: file.id, readBy: [], visibleToInvestor: doc.visibleToInvestor ?? true };
  db().documents.push(d);
  return d;
}

export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
