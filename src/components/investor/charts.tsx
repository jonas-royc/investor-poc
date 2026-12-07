"use client";

// Area A — small SVG charts for the investor portal (no chart library): a line/area chart with hover read-out, a
// donut with legend, and diverging yearly bars for cash flows. Colours follow the ROYC CDS tokens in globals.css.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "@/components/ui";
import { fdate } from "@/components/ops";

/** Categorical palette (CDS primary/blue/yellow/orange + tints), validated for contrast on white. */
export const PALETTE = ["#2a7b61", "#1f62c0", "#eab310", "#d46a4a", "#5ba58a", "#164691", "#7a8294", "#af8900", "#9ed6bf", "#c94553"];

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const el = ref.current;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function niceTicks(min: number, max: number, count = 4): number[] {
  if (max <= min) max = min + 1;
  const span = max - min;
  const step0 = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) ?? step0;
  const lo = Math.floor(min / step) * step;
  const out: number[] = [];
  for (let v = lo; v <= max + step * 0.5; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

export interface LineSeries {
  key: string;
  label: string;
  color: string;
  values: (number | null)[];
  area?: boolean;
  dashed?: boolean;
}

/** Line / area chart over dates, with a hover read-out of every series. */
export function LineChart({ dates, series, height = 220, format, className, empty }: { dates: string[]; series: LineSeries[]; height?: number; format: (n: number) => string; className?: string; empty?: ReactNode }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 56, r: 12, t: 12, b: 26 };
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const max = Math.max(0, ...all);
  const min = Math.min(0, ...all);
  const ticks = useMemo(() => niceTicks(min, max), [min, max]);
  const yMin = ticks[0];
  const yMax = ticks.at(-1)!;
  const iw = Math.max(10, width - pad.l - pad.r);
  const ih = height - pad.t - pad.b;
  const x = (i: number) => pad.l + (dates.length <= 1 ? iw / 2 : (i / (dates.length - 1)) * iw);
  const y = (v: number) => pad.t + ih - ((v - yMin) / (yMax - yMin || 1)) * ih;
  if (!dates.length || !all.length) return <div className={cn("flex items-center justify-center rounded-md bg-subtle text-sm text-muted", className)} style={{ height }}>{empty ?? "No data yet"}</div>;
  const labelEvery = Math.max(1, Math.ceil(dates.length / Math.max(2, Math.floor(iw / 90))));
  return (
    <div ref={ref} className={cn("relative w-full select-none", className)} style={{ height }}>
      {width > 0 && (
        <svg width={width} height={height} className="block" onMouseLeave={() => setHover(null)}
          onMouseMove={(e) => {
            const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
            const px = e.clientX - r.left;
            const i = Math.round(((px - pad.l) / iw) * (dates.length - 1));
            setHover(Math.max(0, Math.min(dates.length - 1, i)));
          }}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} stroke="#e3e7ee" strokeDasharray={t === 0 ? undefined : "3 3"} />
              <text x={pad.l - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-gray-500 text-[11px] tabular-nums">{format(t)}</text>
            </g>
          ))}
          {dates.map((d, i) => (i % labelEvery === 0 || i === dates.length - 1) && (i === dates.length - 1 || dates.length - 1 - i >= labelEvery * 0.6) ? (
            <text key={d} x={x(i)} y={height - 8} textAnchor={i === 0 ? "start" : i === dates.length - 1 ? "end" : "middle"} className="fill-gray-500 text-[11px]">
              {new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" })}
            </text>
          ) : null)}
          {series.map((s) => {
            const pts = s.values.map((v, i) => (v === null ? null : [x(i), y(v)] as const)).filter((p): p is readonly [number, number] => p !== null);
            if (!pts.length) return null;
            const line = pts.map((p, k) => `${k ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("");
            const area = `${line}L${pts.at(-1)![0].toFixed(1)},${y(Math.max(yMin, 0)).toFixed(1)}L${pts[0][0].toFixed(1)},${y(Math.max(yMin, 0)).toFixed(1)}Z`;
            return (
              <g key={s.key}>
                {s.area && <path d={area} fill={s.color} opacity={0.1} />}
                <path d={line} fill="none" stroke={s.color} strokeWidth={2} strokeDasharray={s.dashed ? "5 4" : undefined} strokeLinejoin="round" strokeLinecap="round" />
              </g>
            );
          })}
          {hover !== null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} stroke="#c4c9d4" />
              {series.map((s) => (s.values[hover] === null ? null : <circle key={s.key} cx={x(hover)} cy={y(s.values[hover] as number)} r={3.5} fill="white" stroke={s.color} strokeWidth={2} />))}
            </g>
          )}
        </svg>
      )}
      {hover !== null && width > 0 && (
        <div className="pointer-events-none absolute top-1 z-10 min-w-40 rounded-md border border-gray-300 bg-white px-3 py-2 text-xs shadow-menu" style={{ left: Math.min(Math.max(0, x(hover) - 80), width - 180) }}>
          <p className="mb-1 font-medium text-gray-800">{fdate(dates[hover])}</p>
          {series.map((s) => (
            <p key={s.key} className="flex items-center justify-between gap-4 text-gray-600">
              <span className="inline-flex items-center gap-1.5"><span className="inline-block size-2 rounded-full" style={{ background: s.color }} />{s.label}</span>
              <span className="tabular-nums text-gray-800">{s.values[hover] === null ? "—" : format(s.values[hover] as number)}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

export function ChartLegend({ items, className }: { items: { label: string; color: string; dashed?: boolean }[]; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600", className)}>
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-4 rounded" style={{ background: i.dashed ? `repeating-linear-gradient(90deg, ${i.color} 0 4px, transparent 4px 7px)` : i.color }} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

/** Donut with a legend (label, value, %). */
export function Donut({ items, format, size = 148, center }: { items: { label: string; value: number; pct: number }[]; format: (n: number) => string; size?: number; center?: { label: string; value: string } }) {
  const [hover, setHover] = useState<number | null>(null);
  const r = size / 2;
  const stroke = 22;
  const rr = r - stroke / 2;
  const circ = 2 * Math.PI * rr;
  let acc = 0;
  if (!items.length) return <p className="py-8 text-center text-sm text-muted">Nothing to show yet.</p>;
  return (
    <div className="flex flex-wrap items-center gap-5">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
          <circle cx={r} cy={r} r={rr} fill="none" stroke="#f0f3f6" strokeWidth={stroke} />
          {items.map((it, k) => {
            const len = Math.max(0, it.pct * circ - (items.length > 1 ? 1.5 : 0));
            const el = (
              <circle key={it.label} cx={r} cy={r} r={rr} fill="none" stroke={PALETTE[k % PALETTE.length]} strokeWidth={hover === k ? stroke + 4 : stroke} strokeDasharray={`${len} ${circ - len}`} strokeDashoffset={-acc * circ} onMouseEnter={() => setHover(k)} onMouseLeave={() => setHover(null)} className="cursor-default transition-[stroke-width]" />
            );
            acc += it.pct;
            return el;
          })}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          {hover !== null ? (
            <>
              <span className="max-w-[90px] truncate text-[11px] text-gray-500">{items[hover].label}</span>
              <span className="text-sm font-bold tabular-nums text-gray-800">{(items[hover].pct * 100).toFixed(1)}%</span>
            </>
          ) : center ? (
            <>
              <span className="text-[11px] text-gray-500">{center.label}</span>
              <span className="text-sm font-bold tabular-nums text-gray-800">{center.value}</span>
            </>
          ) : null}
        </div>
      </div>
      <ul className="min-w-[160px] flex-1 space-y-1.5 text-[13px]">
        {items.map((it, k) => (
          <li key={it.label} className={cn("flex items-center gap-2 rounded px-1", hover === k && "bg-gray-100")} onMouseEnter={() => setHover(k)} onMouseLeave={() => setHover(null)}>
            <span className="inline-block size-2.5 shrink-0 rounded-sm" style={{ background: PALETTE[k % PALETTE.length] }} />
            <span className="min-w-0 flex-1 truncate text-gray-700">{it.label}</span>
            <span className="tabular-nums text-gray-500">{format(it.value)}</span>
            <span className="w-12 text-right font-medium tabular-nums text-gray-800">{(it.pct * 100).toFixed(1)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Diverging bars per year: paid in below the axis, received above. */
export function CashFlowBars({ rows, format, height = 200 }: { rows: { year: string; paidIn: number; received: number }[]; format: (n: number) => string; height?: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...rows.map((r) => Math.max(r.paidIn, r.received)));
  const pad = { t: 10, b: 22, l: 8, r: 8 };
  const half = (height - pad.t - pad.b) / 2;
  const mid = pad.t + half;
  const bw = rows.length ? Math.min(44, ((width - pad.l - pad.r) / rows.length) * 0.32) : 0;
  const cx = (i: number) => pad.l + ((i + 0.5) / Math.max(1, rows.length)) * (width - pad.l - pad.r);
  if (!rows.length) return <div className="flex items-center justify-center rounded-md bg-subtle text-sm text-muted" style={{ height }}>No cash flows yet</div>;
  return (
    <div ref={ref} className="relative w-full" style={{ height }}>
      {width > 0 && (
        <svg width={width} height={height} className="block" onMouseLeave={() => setHover(null)}>
          <line x1={pad.l} x2={width - pad.r} y1={mid} y2={mid} stroke="#c4c9d4" />
          {rows.map((r, i) => {
            const up = (r.received / max) * half;
            const down = (r.paidIn / max) * half;
            return (
              <g key={r.year} onMouseEnter={() => setHover(i)}>
                <rect x={cx(i) - bw - 1} y={mid - up} width={bw} height={Math.max(0, up)} rx={2} fill="#2a7b61" opacity={hover === null || hover === i ? 1 : 0.5} />
                <rect x={cx(i) + 1} y={mid} width={bw} height={Math.max(0, down)} rx={2} fill="#7a8294" opacity={hover === null || hover === i ? 1 : 0.5} />
                <rect x={cx(i) - bw * 1.6} y={pad.t} width={bw * 3.2} height={height - pad.t - pad.b} fill="transparent" />
                <text x={cx(i)} y={height - 6} textAnchor="middle" className="fill-gray-500 text-[11px]">{r.year}</text>
              </g>
            );
          })}
        </svg>
      )}
      {hover !== null && (
        <div className="pointer-events-none absolute top-1 z-10 rounded-md border border-gray-300 bg-white px-3 py-2 text-xs shadow-menu" style={{ left: Math.min(Math.max(0, cx(hover) - 80), width - 170) }}>
          <p className="mb-1 font-medium text-gray-800">{rows[hover].year}</p>
          <p className="flex justify-between gap-4 text-gray-600"><span>Received</span><span className="tabular-nums text-gray-800">{format(rows[hover].received)}</span></p>
          <p className="flex justify-between gap-4 text-gray-600"><span>Paid in</span><span className="tabular-nums text-gray-800">{format(rows[hover].paidIn)}</span></p>
          <p className="mt-1 flex justify-between gap-4 border-t border-gray-200 pt-1 text-gray-600"><span>Net</span><span className="tabular-nums font-medium text-gray-800">{format(rows[hover].received - rows[hover].paidIn)}</span></p>
        </div>
      )}
    </div>
  );
}

/** A tiny inline sparkline (cards). */
export function Sparkline({ values, color = "#2a7b61", width = 96, height = 28 }: { values: number[]; color?: string; width?: number; height?: number }) {
  if (values.length < 2) return null;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * width).toFixed(1)},${(height - 2 - ((v - min) / (max - min || 1)) * (height - 4)).toFixed(1)}`).join(" ");
  return (
    <svg width={width} height={height} className="block">
      <polyline points={pts} fill="none" stroke={color} strokeWidth={1.6} strokeLinejoin="round" />
    </svg>
  );
}
