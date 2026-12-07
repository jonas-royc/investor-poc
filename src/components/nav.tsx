"use client";

// Building blocks shared by the two side menus — the admin `Sidebar` and the investor `InvestorShell` — modelled on
// vault-repo packages/ui `OperationsPortalNavigationBar` / `InvestorAdminPortalNavigationBar`: 248px expanded, a 64px
// rail collapsed, rows on the CDS navigation tokens, count badges, "Search or jump to" (⌘K) and the `[` hotkey.

import { Search, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "./ui";

export const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export const SEARCH_HOTKEY = IS_MAC ? "⌘K" : "Ctrl K";

/** `attention` (red) waits on the user; `positive` (green) is something new; `neutral` (grey) is a plain count. */
export type Tone = "attention" | "positive" | "neutral";

// ---------- Rows (CDS navigation tokens) ----------

export const MOTION = "transition-[width,background-color,color] duration-200 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none";
export const navRow = (expanded: boolean) => cn("relative flex h-9 shrink-0 items-center justify-start gap-2.5 overflow-hidden rounded-6 py-2 pr-2 pl-3.25", MOTION, expanded ? "w-full" : "w-11");
export const ROW_REST = "text-gray-700 hover:bg-gray-200 hover:text-gray-800";
export const ROW_CURRENT = "bg-primary-100 text-primary-600";

export function CountBadge({ value, tone = "neutral", live }: { value: number; tone?: Tone; live?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center gap-1 rounded-full px-1.5 text-xs leading-4 font-medium",
        tone === "attention" ? "bg-red-100 text-red-600" : tone === "positive" ? "bg-primary-100 text-primary-700" : "bg-gray-200 text-gray-700",
      )}
    >
      {live && <span className="live-dot inline-block h-1.5 w-1.5 rounded-full bg-accent" />}
      {value > 99 ? "99+" : value}
    </span>
  );
}

/** The rail's sign that something waits; the expanded row shows the count instead. */
export function WaitingDot({ show, expanded, tone = "attention" }: { show: boolean; expanded: boolean; tone?: Tone }) {
  if (!show || expanded) return null;
  return <span className={cn("absolute left-7.5 top-1.25 size-3 rounded-full border-2 border-white", tone === "attention" ? "bg-red-600" : "bg-primary-600")} />;
}

/** A dot on a header action's icon (Notifications, Tasks) while something is unread or waiting. */
export function ActionDot({ show }: { show: boolean }) {
  if (!show) return null;
  return <span className="absolute left-4.5 top-0.75 size-3 rounded-full border-2 border-white bg-primary-600" aria-hidden />;
}

export function GroupLabel({ label, expanded }: { label: string; expanded: boolean }) {
  return (
    <div className="relative h-8.5 w-full shrink-0">
      {expanded ? (
        <span className="absolute bottom-1 left-3.25 whitespace-nowrap text-[10px] leading-4 font-medium tracking-[0.4px] text-gray-500 uppercase">{label}</span>
      ) : (
        <span className="absolute left-2.5 top-1/2 h-px w-6 bg-gray-300" />
      )}
    </div>
  );
}

export function KeyHint({ label }: { label: string }) {
  return <span className="flex shrink-0 rounded-md border border-gray-300 bg-gray-100 px-1.25 text-xs leading-4 tracking-[0.1px] text-gray-600 whitespace-nowrap">{label}</span>;
}

export function MenuRow({ icon: Icon, label, onClick, trailing }: { icon: LucideIcon; label: string; onClick: () => void; trailing?: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="flex h-9 w-full items-center gap-2.5 rounded-6 px-2 text-left text-sm leading-5 text-gray-700 hover:bg-gray-200 hover:text-gray-800">
      <Icon size={16} className="shrink-0 text-gray-600" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trailing}
    </button>
  );
}

/** "Search or jump to…" — the expanded menu's search field, or the rail's search icon. */
export function SearchRow({ expanded, onClick }: { expanded: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={expanded ? undefined : `Search or jump to (${SEARCH_HOTKEY})`}
      className={cn(navRow(expanded), "border pl-3", expanded ? "border-gray-300 text-gray-500 hover:border-gray-400" : "border-transparent text-gray-700 hover:bg-gray-200")}
    >
      <Search size={18} className="shrink-0 text-gray-600" />
      {expanded && (
        <>
          <span className="min-w-0 flex-1 truncate text-left text-sm leading-5">Search or jump to…</span>
          <KeyHint label={SEARCH_HOTKEY} />
        </>
      )}
    </button>
  );
}

/** The ROYC symbol (vault-repo packages/ui/src/assets/brand/royc-symbol.svg). */
export function RoycSymbol() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-label="ROYC" className="text-gray-800">
      <rect width="20" height="20" rx="2.5" fill="currentColor" />
      <path d="M4.615 6.431H14.707L9.516 15.431L8.787 9.768L4.615 6.431Z" fill="white" />
    </svg>
  );
}

// ---------- Current page ----------

export interface MatchablePage {
  href: string;
  /** Other path prefixes that mark this page current. */
  activePaths?: string[];
}

/**
 * The current page is the one whose path is the longest prefix of the location; `home` matches only itself.
 * Query strings in `href` are ignored.
 */
export function findCurrentPage<P extends MatchablePage>(pages: P[], pathname: string, home: string): P | undefined {
  let best: P | undefined;
  let bestLength = -1;
  for (const page of pages) {
    for (const raw of [page.href, ...(page.activePaths ?? [])]) {
      const path = raw.split("?")[0];
      const hit = path === home ? pathname === home : pathname === path || pathname.startsWith(`${path}/`);
      if (hit && path.length > bestLength) {
        best = page;
        bestLength = path.length;
      }
    }
  }
  return best;
}

// ---------- Hotkeys, remembered state ----------

/** ⌘K / Ctrl K opens search, `[` (outside text fields) toggles the menu, Escape closes popovers. */
export function useNavHotkeys(handlers: { onSearch: () => void; onToggle: () => void; onEscape: () => void }) {
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        ref.current.onSearch();
      } else if (e.key === "[" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        ref.current.onToggle();
      } else if (e.key === "Escape") {
        ref.current.onEscape();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

/** A boolean remembered in localStorage (read after mount, so the server render uses `fallback`). */
export function useStoredFlag(key: string, fallback = false): [boolean, (update: (previous: boolean) => boolean) => void] {
  const [value, setValue] = useState(fallback);
  useEffect(() => {
    try {
      const stored = localStorage.getItem(key);
      if (stored !== null) setValue(stored === "1");
    } catch {}
  }, [key]);
  const update = (fn: (previous: boolean) => boolean) =>
    setValue((previous) => {
      const next = fn(previous);
      try {
        localStorage.setItem(key, next ? "1" : "0");
      } catch {}
      return next;
    });
  return [value, update];
}

/** The pages last opened from the menu or search (most recent first), for the search dialog's "Recent". */
export function useRecentPages(key: string): [string[], (href: string) => void] {
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => {
    try {
      setRecent(JSON.parse(localStorage.getItem(key) ?? "[]"));
    } catch {}
  }, [key]);
  const remember = (href: string) =>
    setRecent((previous) => {
      const next = [href, ...previous.filter((h) => h !== href)].slice(0, 6);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {}
      return next;
    });
  return [recent, remember];
}

// ---------- Search or jump to ----------

export interface SearchPage {
  href: string;
  label: string;
  /** The section the page sits in, shown beside it. */
  section?: string;
}

export function SearchDialog({ open, onClose, recent, pages }: { open: boolean; onClose: (href?: string) => void; recent: string[]; pages: SearchPage[] }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);
  const q = query.trim().toLowerCase();
  const results = q
    ? pages.filter((p) => `${p.section ?? ""} ${p.label}`.toLowerCase().includes(q))
    : recent.map((href) => pages.find((p) => p.href === href)).filter((p): p is SearchPage => Boolean(p));
  if (!open) return null;
  const go = (href: string) => {
    onClose(href);
    router.push(href);
  };
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-gray-900/30 px-4 pt-[12vh]" onMouseDown={() => onClose()}>
      <div className="flex max-h-[60vh] w-full max-w-[560px] flex-col overflow-hidden rounded-lg bg-white shadow-panel" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex shrink-0 items-center gap-2.5 border-b border-gray-300 px-4 py-3.5">
          <Search size={18} className="shrink-0 text-gray-500" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(a + 1, results.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === "Enter" && results[active]) go(results[active].href);
            }}
            placeholder="Search or jump to"
            className="min-w-0 flex-1 bg-transparent text-sm leading-5 text-gray-800 outline-none placeholder:text-gray-500"
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
          <div className="flex px-2.5 pb-1 pt-2">
            <span className="text-[10px] leading-4 font-medium tracking-[0.4px] text-gray-500 uppercase">{q ? "Pages" : "Recent"}</span>
          </div>
          {results.length === 0 ? (
            <p className="px-2.5 py-2 text-sm leading-5 text-gray-500">{q ? "No pages match." : "Pages you open appear here."}</p>
          ) : (
            results.map((p, i) => (
              <button
                key={p.href}
                onMouseEnter={() => setActive(i)}
                onClick={() => go(p.href)}
                className={cn("flex w-full items-center gap-2 rounded-6 px-2.5 py-2 text-left text-sm leading-5", i === active ? "bg-gray-200 text-gray-800" : "text-gray-700")}
              >
                <span className="min-w-0 flex-1 truncate">{p.label}</span>
                {p.section && <span className="shrink-0 text-gray-500">{p.section}</span>}
              </button>
            ))
          )}
        </div>
        <div className="shrink-0 border-t border-gray-300 px-3.5 py-2">
          <p className="text-xs leading-4 tracking-[0.1px] text-gray-600">↑↓ to move · Enter to open · Esc to close</p>
        </div>
      </div>
    </div>
  );
}
