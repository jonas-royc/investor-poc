// Generate realistic PDFs for samples (scripts/make-samples.ts) and seeded documents. Uses pdf-lib only and relative
// imports, so a Node script can import it with type stripping. Standard fonts (WinAnsi): keep text to Latin-1 plus
// € – — ‘ ’ “ ” • ….
import { PDFDocument, PDFFont, PDFPage, StandardFonts, degrees, rgb } from "pdf-lib";

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 56;
const INK = rgb(0.1, 0.1, 0.1);
const MUTED = rgb(0.42, 0.42, 0.4);
const LINE = rgb(0.82, 0.82, 0.8);

/** Replace characters the standard fonts cannot encode. */
export const winAnsi = (s: string) =>
  s
    .replace(/[−]/g, "-")
    .replace(/[   ]/g, " ")
    .replace(/[^\x20-\x7e -ÿ€–—‘’“”•…\n]/g, "?");

export type Block =
  | { kind: "title"; text: string; size?: number }
  | { kind: "text"; text: string; size?: number; bold?: boolean; color?: "muted" | "ink"; align?: "left" | "right" }
  | { kind: "columns"; left: string[]; right: string[]; size?: number; boldFirst?: boolean }
  | { kind: "kv"; rows: [string, string][]; size?: number; labelWidth?: number; boldLast?: boolean; align?: "left" | "right" }
  | { kind: "table"; columns: { header: string; width: number; align?: "left" | "right" }[]; rows: string[][]; size?: number; boldLastRow?: boolean }
  | { kind: "rule" }
  | { kind: "space"; h?: number }
  | { kind: "pagebreak" };

interface Ctx {
  doc: PDFDocument;
  page: PDFPage;
  y: number;
  regular: PDFFont;
  bold: PDFFont;
  footer?: string;
}

function newPage(c: Ctx) {
  c.page = c.doc.addPage(A4);
  c.y = A4[1] - MARGIN;
  if (c.footer) c.page.drawText(winAnsi(c.footer), { x: MARGIN, y: 28, size: 7.5, font: c.regular, color: MUTED });
}

function ensure(c: Ctx, h: number) {
  if (c.y - h < MARGIN + 10) newPage(c);
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of winAnsi(text).split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) > width && line) {
        out.push(line);
        line = word;
      } else line = next;
    }
    out.push(line);
  }
  return out;
}

/** Lay out blocks on A4 pages: Helvetica, real table columns (each cell its own text item, as a generated PDF has). */
export async function renderPdf(blocks: Block[], opts: { title?: string; author?: string; footer?: string } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  if (opts.title) doc.setTitle(winAnsi(opts.title));
  if (opts.author) doc.setAuthor(winAnsi(opts.author));
  doc.setCreator("Nordhavn Investor Portal PoC");
  const c: Ctx = { doc, page: undefined as unknown as PDFPage, y: 0, regular: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold), footer: opts.footer };
  newPage(c);
  const W = A4[0] - 2 * MARGIN;
  for (const b of blocks) {
    switch (b.kind) {
      case "title": {
        const size = b.size ?? 18;
        ensure(c, size + 8);
        c.page.drawText(winAnsi(b.text), { x: MARGIN, y: c.y - size, size, font: c.bold, color: INK });
        c.y -= size + 10;
        break;
      }
      case "text": {
        const size = b.size ?? 9.5;
        const font = b.bold ? c.bold : c.regular;
        for (const line of wrap(b.text, font, size, W)) {
          ensure(c, size + 4);
          const x = b.align === "right" ? MARGIN + W - font.widthOfTextAtSize(line, size) : MARGIN;
          if (line) c.page.drawText(line, { x, y: c.y - size, size, font, color: b.color === "muted" ? MUTED : INK });
          c.y -= size + 4;
        }
        break;
      }
      case "columns": {
        const size = b.size ?? 9.5;
        const n = Math.max(b.left.length, b.right.length);
        ensure(c, n * (size + 4));
        for (let k = 0; k < n; k++) {
          const font = b.boldFirst && k === 0 ? c.bold : c.regular;
          if (b.left[k]) c.page.drawText(winAnsi(b.left[k]), { x: MARGIN, y: c.y - size, size, font, color: k === 0 ? INK : MUTED });
          if (b.right[k]) {
            const t = winAnsi(b.right[k]);
            c.page.drawText(t, { x: MARGIN + W - font.widthOfTextAtSize(t, size), y: c.y - size, size, font, color: k === 0 ? INK : MUTED });
          }
          c.y -= size + 4;
        }
        break;
      }
      case "kv": {
        const size = b.size ?? 9.5;
        const lw = b.labelWidth ?? 170;
        b.rows.forEach(([k, v], i) => {
          ensure(c, size + 5);
          const font = b.boldLast && i === b.rows.length - 1 ? c.bold : c.regular;
          const x0 = b.align === "right" ? MARGIN + W - lw - 130 : MARGIN;
          c.page.drawText(winAnsi(k), { x: x0, y: c.y - size, size, font: b.boldLast && i === b.rows.length - 1 ? c.bold : c.regular, color: MUTED });
          const t = winAnsi(v);
          if (b.align === "right") c.page.drawText(t, { x: MARGIN + W - font.widthOfTextAtSize(t, size), y: c.y - size, size, font, color: INK });
          else c.page.drawText(t, { x: x0 + lw, y: c.y - size, size, font, color: INK });
          c.y -= size + 5;
        });
        break;
      }
      case "table": {
        const size = b.size ?? 9;
        const total = b.columns.reduce((a, col) => a + col.width, 0);
        const xs: number[] = [];
        let x = MARGIN;
        for (const col of b.columns) {
          xs.push(x);
          x += (col.width / total) * W;
        }
        const colW = (i: number) => (b.columns[i].width / total) * W;
        const drawRow = (cells: string[], font: PDFFont, color = INK) => {
          const wrapped = cells.map((cell, i) => wrap(cell, font, size, colW(i) - 8));
          const lines = Math.max(...wrapped.map((w) => w.length));
          ensure(c, lines * (size + 3) + 6);
          wrapped.forEach((ls, i) =>
            ls.forEach((l, j) => {
              const align = b.columns[i].align ?? "left";
              const tx = align === "right" ? xs[i] + colW(i) - 4 - font.widthOfTextAtSize(l, size) : xs[i] + (i === 0 ? 0 : 4);
              if (l) c.page.drawText(l, { x: tx, y: c.y - size - j * (size + 3), size, font, color });
            }),
          );
          c.y -= lines * (size + 3) + 5;
        };
        drawRow(b.columns.map((col) => col.header), c.bold, MUTED);
        c.page.drawLine({ start: { x: MARGIN, y: c.y + 2 }, end: { x: MARGIN + W, y: c.y + 2 }, thickness: 0.6, color: LINE });
        c.y -= 3;
        b.rows.forEach((r, i) => {
          if (b.boldLastRow && i === b.rows.length - 1) {
            c.page.drawLine({ start: { x: MARGIN, y: c.y + 2 }, end: { x: MARGIN + W, y: c.y + 2 }, thickness: 0.6, color: LINE });
            c.y -= 3;
          }
          drawRow(r, b.boldLastRow && i === b.rows.length - 1 ? c.bold : c.regular);
        });
        break;
      }
      case "rule":
        ensure(c, 10);
        c.page.drawLine({ start: { x: MARGIN, y: c.y - 4 }, end: { x: MARGIN + W, y: c.y - 4 }, thickness: 0.6, color: LINE });
        c.y -= 12;
        break;
      case "space":
        c.y -= b.h ?? 10;
        break;
      case "pagebreak":
        newPage(c);
        break;
    }
  }
  return doc.save();
}

/**
 * A text document as a PDF in Courier, one text line per drawn line, keeping its column layout (seeded documents are
 * written as aligned text). pdf.js reports one text item per line, so citations work line by line.
 */
export async function textPdf(text: string, opts: { title?: string; size?: number } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  if (opts.title) doc.setTitle(winAnsi(opts.title));
  doc.setCreator("Nordhavn Investor Portal PoC");
  const font = await doc.embedFont(StandardFonts.Courier);
  const size = opts.size ?? 8.6;
  const maxChars = Math.floor((A4[0] - 2 * 48) / font.widthOfTextAtSize("M", size));
  const lines = winAnsi(text)
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .flatMap((l) => {
      if (l.length <= maxChars) return [l];
      const out: string[] = [];
      let rest = l;
      while (rest.length > maxChars) {
        const cut = rest.lastIndexOf(" ", maxChars) > 20 ? rest.lastIndexOf(" ", maxChars) : maxChars;
        out.push(rest.slice(0, cut));
        rest = rest.slice(cut).trimStart();
      }
      out.push(rest);
      return out;
    });
  let page = doc.addPage(A4);
  let y = A4[1] - 56;
  for (const l of lines) {
    if (y < 56) {
      page = doc.addPage(A4);
      y = A4[1] - 56;
    }
    if (l.trim()) page.drawText(l, { x: 48, y, size, font, color: INK });
    y -= size * 1.45;
  }
  return doc.save();
}

/** An image-only PDF (a "scan"): the PNG on an A4 page, slightly rotated, with no text layer. */
export async function imagePdf(png: Uint8Array, opts: { title?: string; rotate?: number } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  if (opts.title) doc.setTitle(winAnsi(opts.title));
  doc.setCreator("Canon iR-ADV C5535 (scan)");
  const img = await doc.embedPng(png);
  const page = doc.addPage(A4);
  page.drawRectangle({ x: 0, y: 0, width: A4[0], height: A4[1], color: rgb(0.97, 0.965, 0.95) });
  const w = A4[0] - 30;
  const h = (img.height / img.width) * w;
  page.drawImage(img, { x: 18, y: A4[1] - h - 12, width: w, height: h, rotate: degrees(opts.rotate ?? 0.5), opacity: 0.96 });
  return doc.save();
}
