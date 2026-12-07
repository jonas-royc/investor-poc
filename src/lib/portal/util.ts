import "server-only";
import type { Actor, Currency, ISODate } from "./types";

/** A readable domain error: tool handlers throw it, executeTool returns its message to the caller (UI, agent, MCP). */
export class PortalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PortalError";
  }
}

/** Access scope of an actor (SPEC §5): admins see every investor; investors only their own. Resolved in access.ts. */
export type Scope = { kind: "admin" } | { kind: "investor"; investorId: string | null };

export interface Ctx {
  actor: Actor;
  /** Set when a human approved / confirmed an action an agent requested. */
  approvedBy?: Actor;
  /** Resolved once per call by executeTool (scopeFor(actor)). Use the helpers in access.ts rather than reading it directly. */
  scope: Scope;
}

export const SYSTEM: Actor = { type: "system", id: "system", name: "System" };
/** The simulated GP (fund operations at ROYC) — actor for GP responses, capital calls, distributions, reports. */
export const GP_ACTOR: Actor = { type: "system", id: "gp", name: "ROYC Fund Operations (GP)" };


export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export function today(): ISODate {
  return new Date().toISOString().slice(0, 10);
}

export function addDays(date: ISODate, days: number): ISODate {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(a: ISODate, b: ISODate): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

export function assertDate(d: string, label = "date"): ISODate {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))) throw new PortalError(`${label} must be YYYY-MM-DD, got "${d}"`);
  return d;
}

/**
 * Split `total` across weights so the parts sum exactly to `total` (to the cent), using the largest-remainder method.
 */
export function allocate(total: number, weights: number[]): number[] {
  const w = sum(weights);
  if (w <= 0 || total === 0) return weights.map(() => 0);
  const cents = Math.round(total * 100);
  const raw = weights.map((x) => (x / w) * cents);
  const floored = raw.map((x) => Math.floor(x));
  let remainder = cents - sum(floored);
  const order = raw.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0; remainder > 0 && k < order.length; k++, remainder--) floored[order[k][1]] += 1;
  return floored.map((c) => c / 100);
}

/** XIRR via Newton's method with a bisection fallback. Cash flows: negative = paid in, positive = received. */
export function xirr(flows: { date: ISODate; amount: number }[]): number | null {
  const cf = flows.filter((f) => Math.abs(f.amount) > 0.005).sort((a, b) => a.date.localeCompare(b.date));
  if (cf.length < 2 || !cf.some((f) => f.amount < 0) || !cf.some((f) => f.amount > 0)) return null;
  const t0 = Date.parse(cf[0].date);
  const years = cf.map((f) => (Date.parse(f.date) - t0) / (365 * 86_400_000));
  const npv = (r: number) => cf.reduce((acc, f, i) => acc + f.amount / Math.pow(1 + r, years[i]), 0);
  const dnpv = (r: number) => cf.reduce((acc, f, i) => acc - (years[i] * f.amount) / Math.pow(1 + r, years[i] + 1), 0);
  let r = 0.1;
  for (let i = 0; i < 100; i++) {
    const v = npv(r);
    const d = dnpv(r);
    if (!Number.isFinite(v) || !Number.isFinite(d) || d === 0) break;
    const next = r - v / d;
    if (next <= -0.9999) break;
    if (Math.abs(next - r) < 1e-9) return next;
    r = next;
  }
  // Bisection fallback
  let lo = -0.99;
  let hi = 10;
  let flo = npv(lo);
  if (flo * npv(hi) > 0) return null;
  for (let i = 0; i < 300; i++) {
    const mid = (lo + hi) / 2;
    const fm = npv(mid);
    if (Math.abs(fm) < 1e-7) return mid;
    if (flo * fm < 0) hi = mid;
    else {
      lo = mid;
      flo = fm;
    }
  }
  return (lo + hi) / 2;
}

export function fmtMoney(n: number, currency: Currency | string = "EUR", digits = 0): string {
  return `${currency} ${n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/** "EUR 25,000" — the format agents and notifications use. */
export const money = (n: number, currency: Currency | string = "EUR", digits = 0) => fmtMoney(n, currency, digits);

export function addMonths(date: ISODate, months: number): ISODate {
  const d = new Date(`${date}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}

export const monthEnd = (date: ISODate): ISODate => {
  const d = new Date(`${date}T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
};

export const quarterEnd = (date: ISODate): ISODate => {
  const [y, m] = date.split("-").map(Number);
  const qm = Math.ceil(m / 3) * 3;
  return new Date(Date.UTC(y, qm, 0)).toISOString().slice(0, 10);
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "6 December 2026" */
export const longDate = (d: ISODate) => {
  const [y, m, dd] = d.split("-").map(Number);
  return `${dd} ${MONTHS[m - 1]} ${y}`;
};

export function pick<T extends object, K extends keyof T>(obj: T, keys: K[]): Pick<T, K> {
  const out = {} as Pick<T, K>;
  for (const k of keys) out[k] = obj[k];
  return out;
}

/** Days in a period expressed as a year fraction (ACT/365 by default). */
export function yearFraction(from: ISODate, to: ISODate, basis: 365 | 360 = 365): number {
  return Math.max(0, daysBetween(from, to)) / basis;
}

export const ceilCents = (n: number) => Math.ceil(Math.round(n * 1e6) / 1e4) / 100;

/** Simple CSV parser (quotes, commas, newlines) -> array of objects keyed by header. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  if (!rows.length) return [];
  const header = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? "").trim()])));
}

export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
}
