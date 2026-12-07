"use client";

// Area C — shared pieces of the admin (advisor) portal pages.

import { ArrowRight, Search, Sparkles, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Input, Pill, money } from "@/components/ops";
import { Button, callTool, cn } from "@/components/ui";

export const RISK_LABEL: Record<string, string> = { conservative: "Conservative", balanced: "Balanced", growth: "Growth", aggressive: "Aggressive" };
export const COUNTRY_NAME: Record<string, string> = { DK: "Denmark", SE: "Sweden", NO: "Norway", DE: "Germany", CH: "Switzerland", GB: "United Kingdom", FI: "Finland", NL: "Netherlands", AT: "Austria", LU: "Luxembourg", FR: "France" };
export const SEGMENTS = ["Private Banking", "Wealth Management", "Family Office", "Institutional"] as const;
export const RISKS = ["conservative", "balanced", "growth", "aggressive"] as const;
export const COUNTRIES = ["DK", "SE", "NO", "DE", "CH", "GB"] as const;
export const ADVISORS = [
  { username: "advisor", name: "Mette Kjær" },
  { username: "advisor2", name: "Jonas Berg" },
];

export const flag = (cc?: string) => (cc && /^[A-Z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : "");

/** Amounts in several currencies: "€1.2m · $340k". */
export function MultiMoney({ items, compact = true, className }: { items: { currency: string; amount: number }[] | undefined; compact?: boolean; className?: string }) {
  const xs = (items ?? []).filter((x) => Math.abs(x.amount) > 0.005);
  if (!xs.length) return <span className={cn("text-faint", className)}>—</span>;
  return (
    <span className={cn("tabular-nums", className)}>
      {xs.map((x, k) => (
        <span key={x.currency}>
          {k > 0 && <span className="text-faint"> · </span>}
          {money(x.amount, x.currency, { compact })}
        </span>
      ))}
    </span>
  );
}

/** Sum rows per currency. */
export function byCurrency<T>(rows: T[], ccy: (r: T) => string, amount: (r: T) => number) {
  const m = new Map<string, number>();
  for (const r of rows) m.set(ccy(r), (m.get(ccy(r)) ?? 0) + amount(r));
  return [...m.entries()].map(([currency, amount]) => ({ currency, amount })).sort((a, b) => (a.currency === "EUR" ? -1 : b.currency === "EUR" ? 1 : a.currency.localeCompare(b.currency)));
}

export function SearchBox({ value, onChange, placeholder = "Search", className }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
  return (
    <div className={cn("relative", className)}>
      <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={cn("pl-8", className?.match(/w-\S+/)?.[0] ?? "w-64")} />
    </div>
  );
}

export function FilterBar({ children, onClear, active }: { children: ReactNode; onClear?: () => void; active?: boolean }) {
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2">
      {children}
      {active && onClear && (
        <button className="text-[13px] text-accent hover:underline" onClick={onClear}>
          Clear filters
        </button>
      )}
    </div>
  );
}

export function InvestorLink({ id, name, sub }: { id: string; name?: string; sub?: ReactNode }) {
  return (
    <span className="min-w-0">
      <Link href={`/admin/investors/${id}`} onClick={(e) => e.stopPropagation()} className="font-medium text-ink hover:text-accent hover:underline">
        {name ?? id}
      </Link>
      {sub && <span className="block text-[12px] text-muted">{sub}</span>}
    </span>
  );
}

export function AttentionCard({ href, icon: Icon, value, label, hint, tone, action }: { href: string; icon: LucideIcon; value?: ReactNode; label: string; hint: ReactNode; tone?: "warn" | "danger"; action?: ReactNode }) {
  return (
    <div className={cn("flex flex-col rounded-lg border bg-white p-4", tone === "danger" ? "border-danger/30" : tone === "warn" ? "border-warn/30" : "border-line")}>
      <Link href={href} className="group flex-1">
        <div className="flex items-center justify-between">
          <span className={cn("inline-flex h-8 w-8 items-center justify-center rounded-lg", tone === "danger" ? "bg-danger-soft text-danger" : tone === "warn" ? "bg-warn-soft text-warn" : "bg-subtle text-ink-soft")}>
            <Icon size={16} />
          </span>
          <span className="text-[24px] font-semibold tabular-nums tracking-tight text-ink">{value ?? "—"}</span>
        </div>
        <p className="mt-3 font-medium text-ink group-hover:underline">{label}</p>
        <div className="mt-0.5 text-[12px] leading-snug text-muted">{hint}</div>
      </Link>
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function SeeAll({ href, children = "View all" }: { href: string; children?: ReactNode }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-ink">
      {children} <ArrowRight size={13} />
    </Link>
  );
}

/** A primary "with AI" button that starts an agent run and opens it. */
export function AgentButton({ agentId, task, investorId, label, size = "sm", variant = "secondary", onStarted }: { agentId: string; task: string; investorId?: string; label: ReactNode; size?: "xs" | "sm" | "md"; variant?: "primary" | "secondary"; onStarted?: (runId: string) => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Button
        size={size}
        variant={variant}
        busy={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          const r = await callTool<{ runId: string }>("start_agent_run", { agentId, task, investorId });
          setBusy(false);
          if (!r.ok) return setError(r.error);
          if (onStarted) onStarted(r.data.runId);
          else router.push(`/admin/runs/${r.data.runId}`);
        }}
      >
        <Sparkles size={size === "md" ? 15 : 13} /> {label}
      </Button>
      {error && <span className="text-[12px] text-danger">{error}</span>}
    </span>
  );
}

/** Open the Advisor Copilot with a prompt. */
export function AskCopilotLink({ prompt, children, className }: { prompt: string; children: ReactNode; className?: string }) {
  return (
    <Link href={`/admin/copilot?q=${encodeURIComponent(prompt)}`} className={cn("inline-flex items-center gap-1.5 text-[13px] font-medium text-accent hover:underline", className)}>
      <Sparkles size={13} /> {children}
    </Link>
  );
}

export function AiBadge({ title = "Prepared by AI" }: { title?: string }) {
  return (
    <Pill tone="blue" title={title}>
      <Sparkles size={10} /> AI
    </Pill>
  );
}

const ASSET_LABEL: Record<string, string> = { private_equity: "Private equity", private_credit: "Private credit", infrastructure: "Infrastructure", real_estate: "Real estate", venture: "Venture", secondaries: "Secondaries", multi_asset: "Multi-asset" };
export const assetLabel = (a: string) => ASSET_LABEL[a] ?? a.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
}

export function Avatar({ name, org, size = "md" }: { name: string; org?: boolean; size?: "sm" | "md" | "lg" }) {
  const dims = { sm: "h-7 w-7 text-[11px]", md: "h-9 w-9 text-[13px]", lg: "h-12 w-12 text-base" }[size];
  return <span className={cn("inline-flex shrink-0 items-center justify-center font-semibold", org ? "rounded-lg bg-blue-100 text-blue-800" : "rounded-full bg-primary-100 text-primary-700", dims)}>{initials(name)}</span>;
}

/** Simple horizontal stacked funnel bar. */
export function FunnelBar({ steps }: { steps: { label: string; value: number; tone: string }[] }) {
  const total = Math.max(1, steps.reduce((a, s) => a + s.value, 0));
  return (
    <div>
      <div className="flex h-3 overflow-hidden rounded-full bg-subtle">
        {steps.map((s) => (s.value ? <div key={s.label} className={s.tone} style={{ width: `${(s.value / total) * 100}%` }} title={`${s.label}: ${s.value}`} /> : null))}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[12px] sm:grid-cols-3">
        {steps.map((s) => (
          <span key={s.label} className="inline-flex items-center gap-1.5 text-ink-soft">
            <span className={cn("h-2 w-2 rounded-full", s.tone)} /> {s.label} <span className="ml-auto tabular-nums text-muted">{s.value}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
