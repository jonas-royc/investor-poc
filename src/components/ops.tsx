"use client";

import { ArrowDown, ArrowUp, Bot, Check, ChevronRight, ChevronsUpDown, Cpu, KeyRound, Loader2, RefreshCw, User, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { isValidElement, useEffect, useId, useState, type ReactNode } from "react";
import type { Actor, Approval } from "@/lib/portal/types";
import { Button, callTool, cn, relativeTime, usePolling, useTool } from "./ui";
import { BASE } from "@/lib/base";

// ---------- Formatting ----------

const CCY_SYMBOL: Record<string, string> = { USD: "$", EUR: "€", GBP: "£", SEK: "kr " };

export function money(n: number | null | undefined, ccy = "USD", opts: { compact?: boolean; cents?: boolean; sign?: boolean } = {}): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  const sym = CCY_SYMBOL[ccy] ?? `${ccy} `;
  const neg = n < 0;
  const abs = Math.abs(n);
  let body: string;
  if (opts.compact) {
    if (abs >= 1e9) body = `${(abs / 1e9).toFixed(2)}bn`;
    else if (abs >= 1e6) body = `${(abs / 1e6).toFixed(abs >= 1e8 ? 0 : 1)}m`;
    else if (abs >= 1e3) body = `${(abs / 1e3).toFixed(0)}k`;
    else body = abs.toFixed(0);
  } else {
    body = abs.toLocaleString("en-US", { minimumFractionDigits: opts.cents ? 2 : 0, maximumFractionDigits: opts.cents ? 2 : 0 });
  }
  const sign = neg ? "−" : opts.sign && n > 0 ? "+" : "";
  return `${sign}${sym}${body}`;
}

export const pct = (x: number | null | undefined, digits = 1) => (x === null || x === undefined ? "—" : `${(x * 100).toFixed(digits)}%`);
export const mult = (x: number | null | undefined) => (x === null || x === undefined ? "—" : `${x.toFixed(2)}x`);
export const fdate = (d?: string) => (d ? new Date(d.length === 10 ? `${d}T00:00:00Z` : d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—");

// ---------- Pills ----------

type Tone = "green" | "gray" | "amber" | "red" | "blue" | "ink";
// ROYC CDS tags: a tinted fill with a 1px inset outline of the same hue; the label stays grey.
const TONES: Record<Tone, string> = {
  green: "bg-green-100 text-gray-700 outline-green-300",
  gray: "bg-gray-100 text-gray-700 outline-gray-300",
  amber: "bg-yellow-100 text-gray-700 outline-yellow-300",
  red: "bg-red-100 text-gray-700 outline-red-300",
  blue: "bg-blue-100 text-gray-700 outline-blue-300",
  ink: "bg-gray-800 text-white outline-gray-800",
};

export function Pill({ tone = "gray", children, className, title }: { tone?: Tone; children: ReactNode; className?: string; title?: string }) {
  return (
    <span title={title} className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-xs leading-4 tracking-[0.1px] outline -outline-offset-1", TONES[tone], className)}>
      {children}
    </span>
  );
}

const STATUS_TONE: Record<string, Tone> = {
  draft: "gray",
  pending_approval: "amber",
  pending: "amber",
  issued: "blue",
  partially_paid: "amber",
  paid: "green",
  approved: "green",
  posted: "green",
  matched: "green",
  processed: "green",
  done: "green",
  closed: "ink",
  open: "blue",
  cancelled: "gray",
  rejected: "red",
  failed: "red",
  reversed: "gray",
  unmatched: "amber",
  excluded: "gray",
  new: "blue",
  processing: "amber",
  needs_review: "red",
  todo: "amber",
  sent: "green",
  active: "green",
  realized: "ink",
  written_off: "red",
  expired: "red",
  investing: "green",
  harvesting: "blue",
  fundraising: "amber",
  // ROYC operations statuses (upper-case values are lower-cased before lookup)
  to_review: "blue",
  changes_requested: "amber",
  on_hold: "red",
  archived: "gray",
  transferred_out: "gray",
  waiting_signature: "amber",
  signed: "green",
  canceled: "gray",
  calculated: "amber",
  reconciled: "blue",
  distributed: "green",
  settled: "ink",
  ongoing: "blue",
  overdue: "red",
  unpaid: "amber",
  overpaid: "blue",
  to_send: "blue",
  sent_for_payment: "amber",
  queried: "red",
  ready: "blue",
  published: "green",
  scheduled: "blue",
  sending: "amber",
  admitted: "green",
  board_resolution_pending: "amber",
  ready_to_close: "blue",
  match: "green",
  mismatch: "red",
  missing_in_statement: "amber",
  not_in_calculation: "amber",
  submitted: "blue",
  acknowledged: "green",
  inactive: "gray",
  extracted: "blue",
  extracting: "amber",
  ingested: "green",
  uploaded: "gray",
  final: "green",
  unreconciled: "amber",
  missing: "gray",
  in_review: "amber",
  incomplete: "amber",
  confirmed: "green",
  expected: "amber",
  needs_setup: "amber",
  updates_pending: "amber",
  // Nordhavn Investor Portal statuses
  onboarding: "blue",
  invited: "blue",
  awaiting_signature: "amber",
  submitted_to_gp: "blue",
  accepted: "green",
  due: "amber",
  viewed: "blue",
  declined: "gray",
  revoked: "gray",
  waiting_on_advisor: "amber",
  waiting_on_investor: "blue",
  redeemed: "gray",
  queued: "gray",
  reading: "amber",
  applied: "green",
  attention: "amber",
  consistent: "green",
};

const STATUS_LABEL: Record<string, string> = { submitted_to_gp: "submitted to GP", waiting_on_advisor: "waiting on advisor", waiting_on_investor: "waiting on investor", pending_approval: "awaiting approval", transferred_out: "transferred", board_resolution_pending: "board resolution pending", sent_for_payment: "sent for payment", expected: "upcoming" };

/** Status tag. Accepts lower-case or UPPER_CASE values; `label` overrides the text. */
export function StatusPill({ status, className, label }: { status: string; className?: string; label?: string }) {
  const key = status.toLowerCase();
  const text = label ?? STATUS_LABEL[key] ?? key.replace(/[_-]/g, " ");
  return (
    <Pill tone={STATUS_TONE[key] ?? "gray"} className={className}>
      {text.charAt(0).toUpperCase() + text.slice(1)}
    </Pill>
  );
}

export function ActorChip({ actor, approvedBy, className }: { actor?: Actor; approvedBy?: Actor; className?: string }) {
  if (!actor) return <span className="text-faint">—</span>;
  const Icon = actor.type === "agent" ? Bot : actor.type === "api" ? KeyRound : actor.type === "system" ? Cpu : User;
  const inner = (
    <span className={cn("inline-flex items-center gap-1 text-[12px]", actor.type === "agent" ? "text-accent" : "text-ink-soft")}>
      <Icon size={12} className="shrink-0" />
      <span className="truncate">{actor.name}</span>
    </span>
  );
  return (
    <span className={cn("inline-flex min-w-0 flex-wrap items-center gap-x-1.5", className)}>
      {actor.runId ? (
        <Link href={`/admin/runs/${actor.runId}`} className="hover:underline" title={actor.onBehalfOf ? `Agent acting for ${actor.onBehalfOf}` : undefined}>
          {inner}
        </Link>
      ) : (
        inner
      )}
      {approvedBy && (
        <span className="inline-flex items-center gap-0.5 text-[11px] text-faint">
          <Check size={10} /> {approvedBy.name}
        </span>
      )}
    </span>
  );
}

// ---------- Stats ----------

export function Stat({ label, value, sub, className, tone }: { label: string; value: ReactNode; sub?: ReactNode; className?: string; tone?: "danger" | "accent" }) {
  return (
    <div className={cn("rounded-lg border border-gray-300 bg-white px-4 py-4", className)}>
      <p className="text-sm leading-5 text-gray-600">{label}</p>
      <p className={cn("mt-1 text-xl leading-7 font-bold tabular-nums tracking-[-0.28px]", tone === "danger" ? "text-danger" : tone === "accent" ? "text-accent" : "text-gray-800")}>{value}</p>
      {sub && <div className="mt-0.5 text-xs leading-4 tracking-[0.1px] text-gray-600">{sub}</div>}
    </div>
  );
}

// ---------- Tables ----------

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  align?: "left" | "right" | "center";
  className?: string;
  width?: string;
  /** Value to sort by. Without it, the column sorts by the text it displays (money, %, x, dates and "5m ago" are understood). */
  sortValue?: (row: T) => SortValue;
  /** Set false to make the column unsortable (columns with an empty header are unsortable anyway). */
  sortable?: boolean;
}

// ---------- Sorting (shared by DataTable and hand-built tables) ----------

export type SortValue = string | number | null | undefined;
export type SortState = { key: string; dir: "asc" | "desc" } | null;

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };
const UNIT: Record<string, number> = { bn: 1e9, m: 1e6, k: 1e3 };

/** Plain text of a rendered cell: strings, numbers and children, plus common display props (StatusPill status, ActorChip actor). */
export function nodeText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).filter(Boolean).join(" ");
  if (isValidElement(node)) {
    const p = node.props as { children?: ReactNode; status?: string; label?: ReactNode; value?: ReactNode; title?: string; actor?: Actor };
    if (p.children !== undefined && p.children !== null) return nodeText(p.children);
    if (p.actor) return p.actor.name;
    return [p.status, p.label, p.value, p.title].map((x) => (typeof x === "string" || typeof x === "number" ? String(x) : isValidElement(x) ? nodeText(x) : "")).find(Boolean) ?? "";
  }
  return "";
}

/** Turn displayed text into something comparable: a number (amounts, %, multiples, dates, relative times) or a string. */
export function parseSortText(raw: string): SortValue {
  const t = raw.replace(/\s+/g, " ").trim();
  if (!t || t === "—" || t === "-" || t === "–") return null;
  if (/^just now$/i.test(t)) return Date.now();
  const rel = t.match(/^(\d+)\s?([smhd]) ago$/i);
  if (rel) return Date.now() - Number(rel[1]) * { s: 1e3, m: 6e4, h: 36e5, d: 864e5 }[rel[2].toLowerCase() as "s" | "m" | "h" | "d"];
  const dmy = t.match(/^(\d{1,2}) ([A-Za-z]{3,4})\.? (\d{4})\b/);
  if (dmy && MONTHS[dmy[2].toLowerCase()] !== undefined) return Date.UTC(Number(dmy[3]), MONTHS[dmy[2].toLowerCase()], Number(dmy[1]));
  if (/^\d{4}-\d{2}-\d{2}(T|$|\s)/.test(t)) return Date.parse(t.length === 10 ? `${t}T00:00:00Z` : t);
  const num = t.match(/^\(?([+\-−]?)\s?(?:[€$£]|kr\s|[A-Z]{3}\s)?([+\-−]?)([\d,]*\.?\d+)\s?(bn|m|k|%|x)?\)?(?=$|[\s(·/])/);
  if (num && !/^\d{4}-Q\d/.test(t)) {
    let n = Number(num[3].replace(/,/g, ""));
    if (num[4] && UNIT[num[4]]) n *= UNIT[num[4]];
    if (num[1] === "-" || num[1] === "−" || num[2] === "-" || num[2] === "−" || (t.startsWith("(") && t.includes(")"))) n = -n;
    return n;
  }
  return t.toLowerCase();
}

/** Sort rows by a value accessor. Empty values always go last; numbers sort before text. */
export function sortRows<T>(rows: T[], value: (row: T) => SortValue, dir: "asc" | "desc"): T[] {
  const keyed = rows.map((row) => ({ row, v: value(row) }));
  keyed.sort((a, b) => {
    const an = a.v === null || a.v === undefined || a.v === "";
    const bn = b.v === null || b.v === undefined || b.v === "";
    if (an || bn) return an === bn ? 0 : an ? 1 : -1;
    let c: number;
    if (typeof a.v === "number" && typeof b.v === "number") c = a.v - b.v;
    else if (typeof a.v === "number") c = -1;
    else if (typeof b.v === "number") c = 1;
    else c = String(a.v).localeCompare(String(b.v), undefined, { numeric: true, sensitivity: "base" });
    return dir === "asc" ? c : -c;
  });
  return keyed.map((k) => k.row);
}

/** Click cycle for a column: ascending, then descending, then back to the original order. */
export function nextSort(current: SortState, key: string): SortState {
  if (!current || current.key !== key) return { key, dir: "asc" };
  return current.dir === "asc" ? { key, dir: "desc" } : null;
}

/** Header cell content for a sortable column: a button with a direction arrow. */
export function SortButton({ label, active, align, onClick }: { label: ReactNode; active?: "asc" | "desc"; align?: "left" | "right" | "center"; onClick: () => void }) {
  const Icon = active === "asc" ? ArrowUp : active === "desc" ? ArrowDown : ChevronsUpDown;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn("group/sort inline-flex items-center gap-1 rounded uppercase hover:text-gray-800 focus-visible:outline-2 focus-visible:outline-accent", align === "right" && "flex-row-reverse", active && "text-gray-800")}
      title={active === "asc" ? "Sorted ascending — click for descending" : active === "desc" ? "Sorted descending — click to clear" : "Sort by this column"}
    >
      <span>{label}</span>
      <Icon size={12} className={cn("shrink-0", active ? "opacity-100" : "opacity-0 group-hover/sort:opacity-60")} aria-hidden />
    </button>
  );
}

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  href,
  onRowClick,
  empty = "Nothing here yet.",
  footer,
  dense,
  className,
  rowClassName,
}: {
  rows: T[] | undefined;
  columns: Column<T>[];
  rowKey: (row: T) => string;
  href?: (row: T) => string | undefined;
  onRowClick?: (row: T) => void;
  empty?: ReactNode;
  footer?: ReactNode;
  dense?: boolean;
  className?: string;
  rowClassName?: (row: T) => string | undefined;
}) {
  const router = useRouter();
  const [sort, setSort] = useState<SortState>(null);
  if (!rows) {
    return (
      <div className={cn("space-y-1.5", className)}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-10 animate-pulse rounded-lg bg-subtle" />
        ))}
      </div>
    );
  }
  // CDS operations table: 40px compact rows, 48px regular rows.
  const pad = dense ? "px-3 py-2" : "px-4 py-3";
  const isSortable = (c: Column<T>) => c.sortable !== false && Boolean(c.header);
  const sortCol = sort ? columns.find((c) => c.key === sort.key && isSortable(c)) : undefined;
  const shown = sort && sortCol ? sortRows(rows, sortCol.sortValue ?? ((r) => parseSortText(nodeText(sortCol.cell(r)))), sort.dir) : rows;
  return (
    <div className={cn("overflow-x-auto rounded-lg border border-gray-300 bg-white", className)}>
      <table className="w-full text-sm leading-5 text-gray-700">
        <thead>
          <tr className="border-b border-gray-300 bg-gray-100">
            {columns.map((c) => (
              <th
                key={c.key}
                style={c.width ? { width: c.width } : undefined}
                aria-sort={sort?.key === c.key ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
                className={cn("whitespace-nowrap text-[10px] leading-4 font-medium tracking-[0.4px] uppercase text-gray-600", pad, c.align === "right" ? "text-right" : c.align === "center" ? "text-center" : "text-left", c.className)}
              >
                {isSortable(c) && rows.length > 1 ? (
                  <SortButton label={c.header} align={c.align} active={sort?.key === c.key ? sort.dir : undefined} onClick={() => setSort(nextSort(sort, c.key))} />
                ) : (
                  c.header
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="px-4 py-10 text-center text-sm text-muted">
                {empty}
              </td>
            </tr>
          )}
          {shown.map((row) => {
            const link = href?.(row);
            const clickable = Boolean(link || onRowClick);
            return (
              <tr
                key={rowKey(row)}
                onClick={clickable ? () => (onRowClick ? onRowClick(row) : link && router.push(link)) : undefined}
                className={cn("border-t border-gray-300 first:border-t-0", clickable && "cursor-pointer hover:bg-gray-100 active:bg-gray-200", rowClassName?.(row))}
              >
                {columns.map((c) => (
                  <td key={c.key} className={cn(pad, "align-middle", c.align === "right" ? "text-right tabular-nums" : c.align === "center" ? "text-center" : "text-left", c.className)}>
                    {c.cell(row)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
        {footer && <tfoot className="border-t border-gray-400 bg-gray-200 font-medium text-gray-800">{footer}</tfoot>}
      </table>
    </div>
  );
}

// ---------- Tabs (synced to ?tab=) ----------

export function useTab<T extends string>(defaultTab: T): [T, (t: T) => void] {
  const search = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const tab = (search.get("tab") as T) || defaultTab;
  const setTab = (t: T) => {
    const p = new URLSearchParams(search.toString());
    if (t === defaultTab) p.delete("tab");
    else p.set("tab", t);
    const qs = p.toString();
    router.replace(`${pathname}${qs ? `?${qs}` : ""}`, { scroll: false });
  };
  return [tab, setTab];
}

export function Tabs<T extends string>({ tabs, value, onChange, className }: { tabs: { key: T; label: ReactNode; count?: number }[]; value: T; onChange: (t: T) => void; className?: string }) {
  return (
    // CDS tabs: every tab carries a bottom border; the active one turns primary.
    <nav className={cn("flex overflow-x-auto border-b border-gray-300", className)}>
      {tabs.map((t) => (
        <button
          key={t.key}
          onClick={() => onChange(t.key)}
          className={cn(
            "-mb-px inline-flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2 text-sm leading-5 font-medium transition-colors",
            value === t.key ? "border-primary-600 text-primary-700 hover:bg-primary-100 hover:text-primary-800" : "border-transparent text-gray-600 hover:border-primary-500 hover:bg-primary-100 hover:text-primary-600",
          )}
        >
          {t.label}
          {t.count !== undefined && t.count > 0 && <span className={cn("inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-full px-1.5 text-xs leading-4 font-medium", value === t.key ? "bg-primary-600 text-white" : "bg-gray-200 text-gray-700")}>{t.count}</span>}
        </button>
      ))}
    </nav>
  );
}

export function Segmented<T extends string>({ options, value, onChange }: { options: { value: T; label: ReactNode }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-md border border-gray-300 bg-gray-100 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={cn("inline-flex h-7 items-center rounded px-3 text-sm leading-5 transition-colors", value === o.value ? "bg-white font-medium text-gray-800 shadow-sm" : "text-gray-600 hover:text-gray-800")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------- URL-synced selectors ----------

export function useParam(name: string, fallback: string): [string, (v: string) => void] {
  const search = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const value = search.get(name) ?? fallback;
  const set = (v: string) => {
    const p = new URLSearchParams(search.toString());
    if (v === fallback) p.delete(name);
    else p.set(name, v);
    const qs = p.toString();
    router.replace(`${pathname}${qs ? `?${qs}` : ""}`, { scroll: false });
  };
  return [value, set];
}

// ---------- Portal pickers (investors, opportunities) ----------

export interface InvestorLite {
  id: string;
  name: string;
  clientNumber: string;
  status: string;
}

export interface OpportunityLite {
  id: string;
  name: string;
  shortName: string;
  currency: string;
  status: string;
}

/** All investors the signed-in person can see (admins: everyone) via list_investors. */
export function useInvestors() {
  const { data } = useTool<{ investors: InvestorLite[] } | InvestorLite[]>("list_investors", { limit: 500 }, { interval: 0 });
  if (!data) return undefined;
  return Array.isArray(data) ? data : data.investors;
}

/** Published opportunities via list_opportunities. */
export function useOpportunities() {
  const { data } = useTool<{ opportunities: OpportunityLite[] } | OpportunityLite[]>("list_opportunities", {}, { interval: 0 });
  if (!data) return undefined;
  return Array.isArray(data) ? data : data.opportunities;
}

export function InvestorSelect({ value, onChange, allowAll }: { value: string; onChange: (v: string) => void; allowAll?: boolean }) {
  const investors = useInvestors();
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} className="w-auto min-w-[220px]">
      {allowAll && <option value="">All investors</option>}
      {(investors ?? []).map((i) => (
        <option key={i.id} value={i.id}>
          {i.name} ({i.clientNumber})
        </option>
      ))}
    </Select>
  );
}

export function OpportunitySelect({ value, onChange, allowAll }: { value: string; onChange: (v: string) => void; allowAll?: boolean }) {
  const opps = useOpportunities();
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} className="w-auto min-w-[220px]">
      {allowAll && <option value="">All opportunities</option>}
      {(opps ?? []).map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </Select>
  );
}

export function quarterList(from = "2022-Q1", to = "2026-Q4"): string[] {
  const out: string[] = [];
  let [y, q] = from.split("-Q").map(Number);
  const [ty, tq] = to.split("-Q").map(Number);
  while (y < ty || (y === ty && q <= tq)) {
    out.push(`${y}-Q${q}`);
    q++;
    if (q === 5) {
      q = 1;
      y++;
    }
  }
  return out.reverse();
}

export function quarterEnd(period: string) {
  const [y, q] = period.split("-Q").map(Number);
  const m = q * 3;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, "0")}-${last}`;
}

export function PeriodSelect({ value, onChange, from, to }: { value: string; onChange: (v: string) => void; from?: string; to?: string }) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} className="w-auto">
      {quarterList(from, to).map((q) => (
        <option key={q} value={q}>
          {q}
        </option>
      ))}
    </Select>
  );
}

// ---------- Forms ----------

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-1 block text-sm leading-5 font-medium text-gray-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs leading-4 tracking-[0.1px] text-gray-500">{hint}</span>}
    </label>
  );
}

// CDS text field: 40px, 4px radius, grey-300 border that darkens on hover and turns primary on focus.
const inputCls = "h-10 rounded border border-gray-300 bg-white px-3 text-sm text-gray-800 shadow-sm outline-none transition-colors placeholder:text-gray-500 hover:border-gray-400 focus:border-primary-600 disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-600";

/** Full width unless the caller sets its own width (w-auto, w-44, max-w-…). */
const width = (className?: string) => (/(^|\s)w-/.test(className ?? "") ? "" : "w-full");

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn(inputCls, width(props.className), props.className)} />;
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cn(inputCls, width(props.className), "fl-select", props.className)} />;
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cn(inputCls, width(props.className), "h-auto py-2 leading-relaxed", props.className)} />;
}

export function Modal({ open, onClose, title, children, footer, width = "max-w-xl" }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; width?: string }) {
  const titleId = useId();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-gray-900/30 px-4 py-[6vh]" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} className={cn("w-full rounded-lg bg-white shadow-panel", width)} onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-gray-300 px-6 py-4">
          <h3 id={titleId} className="text-lg leading-6 font-bold tracking-[-0.35px] text-gray-800">{title}</h3>
          <button onClick={onClose} className="inline-flex h-8 w-8 items-center justify-center rounded-md text-gray-600 hover:bg-gray-100 hover:text-gray-800" aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="max-h-[70vh] overflow-y-auto px-6 py-5">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 border-t border-gray-300 px-6 py-4">{footer}</div>}
      </div>
    </div>
  );
}

export function Alert({ tone = "red", children, className }: { tone?: "red" | "amber" | "green"; children: ReactNode; className?: string }) {
  // CDS callouts: red, orange (action required) and green, each on its 100 tint with a 300 border.
  const cls = tone === "red" ? "border-red-300 bg-red-100 text-red-700" : tone === "amber" ? "border-orange-300 bg-orange-100 text-gray-800" : "border-primary-300 bg-primary-100 text-primary-800";
  return <div className={cn("rounded-lg border px-4 py-3 text-sm leading-5", cls, className)}>{children}</div>;
}

/** Runs a tool from a button and reports the result inline. */
export function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const run = async <T,>(key: string, name: string, input: Record<string, unknown>, onOk?: (data: T) => void, okMessage?: string | ((d: T) => string)) => {
    setBusy(key);
    setError(null);
    setMessage(null);
    const r = await callTool<T>(name, input);
    setBusy(null);
    if (!r.ok) {
      setError(r.error);
      return null;
    }
    if (okMessage) setMessage(typeof okMessage === "function" ? okMessage(r.data) : okMessage);
    onOk?.(r.data);
    return r.data;
  };
  return { busy, error, message, run, setError, setMessage };
}

// ---------- Approvals ----------

/**
 * An approval (maker-checker) or, for investors, a confirmation card. `investorView` words it for the investor
 * ("Confirm" / "Decline"); investors only ever see confirmable requests about themselves.
 */
export function ApprovalCard({ approval, onDecided, compact, investorView }: { approval: Approval; onDecided?: (a: Approval) => void; compact?: boolean; investorView?: boolean }) {
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState(approval);
  const [showInput, setShowInput] = useState(false);
  useEffect(() => setCurrent(approval), [approval]);

  const decide = async (decision: "approve" | "reject") => {
    setBusy(decision);
    setError(null);
    const r = await callTool<Approval>("decide_approval", { approvalId: current.id, decision, comment: comment || undefined });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setCurrent(r.data);
    onDecided?.(r.data);
  };

  return (
    <div className={cn("rounded-lg border bg-white", current.status === "pending" ? "border-warn/30" : "border-line")}>
      <div className={cn("flex flex-wrap items-start gap-3", compact ? "px-4 py-3" : "px-5 py-4")}>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium text-ink">{current.title}</p>
            <StatusPill status={current.status} />
            <span className="font-mono text-[11px] text-faint">{current.toolName}</span>
          </div>
          <p className="mt-1 whitespace-pre-wrap text-[13px] leading-relaxed text-ink-soft">{current.summary}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
            <span className="inline-flex items-center gap-1">
              Requested by <ActorChip actor={current.requestedBy} />
            </span>
            <span>{relativeTime(current.requestedAt)}</span>
            {current.decidedBy && (
              <span>
                {current.status === "rejected" ? (investorView ? "Declined" : "Rejected") : investorView ? "Confirmed" : "Approved"} by {current.decidedBy.name} {current.decidedAt && relativeTime(current.decidedAt)}
                {current.comment && ` — “${current.comment}”`}
              </span>
            )}
          </div>
          {current.error && <Alert className="mt-2">Execution failed: {current.error}</Alert>}
          {error && <Alert className="mt-2">{error}</Alert>}
          {!compact && current.status === "pending" && (
            <details className="mt-2 text-[12px] text-muted">
              <summary className="cursor-pointer select-none hover:text-ink">Request details</summary>
              <pre className="mt-1.5 max-h-60 overflow-auto rounded-lg bg-subtle p-2.5 text-[11px] text-ink-soft">{JSON.stringify(current.input, null, 2)}</pre>
            </details>
          )}
        </div>
        {current.status === "pending" && (
          <div className="flex shrink-0 flex-col items-end gap-2">
            <div className="flex gap-2">
              <Button size="sm" variant="danger" onClick={() => (showInput ? decide("reject") : setShowInput(true))} busy={busy === "reject"}>
                <X size={13} /> {investorView ? "Decline" : "Reject"}
              </Button>
              <Button size="sm" variant="primary" onClick={() => decide("approve")} busy={busy === "approve"}>
                <Check size={13} /> {investorView ? "Confirm" : "Approve"}
              </Button>
            </div>
            {showInput && <Input placeholder="Reason / comment" value={comment} onChange={(e) => setComment(e.target.value)} className="h-8 w-60 text-[13px]" autoFocus />}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------- Small helpers ----------

export function KV({ items, className }: { items: [ReactNode, ReactNode][]; className?: string }) {
  return (
    <dl className={cn("grid grid-cols-[minmax(120px,auto)_1fr] gap-x-6 gap-y-1.5 text-[13px]", className)}>
      {items.map(([k, v], i) => (
        <div key={i} className="contents">
          <dt className="text-muted">{k}</dt>
          <dd className="min-w-0 text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function RowLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-0.5 text-accent hover:underline">
      {children}
      <ChevronRight size={12} />
    </Link>
  );
}

export function BusyInline({ label = "Working…" }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] text-muted">
      <Loader2 size={13} className="animate-spin" /> {label}
    </span>
  );
}

// ---------- Charts (minimal SVG) ----------

/** Horizontal bars for a small categorical breakdown. */
export function BarList({ items, currency, max: maxIn }: { items: { label: ReactNode; value: number; hint?: ReactNode; tone?: "accent" | "warn" | "danger" | "muted" }[]; currency?: string; max?: number }) {
  const max = maxIn ?? Math.max(1, ...items.map((i) => Math.abs(i.value)));
  const TONE = { accent: "bg-accent", warn: "bg-yellow-600", danger: "bg-danger", muted: "bg-line-strong" };
  return (
    <div className="space-y-2.5">
      {items.map((i, k) => (
        <div key={k}>
          <div className="mb-1 flex items-center justify-between gap-3 text-[12px]">
            <span className="min-w-0 truncate text-ink-soft">{i.label}</span>
            <span className="shrink-0 tabular-nums text-muted">{currency ? money(i.value, currency, { compact: true }) : i.value.toLocaleString("en-US")}{i.hint ? <> · {i.hint}</> : null}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-subtle">
            <div className={cn("h-full rounded-full", TONE[i.tone ?? "accent"])} style={{ width: `${Math.min(100, (Math.abs(i.value) / max) * 100)}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** A thin progress bar (e.g. % called, gate utilisation). */
export function Progress({ value, tone = "accent", className }: { value: number; tone?: "accent" | "warn" | "danger"; className?: string }) {
  const TONE = { accent: "bg-accent", warn: "bg-yellow-600", danger: "bg-danger" };
  return (
    <div className={cn("h-1.5 overflow-hidden rounded-full bg-subtle", className)}>
      <div className={cn("h-full rounded-full", TONE[tone])} style={{ width: `${Math.max(0, Math.min(100, value * 100))}%` }} />
    </div>
  );
}
