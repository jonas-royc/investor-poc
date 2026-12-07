"use client";

import { Download, ExternalLink, FileText, FileType2, Minus, Plus } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Spinner, cn } from "@/components/ui";
import type { DocumentCitation } from "@/lib/portal/types";
import { fileUrl, fmtSize } from "./upload";

/**
 * The document pane of a review page (ROYC features/document-citations/components/document-pane): renders the PDF's
 * pages (pdf.js in the browser — the same pdf.js build as the server, so text-item indices line up) and marks the
 * text items the selected value cites. A text document is shown line by line with the same marks. Clicking a cited
 * item picks the value that cites it (`selectable`). A span whose text differs from the item's is ignored, so a
 * viewer/server mismatch highlights nothing rather than the wrong text.
 */

export interface PaneFile {
  id: string;
  name: string;
  mediaType: string;
  size?: number;
  pages?: number | null;
}

type Rect = { x: number; y: number; w: number; h: number };
interface RenderedPage {
  width: number;
  height: number;
  items: { str: string; rect: Rect }[];
}

const citesItem = (c: Pick<DocumentCitation, "spans">, pageIndex: number, itemIndex: number, str: string) => c.spans.some((s) => s.pageIndex === pageIndex && s.itemIndex === itemIndex && s.text === str);

/** Where `quote` sits in `str` (case- and whitespace-tolerant), as fractions of the string, or null. */
function quoteRange(str: string, quote: string | null): [number, number] | null {
  const q = quote?.trim();
  if (!q) return null;
  const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"), "i");
  const m = re.exec(str);
  if (!m || m[0].length === str.length) return null;
  return [m.index / str.length, (m.index + m[0].length) / str.length];
}

const mul = (a: number[], b: number[]) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];

export function DocumentPane<K extends string>({
  file,
  text,
  active,
  selectable,
  onSelect,
  className,
  maxHeight = "calc(100vh - 140px)",
}: {
  file: PaneFile | null | undefined;
  /** Text of a text document (falls back to fetching the file). */
  text?: string | null;
  active?: DocumentCitation | null;
  /** Citations by key in form order; clicking an item one of them cites selects the first such key. */
  selectable?: ReadonlyMap<K, DocumentCitation>;
  onSelect?: (key: K) => void;
  className?: string;
  maxHeight?: string;
}) {
  const isPdf = file?.mediaType === "application/pdf";
  const [zoom, setZoom] = useState(1);
  return (
    <div className={cn("flex min-w-0 flex-col rounded-lg border border-line bg-white", className)}>
      <div className="flex items-center gap-2 border-b border-line px-3.5 py-2.5">
        {isPdf ? <FileType2 size={15} className="shrink-0 text-danger" /> : <FileText size={15} className="shrink-0 text-muted" />}
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">{file?.name ?? "Document"}</span>
        {file && (
          <span className="flex shrink-0 items-center gap-2 text-[11px] text-faint">
            {file.pages ? `${file.pages} page${file.pages === 1 ? "" : "s"} · ` : ""}
            {file.size ? fmtSize(file.size) : ""}
            {isPdf && (
              <span className="ml-1 inline-flex items-center rounded-md border border-line">
                <button className="px-1.5 py-0.5 hover:text-ink" onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.2).toFixed(1)))} aria-label="Zoom out">
                  <Minus size={11} />
                </button>
                <span className="w-9 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
                <button className="px-1.5 py-0.5 hover:text-ink" onClick={() => setZoom((z) => Math.min(2.4, +(z + 0.2).toFixed(1)))} aria-label="Zoom in">
                  <Plus size={11} />
                </button>
              </span>
            )}
            <a href={fileUrl(file.id)} target="_blank" rel="noreferrer" className="hover:text-ink" title="Open in a new tab">
              <ExternalLink size={13} />
            </a>
            <a href={fileUrl(file.id, true)} className="hover:text-ink" title="Download">
              <Download size={13} />
            </a>
          </span>
        )}
      </div>
      {!file ? (
        <p className="px-4 py-10 text-center text-[13px] text-muted">No document attached.</p>
      ) : isPdf ? (
        <PdfPages fileId={file.id} zoom={zoom} active={active ?? null} selectable={selectable} onSelect={onSelect} maxHeight={maxHeight} />
      ) : (
        <TextLines fileId={file.id} text={text} active={active ?? null} selectable={selectable} onSelect={onSelect} maxHeight={maxHeight} />
      )}
    </div>
  );
}

/** Scroll `box` so the first mark is in view (inside the pane only, never the window). */
function scrollToMark(box: HTMLElement | null) {
  const mark = box?.querySelector<HTMLElement>("[data-mark]");
  if (!box || !mark) return;
  const b = box.getBoundingClientRect();
  const m = mark.getBoundingClientRect();
  if (m.top >= b.top + 24 && m.bottom <= b.bottom - 24) return;
  box.scrollTo({ top: box.scrollTop + (m.top - b.top) - b.height / 3, behavior: "smooth" });
}

function PdfPages<K extends string>({ fileId, zoom, active, selectable, onSelect, maxHeight }: { fileId: string; zoom: number; active: DocumentCitation | null; selectable?: ReadonlyMap<K, DocumentCitation>; onSelect?: (key: K) => void; maxHeight: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [pages, setPages] = useState<RenderedPage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canvases = useRef<(HTMLCanvasElement | null)[]>([]);
  const docRef = useRef<Awaited<ReturnType<typeof import("unpdf").getDocumentProxy>> | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.floor(el.clientWidth - 24)));
    ro.observe(el);
    setWidth(Math.floor(el.clientWidth - 24));
    return () => ro.disconnect();
  }, []);

  // Load the document once.
  useEffect(() => {
    let cancelled = false;
    setPages(null);
    setError(null);
    (async () => {
      try {
        const res = await fetch(fileUrl(fileId));
        if (!res.ok) throw new Error(`Could not load the document (${res.status})`);
        const data = new Uint8Array(await res.arrayBuffer());
        const { getDocumentProxy } = await import("unpdf");
        const pdf = await getDocumentProxy(data);
        if (cancelled) return;
        docRef.current = pdf;
        setPages([]);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fileId]);

  // Render every page at the pane's width.
  const loaded = pages !== null;
  useEffect(() => {
    const pdf = docRef.current;
    if (!pdf || !loaded || width <= 0) return;
    let cancelled = false;
    (async () => {
      const out: RenderedPage[] = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const scale = (width / base.width) * zoom;
        const viewport = page.getViewport({ scale });
        const content = await page.getTextContent();
        const items = content.items.map((it) => {
          if (!("str" in it)) return { str: "", rect: { x: 0, y: 0, w: 0, h: 0 } };
          const tx = mul(viewport.transform as number[], it.transform as number[]);
          const fh = Math.hypot(tx[2], tx[3]);
          return { str: it.str, rect: { x: tx[4], y: tx[5] - fh * 0.86, w: Math.max(it.width * scale, 2), h: fh * 1.12 } };
        });
        out.push({ width: viewport.width, height: viewport.height, items });
        if (cancelled) return;
      }
      setPages(out);
    })().catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [loaded, width, zoom]);

  // Paint the canvases once the page boxes exist (at device pixel ratio for sharp text).
  useEffect(() => {
    const pdf = docRef.current;
    if (!pdf || !pages?.length) return;
    let cancelled = false;
    const tasks: { cancel: () => void }[] = [];
    (async () => {
      const dpr = window.devicePixelRatio || 1;
      for (let n = 1; n <= pages.length; n++) {
        const canvas = canvases.current[n - 1];
        if (!canvas || cancelled) continue;
        const page = await pdf.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: (pages[n - 1].width / base.width) * dpr });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const ctx = canvas.getContext("2d");
        if (!ctx || cancelled) continue;
        const task = page.render({ canvas, canvasContext: ctx, viewport });
        tasks.push(task);
        await task.promise.catch(() => {});
      }
    })();
    return () => {
      cancelled = true;
      tasks.forEach((t) => t.cancel());
    };
  }, [pages]);

  useEffect(() => {
    if (active && pages?.length) requestAnimationFrame(() => scrollToMark(box.current));
  }, [active, pages]);

  const selectableEntries = useMemo(() => (selectable ? [...selectable.entries()] : []), [selectable]);

  return (
    <div ref={box} className="overflow-auto bg-subtle/70 p-3" style={{ maxHeight }}>
      {error && <p className="py-10 text-center text-[13px] text-danger">{error}</p>}
      {!error && (!pages || !pages.length) && (
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      )}
      {pages?.map((p, pageIndex) => (
        <div key={pageIndex} className="relative mx-auto mb-3 bg-white shadow-sm ring-1 ring-line" style={{ width: p.width, height: p.height }}>
          <canvas ref={(el) => void (canvases.current[pageIndex] = el)} style={{ width: p.width, height: p.height }} className="absolute inset-0" />
          {p.items.map((it, itemIndex) => {
            if (!it.str.trim()) return null;
            const marked = active && citesItem(active, pageIndex, itemIndex, it.str);
            const key = selectableEntries.find(([, c]) => citesItem(c, pageIndex, itemIndex, it.str))?.[0];
            if (!marked && key === undefined) return null;
            const range = marked ? quoteRange(it.str, active!.sourceText) : null;
            const r = range ? { ...it.rect, x: it.rect.x + it.rect.w * range[0], w: it.rect.w * (range[1] - range[0]) } : it.rect;
            return (
              <button
                key={itemIndex}
                type="button"
                data-mark={marked ? "" : undefined}
                title={it.str}
                onClick={() => key !== undefined && onSelect?.(key)}
                className={cn("absolute rounded-[2px]", marked ? "bg-yellow-300/55 ring-2 ring-yellow-500" : "cursor-pointer hover:bg-yellow-300/30")}
                style={{ left: r.x - 1, top: r.y - 1, width: r.w + 2, height: r.h + 2 }}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}

function TextLines<K extends string>({ fileId, text, active, selectable, onSelect, maxHeight }: { fileId: string; text?: string | null; active: DocumentCitation | null; selectable?: ReadonlyMap<K, DocumentCitation>; onSelect?: (key: K) => void; maxHeight: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [fetched, setFetched] = useState<string | null>(null);
  useEffect(() => {
    if (text !== undefined && text !== null) return;
    let cancelled = false;
    fetch(fileUrl(fileId))
      .then((r) => r.text())
      .then((t) => !cancelled && setFetched(t))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [fileId, text]);
  const body = text ?? fetched;
  const lines = useMemo(() => (body ?? "").replace(/\r\n?/g, "\n").split("\n"), [body]);
  useEffect(() => {
    if (active) requestAnimationFrame(() => scrollToMark(box.current));
  }, [active]);
  const entries = useMemo(() => (selectable ? [...selectable.entries()] : []), [selectable]);
  if (body === null) return <div className="flex justify-center py-16"><Spinner /></div>;
  return (
    <div ref={box} className="overflow-auto bg-subtle/40 p-4 font-mono text-[12px] leading-relaxed text-ink" style={{ maxHeight }}>
      {lines.map((line, i) => {
        const marked = !!active && citesItem(active, 0, i, line);
        const key = entries.find(([, c]) => citesItem(c, 0, i, line))?.[0];
        const range = marked ? quoteRange(line, active!.sourceText) : null;
        const content = !line ? " " : range ? (
          <>
            {line.slice(0, Math.round(range[0] * line.length))}
            <mark data-mark="" className="rounded-[2px] bg-yellow-300/60 text-ink ring-2 ring-yellow-500">{line.slice(Math.round(range[0] * line.length), Math.round(range[1] * line.length))}</mark>
            {line.slice(Math.round(range[1] * line.length))}
          </>
        ) : marked ? (
          <mark data-mark="" className="rounded-[2px] bg-yellow-300/60 text-ink ring-2 ring-yellow-500">{line}</mark>
        ) : (
          line
        );
        return (
          <div key={i} onClick={() => key !== undefined && onSelect?.(key)} className={cn("whitespace-pre-wrap", key !== undefined && !marked && "cursor-pointer rounded-[2px] hover:bg-yellow-300/25")}>
            {content}
          </div>
        );
      })}
    </div>
  );
}
