"use client";

import { Check, Plus, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { Input, Select, Textarea } from "@/components/ops";
import { cn } from "@/components/ui";
import { COUNTRIES, isEmpty, type FieldSpec } from "@/lib/portal/workflows/index";

/**
 * One field of a data-driven onboarding step (workflows/fields.ts FieldSpec), rendered by type. The generic wizard
 * renders every step of every workflow with this.
 */
export function FieldInput({ field, value, onChange, disabled, invalid }: { field: FieldSpec; value: unknown; onChange: (v: unknown) => void; disabled?: boolean; invalid?: boolean }) {
  const ring = invalid ? "border-red-400 hover:border-red-500" : "";
  const str = typeof value === "string" ? value : value === undefined || value === null ? "" : String(value);
  switch (field.type) {
    case "textarea":
      return <Textarea rows={4} value={str} disabled={disabled} placeholder={field.placeholder} className={ring} onChange={(e) => onChange(e.target.value)} />;
    case "date":
      return <Input type="date" value={str} disabled={disabled} className={ring} onChange={(e) => onChange(e.target.value || undefined)} />;
    case "email":
      return <Input type="email" value={str} disabled={disabled} placeholder={field.placeholder ?? "name@example.com"} className={ring} onChange={(e) => onChange(e.target.value)} />;
    case "phone":
      return <Input type="tel" value={str} disabled={disabled} placeholder={field.placeholder ?? "+46 70 123 45 67"} className={ring} onChange={(e) => onChange(e.target.value)} />;
    case "iban":
      return <Input value={str} disabled={disabled} placeholder={field.placeholder ?? "SE45 5000 0000 0583 9825 7466"} className={cn("font-mono tracking-wide", ring)} onChange={(e) => onChange(e.target.value.toUpperCase())} />;
    case "number":
    case "percent":
      return (
        <div className="relative">
          <Input type="number" inputMode="decimal" step="any" min={field.min} max={field.max} value={typeof value === "number" ? value : str} disabled={disabled} className={cn(field.type === "percent" && "pr-8", ring)} onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))} />
          {field.type === "percent" && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-gray-500">%</span>}
        </div>
      );
    case "country":
      return (
        <Select value={str} disabled={disabled} className={ring} onChange={(e) => onChange(e.target.value || undefined)}>
          <option value="">Choose a country…</option>
          {COUNTRIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </Select>
      );
    case "select":
      return (
        <Select value={str} disabled={disabled} className={ring} onChange={(e) => onChange(e.target.value || undefined)}>
          <option value="">Choose…</option>
          {(field.options ?? []).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      );
    case "radio":
      return (
        <div className="grid gap-2">
          {(field.options ?? []).map((o) => {
            const on = value === o.value;
            return (
              <button
                key={o.value}
                type="button"
                disabled={disabled}
                onClick={() => onChange(o.value)}
                className={cn("flex items-start gap-3 rounded-md border px-3.5 py-2.5 text-left transition-colors disabled:cursor-not-allowed", on ? "border-primary-600 bg-primary-100/60" : "border-gray-300 bg-white hover:border-gray-400", invalid && !on && "border-red-300")}
              >
                <span className={cn("mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border", on ? "border-primary-600" : "border-gray-400")}>{on && <span className="h-2 w-2 rounded-full bg-primary-600" />}</span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-gray-800">{o.label}</span>
                  {o.hint && <span className="mt-0.5 block text-xs leading-4 text-gray-500">{o.hint}</span>}
                </span>
              </button>
            );
          })}
        </div>
      );
    case "yesno":
      return (
        <div className="inline-flex overflow-hidden rounded-md border border-gray-300 bg-white">
          {[
            { v: true, l: "Yes" },
            { v: false, l: "No" },
          ].map((o, i) => (
            <button key={o.l} type="button" disabled={disabled} onClick={() => onChange(o.v)} className={cn("h-10 min-w-20 px-5 text-sm font-medium transition-colors disabled:cursor-not-allowed", i > 0 && "border-l border-gray-300", value === o.v ? "bg-primary-600 text-white" : "text-gray-700 hover:bg-gray-50", invalid && value === undefined && "text-red-700")}>
              {o.l}
            </button>
          ))}
        </div>
      );
    case "checkboxes": {
      const list = Array.isArray(value) ? (value as string[]) : [];
      return (
        <div className="grid gap-1.5 sm:grid-cols-2">
          {(field.options ?? []).map((o) => {
            const on = list.includes(o.value);
            return (
              <button key={o.value} type="button" disabled={disabled} onClick={() => onChange(on ? list.filter((x) => x !== o.value) : [...list, o.value])} className={cn("flex items-start gap-2.5 rounded-md border px-3 py-2 text-left text-sm transition-colors disabled:cursor-not-allowed", on ? "border-primary-600 bg-primary-100/60" : "border-gray-300 bg-white hover:border-gray-400")}>
                <Box on={on} />
                <span className="min-w-0">
                  <span className="block text-gray-800">{o.label}</span>
                  {o.hint && <span className="mt-0.5 block text-xs leading-4 text-gray-500">{o.hint}</span>}
                </span>
              </button>
            );
          })}
        </div>
      );
    }
    case "confirm":
      return (
        <button type="button" disabled={disabled} onClick={() => onChange(value === true ? undefined : true)} className={cn("flex w-full items-start gap-3 rounded-md border px-3.5 py-3 text-left text-sm transition-colors disabled:cursor-not-allowed", value === true ? "border-primary-600 bg-primary-100/60" : invalid ? "border-red-300 bg-white" : "border-gray-300 bg-white hover:border-gray-400")}>
          <Box on={value === true} />
          <span className="text-gray-800">{field.label}</span>
        </button>
      );
    case "list":
      return <ListInput field={field} value={value} onChange={onChange} disabled={disabled} />;
    default:
      return <Input value={str} disabled={disabled} placeholder={field.placeholder} className={ring} onChange={(e) => onChange(e.target.value)} />;
  }
}

function Box({ on }: { on: boolean }) {
  return <span className={cn("mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border", on ? "border-primary-600 bg-primary-600 text-white" : "border-gray-400 bg-white")}>{on && <Check size={12} strokeWidth={3} />}</span>;
}

function ListInput({ field, value, onChange, disabled }: { field: FieldSpec; value: unknown; onChange: (v: unknown) => void; disabled?: boolean }) {
  const rows = Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
  const items = field.item ?? [];
  const set = (i: number, k: string, v: unknown) => onChange(rows.map((r, n) => (n === i ? { ...r, [k]: v } : r)));
  const noun = field.itemLabel ?? "entry";
  return (
    <div className="space-y-2.5">
      {rows.map((r, i) => (
        <div key={i} className="rounded-md border border-gray-300 bg-gray-50/60 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">
              {noun} {i + 1}
            </span>
            {!disabled && (
              <button type="button" onClick={() => onChange(rows.filter((_, n) => n !== i))} className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-red-700">
                <Trash2 size={12} /> Remove
              </button>
            )}
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {items.map((it) => (
              <label key={it.key} className={cn("block", (it.type === "textarea" || it.type === "radio" || it.type === "checkboxes") && "sm:col-span-2")}>
                <span className="mb-1 block text-xs font-medium text-gray-700">
                  {it.label}
                  {it.required && <span className="text-red-600"> *</span>}
                </span>
                <FieldInput field={it} value={r[it.key]} onChange={(v) => set(i, it.key, v)} disabled={disabled} invalid={it.required && isEmpty(r[it.key])} />
              </label>
            ))}
          </div>
        </div>
      ))}
      {!disabled && (
        <button type="button" onClick={() => onChange([...rows, {}])} className="inline-flex items-center gap-1.5 rounded-md border border-dashed border-gray-400 px-3 py-2 text-sm text-gray-700 hover:border-primary-600 hover:text-primary-700">
          <Plus size={14} /> Add {rows.length ? "another " : ""}
          {noun}
        </button>
      )}
      {!rows.length && disabled && <p className="text-sm text-gray-500">None</p>}
    </div>
  );
}

export function FieldLabel({ field, children }: { field: FieldSpec; children?: ReactNode }) {
  return (
    <span className="mb-1.5 flex flex-wrap items-center gap-2 text-sm leading-5 font-medium text-gray-700">
      <span>
        {field.label}
        {field.required && <span className="text-red-600"> *</span>}
      </span>
      {children}
    </span>
  );
}
