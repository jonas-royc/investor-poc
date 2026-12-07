// Value normalisers for document reads (ROYC operations-document-uploads/extracted-field.ts). Client-safe.
import { z } from "zod";
import type { Currency } from "../types";

export const ACCOUNTING_CURRENCIES: Currency[] = ["EUR", "USD", "GBP", "CHF"];

/** Cut to a maximum length, so a value the model over-reads still saves. */
export const text =
  (max: number) =>
  (value: string): string | null => {
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed.slice(0, max);
  };

/** A plain decimal rounded half-up to cents, as a string ("1250.00"); null when it is no number. */
export const amount = (value: string): string | null => {
  const v = value.trim().replace(/\s/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(v)) return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const cents = Math.sign(n) * Math.round(Math.abs(n) * 100 + 1e-9);
  return (cents / 100).toFixed(2);
};

export const isoDate = (value: string): string | null => {
  const trimmed = value.trim();
  return z.iso.date().safeParse(trimmed).success ? trimmed : null;
};

export const currency = (value: string): Currency | null => {
  const c = value.trim().toUpperCase();
  return (ACCOUNTING_CURRENCIES as string[]).includes(c) ? (c as Currency) : null;
};

export const orNull = <T>(value: string | null | undefined, normalise: (value: string) => T | null): T | null => (value === null || value === undefined ? null : normalise(value));

/** A cited/read amount as a number (undefined when absent). */
export const num = (v: string | null | undefined): number | undefined => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? undefined : Number(v));

/** gross = net + vat, in cents. */
export const grossOf = (net: string, vat: string | null): string => ((Math.round(Number(net) * 100) + Math.round(Number(vat ?? "0") * 100)) / 100).toFixed(2);
export const netOf = (gross: string, vat: string | null): string => ((Math.round(Number(gross) * 100) - Math.round(Number(vat ?? "0") * 100)) / 100).toFixed(2);
