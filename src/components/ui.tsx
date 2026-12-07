"use client";

import {
  Banknote,
  Bot,
  Calculator,
  CalendarCheck,
  CheckCircle2,
  CircleSlash,
  FileSearch,
  HandCoins,
  Inbox,
  Landmark,
  Loader2,
  Mail,
  PauseCircle,
  PieChart,
  Receipt,
  Scale,
  Send,
  ShieldCheck,
  Sparkles,
  FileText,
  Users,
  TrendingUp,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { remarkAppLinks } from "./remark-app-links";
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { AgentIcon as AgentIconName, RunStatus } from "@/lib/types";
import { BASE } from "@/lib/base";

export function cn(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

const ICONS: Record<AgentIconName, LucideIcon> = {
  bot: Bot,
  receipt: Receipt,
  landmark: Landmark,
  scale: Scale,
  "file-search": FileSearch,
  banknote: Banknote,
  calculator: Calculator,
  "pie-chart": PieChart,
  "shield-check": ShieldCheck,
  mail: Mail,
  inbox: Inbox,
  "calendar-check": CalendarCheck,
  "trending-up": TrendingUp,
  sparkles: Sparkles,
  "hand-coins": HandCoins,
  users: Users,
  "file-text": FileText,
  send: Send,
};

export function AgentAvatar({ icon, size = "md", className }: { icon?: string; size?: "sm" | "md" | "lg"; className?: string }) {
  const Icon = ICONS[icon as AgentIconName] ?? Bot;
  const dims = { sm: "h-6 w-6 rounded-md", md: "h-9 w-9 rounded-lg", lg: "h-12 w-12 rounded-lg" }[size];
  const iconSize = { sm: 14, md: 18, lg: 24 }[size];
  return (
    <span className={cn("inline-flex shrink-0 items-center justify-center bg-accent-soft text-accent", dims, className)}>
      <Icon size={iconSize} strokeWidth={1.8} />
    </span>
  );
}

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
type ButtonSize = "xs" | "sm" | "md";
// ROYC CDS button tokens (vault-repo packages/ui button.tsx): primary, secondary, tertiary (ghost) and danger-secondary.
const BTN_VARIANTS: Record<ButtonVariant, string> = {
  primary: "border border-primary-600 bg-primary-600 text-white hover:border-primary-700 hover:bg-primary-700 active:bg-primary-800",
  secondary: "border border-gray-300 bg-white text-primary-600 hover:border-primary-300 hover:bg-primary-100 hover:text-primary-700 active:bg-primary-200",
  ghost: "text-gray-600 hover:bg-gray-100 hover:text-gray-800 active:bg-gray-200",
  danger: "border border-red-200 bg-white text-red-600 hover:border-red-600 hover:bg-red-100 active:bg-red-200",
};
// CDS disabled states collapse to grey instead of fading the live colours.
const BTN_DISABLED: Record<ButtonVariant, string> = {
  primary: "border border-gray-400 bg-gray-400 text-white",
  secondary: "border border-gray-300 bg-white text-gray-400",
  ghost: "text-gray-400",
  danger: "border border-gray-300 bg-white text-gray-400",
};
// sm and md are the CDS -sm (32px) and -md (40px) shapes; xs is the operations table row shape (24px).
const BTN_SIZES: Record<ButtonSize, string> = {
  xs: "h-6 px-2 text-xs leading-4 gap-1",
  sm: "h-8 px-3 text-sm leading-5 gap-1.5",
  md: "h-10 px-3.5 text-base leading-6 gap-2",
};
const BTN_BASE = "inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-md font-medium transition-colors";

export function buttonClass(variant: ButtonVariant = "secondary", size: ButtonSize = "md", disabled = false) {
  return cn(BTN_BASE, disabled ? cn(BTN_DISABLED[variant], "cursor-not-allowed") : BTN_VARIANTS[variant], BTN_SIZES[size]);
}

export function Button({
  variant = "secondary",
  size = "md",
  className,
  children,
  busy,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize; busy?: boolean }) {
  const disabled = Boolean(busy || props.disabled);
  return (
    <button {...props} className={cn(buttonClass(variant, size, disabled && !busy), busy && "cursor-wait", className)} disabled={disabled}>
      {busy && <Loader2 size={size === "md" ? 16 : 13} className="animate-spin" />}
      {children}
    </button>
  );
}

export function LinkButton({ href, variant = "secondary", size = "md", className, children }: { href: string; variant?: ButtonVariant; size?: ButtonSize; className?: string; children: ReactNode }) {
  return (
    <Link href={href} className={cn(buttonClass(variant, size), className)}>
      {children}
    </Link>
  );
}

const STATUS: Record<RunStatus, { label: string; icon: LucideIcon; cls: string }> = {
  running: { label: "Running", icon: Loader2, cls: "bg-green-100 outline-green-300 [&>svg]:text-green-600" },
  completed: { label: "Completed", icon: CheckCircle2, cls: "bg-gray-100 outline-gray-300 [&>svg]:text-gray-600" },
  failed: { label: "Failed", icon: XCircle, cls: "bg-red-100 outline-red-300 [&>svg]:text-red-600" },
  cancelled: { label: "Cancelled", icon: CircleSlash, cls: "bg-gray-100 outline-gray-300 [&>svg]:text-gray-500" },
  interrupted: { label: "Interrupted", icon: PauseCircle, cls: "bg-orange-100 outline-orange-300 [&>svg]:text-orange-600" },
};

export function StatusBadge({ status, className }: { status: RunStatus; className?: string }) {
  const s = STATUS[status];
  const Icon = s.icon;
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded px-2 py-0.5 text-xs leading-4 tracking-[0.1px] text-gray-700 outline -outline-offset-1", s.cls, className)}>
      <Icon size={12} className={status === "running" ? "animate-spin" : undefined} />
      {s.label}
    </span>
  );
}

export function LiveDot({ className }: { className?: string }) {
  return <span className={cn("live-dot inline-block h-2 w-2 rounded-full bg-accent", className)} />;
}

/** URL of a file an agent produced in its Python sandbox. */
export const runFileUrl = (runId: string, rel: string) => `${BASE}/api/runs/${runId}/files/${rel.split("/").map(encodeURIComponent).join("/")}`;

/**
 * Renders Markdown. With `runId`, `sandbox:` links (charts/files the agent produced in its Python sandbox) resolve,
 * e.g. ![NAV](sandbox:output/nav.png) -> /api/runs/<runId>/files/output/nav.png
 */
export function Markdown({ children, className, runId }: { children: string; className?: string; runId?: string }) {
  const urlTransform = (url: string) => {
    if (runId && url.startsWith("sandbox:")) return runFileUrl(runId, url.slice("sandbox:".length).replace(/^\/?(work\/)?/, ""));
    return defaultUrlTransform(url);
  };
  return (
    <div
      className={cn(
        "prose prose-neutral max-w-none text-[15px] leading-relaxed prose-headings:font-semibold prose-headings:text-ink prose-p:text-ink prose-li:text-ink prose-pre:my-3 prose-table:my-3",
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkAppLinks]}
        urlTransform={urlTransform}
        components={{
          img: ({ src, alt }) =>
            typeof src === "string" && src ? (
              <a href={src} target="_blank" rel="noreferrer" className="not-prose my-4 block">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={src} alt={alt ?? ""} className="w-full rounded-lg border border-line bg-white" />
                {alt && <span className="mt-1.5 block text-center text-[12px] text-muted">{alt}</span>}
              </a>
            ) : null,
          a: ({ href, children }) =>
            href?.startsWith("/") ? (
              <Link href={href}>{children}</Link>
            ) : (
              <a href={href} target="_blank" rel="noreferrer">
                {children}
              </a>
            ),
          table: ({ children }) => (
            <div className="not-prose my-3 overflow-x-auto rounded-lg border border-line">
              <table className="w-full text-[13px] [&_td]:border-t [&_td]:border-line [&_td]:px-3 [&_td]:py-1.5 [&_th]:bg-subtle [&_th]:px-3 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-medium [&_th]:text-ink-soft">{children}</table>
            </div>
          ),
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, leading }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; leading?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 items-start gap-3.5">
        {leading}
        <div className="min-w-0">
          <h1 className="text-gray-800">{title}</h1>
          {subtitle && <div className="mt-1 text-sm leading-5 text-gray-600">{subtitle}</div>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Page({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return <div className={cn("mx-auto w-full px-8 pb-16 pt-8", wide ? "max-w-[1400px]" : "max-w-6xl")}>{children}</div>;
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("rounded-lg border border-gray-300 bg-white", className)}>{children}</div>;
}

export function SectionTitle({ children, actions, className }: { children: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={cn("mb-3 flex items-center justify-between gap-3", className)}>
      <h2 className="flex items-center gap-2 text-base leading-6 font-bold text-gray-800">{children}</h2>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-line-strong px-6 py-12 text-center">
      <span className="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-full bg-subtle text-muted">
        <Icon size={20} />
      </span>
      <p className="font-medium text-ink">{title}</p>
      {children && <div className="mt-1 max-w-sm text-sm text-muted">{children}</div>}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center justify-center py-16 text-muted", className)}>
      <Loader2 className="animate-spin" size={20} />
    </div>
  );
}

/** Poll a JSON endpoint. */
export function usePolling<T>(url: string | null, { interval = 4000 } = {}) {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [tick, setTick] = useState(0);
  const urlRef = useRef(url);
  useEffect(() => {
    if (urlRef.current !== url) {
      urlRef.current = url;
      setData(undefined);
    }
    if (!url) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const res = await fetch(url, { cache: "no-store" });
        const json = await res.json();
        if (!cancelled) {
          if (!res.ok) setError(json.error ?? res.statusText);
          else {
            setData(json);
            setError(undefined);
          }
        }
      } catch (e) {
        if (!cancelled) setError(String(e));
      }
      if (!cancelled && interval > 0) timer = setTimeout(load, document.hidden ? interval * 4 : interval);
    };
    load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [url, interval, tick]);
  return { data, error, refresh: () => setTick((t) => t + 1), setData };
}

/** Read a tool from the fund registry (same tools the agents use over MCP). */
export function useTool<T>(name: string | null, input: Record<string, unknown> = {}, opts: { interval?: number } = {}) {
  const clean = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined && v !== ""));
  const url = name ? `${BASE}/api/tools/${name}?input=${encodeURIComponent(JSON.stringify(clean))}` : null;
  return usePolling<T>(url, { interval: opts.interval ?? 6000 });
}

export type ToolCallResult<T = unknown> = { ok: true; data: T; pendingApproval?: boolean } | { ok: false; error: string };

/** Run any tool as the signed-in user. */
export async function callTool<T = unknown>(name: string, input: Record<string, unknown>): Promise<ToolCallResult<T>> {
  try {
    const res = await fetch(`${BASE}/api/tools/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
    const json = await res.json();
    if (!res.ok) return { ok: false, error: json.error ?? res.statusText };
    // A commit queued for approval (four-eyes) or investor confirmation: { pendingApproval, approvalId, message }.
    if (json && typeof json === "object" && (json as { pendingApproval?: unknown }).pendingApproval === true) return { ok: true, data: json as T, pendingApproval: true };
    return { ok: true, data: json as T };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

export async function startAgent(agentId: string, task: string): Promise<{ runId?: string; error?: string }> {
  const res = await fetch(`${BASE}/api/agents/${agentId}/runs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ task }) });
  return res.json();
}

export function relativeTime(iso: string): string {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 45) return "just now";
  if (diff < 3600) return `${Math.round(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)}h ago`;
  if (diff < 86400 * 7) return `${Math.round(diff / 86400)}d ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function duration(startIso: string, endIso?: string): string {
  const s = Math.max(0, Math.round(((endIso ? new Date(endIso).getTime() : Date.now()) - new Date(startIso).getTime()) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${s % 60}s`;
}

export function useTicker(active: boolean) {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setN((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [active]);
}

let mePromise: Promise<string | null> | null = null;
export function useMe(): string | null | undefined {
  const [me, setMe] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    mePromise ??= fetch(`${BASE}/api/me`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { user: null }))
      .then((j: { user?: string }) => j.user ?? null)
      .catch(() => {
        mePromise = null;
        return null;
      });
    let cancelled = false;
    mePromise.then((u) => !cancelled && setMe(u));
    return () => {
      cancelled = true;
    };
  }, []);
  return me;
}
