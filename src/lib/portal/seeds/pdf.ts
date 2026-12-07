import "server-only";
import { PDF, storeBytesSync } from "../documents/files";
import { renderPdf, type Block } from "../documents/pdf-render";
import { db } from "../db";
import { sid } from "./kit";
import type { PortalDocument } from "../types";

/** "EUR 25,000.00" as printed on notices. */
export const amt = (ccy: string, n: number) => `${ccy} ${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Plain text of the blocks (what read_document returns for seeded PDFs; the PDF's text layer prints the same). */
function blocksText(blocks: Block[]): string {
  const out: string[] = [];
  for (const b of blocks) {
    switch (b.kind) {
      case "title":
      case "text":
        out.push(b.text);
        break;
      case "columns":
        b.left.forEach((l, i) => out.push([l, b.right[i]].filter(Boolean).join("    ")));
        break;
      case "kv":
        for (const [k, v] of b.rows) out.push(`${k}: ${v}`);
        break;
      case "table":
        out.push(b.columns.map((c) => c.header).join(" | "));
        for (const r of b.rows) out.push(r.join(" | "));
        break;
      case "rule":
      case "space":
        break;
      case "pagebreak":
        out.push("");
        break;
    }
  }
  return out.join("\n");
}

/** Render blocks to a PDF, store it under a deterministic file id and create the PortalDocument. */
export async function seedDocument(
  doc: Omit<PortalDocument, "id" | "fileId" | "readBy" | "visibleToInvestor"> & { readBy?: string[]; visibleToInvestor?: boolean },
  blocks: Block[],
  opts: { fileName?: string; author?: string; footer?: string } = {},
): Promise<PortalDocument> {
  const bytes = await renderPdf(blocks, { title: doc.title, author: opts.author ?? "Nordhavn Private Bank", footer: opts.footer });
  const name = opts.fileName ?? `${doc.title.replace(/[\\/:*?"<>|]/g, "-")}.pdf`;
  const file = storeBytesSync({ id: sid("fil"), name, mediaType: PDF, text: blocksText(blocks), textSource: "pdf_text", uploadedAt: doc.uploadedAt, uploadedBy: doc.uploadedBy, purpose: doc.category, bytes });
  const d: PortalDocument = { ...doc, id: sid("doc"), fileId: file.id, readBy: doc.readBy ?? [], visibleToInvestor: doc.visibleToInvestor ?? true };
  db().documents.push(d);
  return d;
}
