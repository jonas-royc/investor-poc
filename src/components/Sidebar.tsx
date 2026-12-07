"use client";

// The ADMIN portal's side navigation (SPEC §9), modelled on the ROYC Operations portal's (vault-repo packages/ui
// OperationsPortalNavigationBar): 248px expanded, a 64px rail collapsed (the `[` key or the toggle),
// labelled groups, sections that open their pages on a tree line below them (a flyout on the rail),
// "Search or jump to" (⌘K) and the user menu at the bottom.

import {
  ArrowLeftRight,
  Bell,
  Bot,
  BriefcaseBusiness,
  CheckCheck,
  ChevronRight,
  ChevronsUpDown,
  ClipboardCheck,
  FileSignature,
  HandCoins,
  House,
  Inbox,
  Layers,
  LogOut,
  Mail,
  MailPlus,
  MessagesSquare,
  PanelLeft,
  PieChart,
  Search,
  Send,
  Settings,
  Sparkles,
  Users,
  WalletCards,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePortalContext } from "./portal";
import { cn, usePolling } from "./ui";
import { BASE } from "@/lib/base";

interface Overview {
  pendingApprovals: number;
  onboarding: number;
  submitted: number;
  changesRequested: number;
  invitesOpen: number;
  subscriptionsOpen: number;
  upcomingCalls: number;
  overdueCalls: number;
  unreadThreads: number;
  unreadNotifications: number;
  running: { id: string; agentId: string; agentName: string }[];
}

type BadgeKey = Exclude<keyof Overview, "running"> | "running";
/** `attention` (red) waits on the user; `neutral` (grey) is a plain count. */
type Tone = "attention" | "neutral";

interface NavPage {
  href: string;
  label: string;
  badge?: BadgeKey;
  tone?: Tone;
  /** Other path prefixes that mark this page current. */
  activePaths?: string[];
}
type NavItem = (NavPage & { kind: "page"; icon: LucideIcon }) | { kind: "section"; icon: LucideIcon; label: string; pages: NavPage[] };
interface NavGroup {
  label?: string;
  items: NavItem[];
}

const GROUPS: NavGroup[] = [
  {
    items: [
      { kind: "page", href: "/admin", label: "Dashboard", icon: House },
      { kind: "page", href: "/admin/copilot", label: "Copilot", icon: Sparkles },
      { kind: "page", href: "/admin/approvals", label: "Approvals", icon: CheckCheck, badge: "pendingApprovals", tone: "attention" },
    ],
  },
  {
    label: "Clients",
    items: [
      { kind: "page", href: "/admin/investors", label: "Investors", icon: Users },
      { kind: "page", href: "/admin/accounts", label: "Accounts", icon: WalletCards },
      { kind: "page", href: "/admin/onboarding", label: "Onboarding", icon: ClipboardCheck, badge: "submitted", tone: "attention" },
      { kind: "page", href: "/admin/invites", label: "Invites", icon: MailPlus, badge: "invitesOpen" },
    ],
  },
  {
    label: "Investments",
    items: [
      { kind: "page", href: "/admin/opportunities", label: "Opportunities", icon: HandCoins },
      { kind: "page", href: "/admin/proposals", label: "Proposals", icon: BriefcaseBusiness },
      { kind: "page", href: "/admin/subscriptions", label: "Subscriptions", icon: FileSignature, badge: "subscriptionsOpen" },
      { kind: "page", href: "/admin/holdings", label: "Holdings", icon: PieChart },
      { kind: "page", href: "/admin/capital-activity", label: "Capital activity", icon: ArrowLeftRight, badge: "overdueCalls", tone: "attention" },
    ],
  },
  {
    label: "Engagement",
    items: [
      { kind: "page", href: "/admin/messages", label: "Messages", icon: MessagesSquare, badge: "unreadThreads", tone: "attention" },
      { kind: "page", href: "/admin/communications", label: "Communications", icon: Mail },
      { kind: "page", href: "/admin/outbox", label: "Outbox", icon: Inbox },
    ],
  },
  {
    label: "AI",
    items: [
      {
        kind: "section",
        label: "Agents",
        icon: Bot,
        pages: [
          { href: "/admin/agents", label: "All agents" },
          { href: "/admin/runs", label: "Runs", badge: "running" },
        ],
      },
    ],
  },
];

const BOTTOM_ITEMS: NavItem[] = [
  {
    kind: "section",
    label: "Configuration",
    icon: Settings,
    pages: [
      { href: "/admin/audit", label: "Audit log" },
      { href: "/admin/settings", label: "Settings & MCP" },
    ],
  },
];

const ALL_ITEMS = [...GROUPS.flatMap((g) => g.items), ...BOTTOM_ITEMS];
const ALL_PAGES: (NavPage & { section?: string })[] = ALL_ITEMS.flatMap((i): (NavPage & { section?: string })[] => (i.kind === "page" ? [i] : i.pages.map((p) => ({ ...p, section: i.label }))));

/** The current page is the one whose path is the longest prefix of the location; Home matches only itself. */
function findCurrentPage(pathname: string): NavPage | undefined {
  let best: NavPage | undefined;
  let bestLength = -1;
  for (const page of ALL_PAGES) {
    for (const path of [page.href, ...(page.activePaths ?? [])]) {
      const hit = path === "/admin" ? pathname === "/admin" : pathname === path || pathname.startsWith(`${path}/`);
      if (hit && path.length > bestLength) {
        best = page;
        bestLength = path.length;
      }
    }
  }
  return best;
}

const sectionOf = (page: NavPage | undefined) => (page ? ALL_ITEMS.find((i) => i.kind === "section" && i.pages.some((p) => p.href === page.href))?.label : undefined);

const STORAGE_KEY = "investor-portal:admin-sidebar-collapsed";
const RECENT_KEY = "investor-portal:admin-recent-pages";
const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

// ---------- Row building blocks (CDS navigation tokens) ----------

const MOTION = "transition-[width,background-color,color] duration-200 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none";
const row = (expanded: boolean) => cn("relative flex h-9 shrink-0 items-center justify-start gap-2.5 overflow-hidden rounded-6 py-2 pr-2 pl-3.25", MOTION, expanded ? "w-full" : "w-11");
const ROW_REST = "text-gray-700 hover:bg-gray-200 hover:text-gray-800";
const ROW_CURRENT = "bg-primary-100 text-primary-600";

function CountBadge({ value, tone = "neutral", live }: { value: number; tone?: Tone; live?: boolean }) {
  return (
    <span className={cn("inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center gap-1 rounded-full px-1.5 text-xs leading-4 font-medium", tone === "attention" ? "bg-red-100 text-red-600" : "bg-gray-200 text-gray-700")}>
      {live && <span className="live-dot inline-block h-1.5 w-1.5 rounded-full bg-accent" />}
      {value > 99 ? "99+" : value}
    </span>
  );
}

/** The rail's sign that something waits; the expanded row shows the count instead. */
function WaitingDot({ show, expanded }: { show: boolean; expanded: boolean }) {
  if (!show || expanded) return null;
  return <span className="absolute left-7.5 top-1.25 size-3 rounded-full border-2 border-white bg-red-600" />;
}

function GroupLabel({ label, expanded }: { label: string; expanded: boolean }) {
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

function SubPageRow({ page, current, context, count, onNavigate }: { page: NavPage; current: boolean; context: "menu" | "flyout"; count: number; onNavigate?: () => void }) {
  return (
    <Link
      href={page.href}
      onClick={onNavigate}
      className={cn(
        "relative flex h-8 w-full shrink-0 items-center gap-2 rounded-6 py-1.5 pr-2 transition-colors",
        context === "menu" ? "pl-8.5" : "pl-2",
        current ? ROW_CURRENT : "text-gray-600 hover:bg-gray-200 hover:text-gray-800",
      )}
    >
      {context === "menu" && (
        <>
          {/* Reaches 1px into the 2px gap above and below, so the rows draw one unbroken line. */}
          <span className="absolute -inset-y-px left-5.25 w-0.5 bg-gray-300" />
          {current && <span className="absolute inset-y-0 left-5 w-1 rounded-sm bg-primary-600" />}
        </>
      )}
      <span className={cn("min-w-0 flex-1 truncate text-sm leading-5", current ? "font-medium" : "font-normal")}>{page.label}</span>
      {count > 0 && <CountBadge value={count} tone={page.tone} live={page.badge === "running"} />}
    </Link>
  );
}

// ---------- Search or jump to ----------

function SearchDialog({ open, onClose, recent }: { open: boolean; onClose: (href?: string) => void; recent: string[] }) {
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
    ? ALL_PAGES.filter((p) => `${p.section ?? ""} ${p.label}`.toLowerCase().includes(q))
    : recent.map((href) => ALL_PAGES.find((p) => p.href === href)).filter((p): p is (typeof ALL_PAGES)[number] => Boolean(p));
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

function KeyHint({ label }: { label: string }) {
  return <span className="flex shrink-0 rounded-md border border-gray-300 bg-gray-100 px-1.25 text-xs leading-4 tracking-[0.1px] text-gray-600 whitespace-nowrap">{label}</span>;
}

// ---------- The bar ----------

export function Sidebar() {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const expanded = !collapsed;
  const currentPage = findCurrentPage(pathname);
  const currentSection = sectionOf(currentPage);

  // One section shows its pages at a time; navigating into another section opens that one.
  const [openSection, setOpenSection] = useState(currentSection);
  const [seenSection, setSeenSection] = useState(currentSection);
  if (seenSection !== currentSection) {
    setSeenSection(currentSection);
    if (currentSection) setOpenSection(currentSection);
  }
  const [flyout, setFlyout] = useState<{ label: string; top: number }>();
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(STORAGE_KEY) === "1");
      setRecent(JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]"));
    } catch {}
  }, []);
  const toggle = () => {
    setFlyout(undefined);
    setCollapsed((c) => {
      try {
        localStorage.setItem(STORAGE_KEY, c ? "0" : "1");
      } catch {}
      return !c;
    });
  };
  const remember = (href: string) =>
    setRecent((previous) => {
      const next = [href, ...previous.filter((h) => h !== href)].slice(0, 6);
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setFlyout(undefined);
        setUserMenuOpen(false);
        setSearchOpen(true);
      } else if (e.key === "[" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        toggle();
      } else if (e.key === "Escape") {
        setFlyout(undefined);
        setUserMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const { me } = usePortalContext();
  const { data, refresh } = usePolling<Overview>(`${BASE}/api/overview`, { interval: 3000 });
  useEffect(() => {
    refresh();
    setFlyout(undefined);
    setUserMenuOpen(false);
  }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  const count = (b?: BadgeKey) => (!b || !data ? 0 : b === "running" ? data.running.length : ((data[b] as number) ?? 0));
  const sectionCount = (pages: NavPage[]) => pages.reduce((sum, p) => sum + count(p.badge), 0);
  const sectionWaits = (pages: NavPage[]) => pages.some((p) => p.tone === "attention" && count(p.badge) > 0);
  const flyoutSection = useMemo(() => ALL_ITEMS.find((i) => i.kind === "section" && i.label === flyout?.label), [flyout]);


  const renderItem = (item: NavItem) => {
    if (item.kind === "page") {
      const current = currentPage?.href === item.href;
      const n = count(item.badge);
      const Icon = item.icon;
      return (
        <Link key={item.href} href={item.href} onClick={() => remember(item.href)} title={expanded ? undefined : item.label} className={cn(row(expanded), current ? ROW_CURRENT : ROW_REST)}>
          <Icon size={18} strokeWidth={1.8} className={cn("shrink-0", current ? "text-primary-600" : "text-gray-600")} />
          {expanded && (
            <span className="flex min-w-0 flex-1 items-center gap-2.5">
              <span className="min-w-0 flex-1 truncate text-sm leading-5 font-medium">{item.label}</span>
              {n > 0 && <CountBadge value={n} tone={item.tone} live={item.badge === "running"} />}
            </span>
          )}
          <WaitingDot show={n > 0 && item.tone === "attention"} expanded={expanded} />
        </Link>
      );
    }
    const current = currentSection === item.label;
    const opened = expanded ? openSection === item.label : flyout?.label === item.label;
    const total = sectionCount(item.pages);
    const Icon = item.icon;
    return (
      <Fragment key={item.label}>
        <button
          type="button"
          title={expanded ? undefined : item.label}
          aria-expanded={opened}
          onClick={(e) => {
            if (expanded) setOpenSection(opened ? undefined : item.label);
            else {
              const rect = e.currentTarget.getBoundingClientRect();
              setUserMenuOpen(false);
              setFlyout(opened ? undefined : { label: item.label, top: rect.top });
            }
          }}
          className={cn(
            row(expanded),
            "hover:bg-gray-200 active:bg-gray-200",
            current ? (expanded ? "text-primary-700" : cn(ROW_CURRENT, "hover:bg-primary-100")) : opened && !expanded ? "bg-gray-200 text-gray-800" : "text-gray-700 hover:text-gray-800",
          )}
        >
          <Icon size={18} strokeWidth={1.8} className={cn("shrink-0", current ? (expanded ? "text-primary-700" : "text-primary-600") : "text-gray-600")} />
          {expanded && (
            <span className="flex min-w-0 flex-1 items-center gap-2.5">
              <span className="min-w-0 flex-1 truncate text-left text-sm leading-5 font-medium">{item.label}</span>
              {!opened && total > 0 && <CountBadge value={total} />}
              <ChevronRight size={16} className={cn("shrink-0 text-gray-500 transition-transform duration-200 motion-reduce:transition-none", opened && "rotate-90")} />
            </span>
          )}
          <WaitingDot show={sectionWaits(item.pages)} expanded={expanded} />
        </button>
        {expanded && opened && (
          <div className="flex w-full flex-col gap-0.5">
            {item.pages.map((p) => (
              <SubPageRow key={p.href} page={p} current={currentPage?.href === p.href} context="menu" count={count(p.badge)} onNavigate={() => remember(p.href)} />
            ))}
          </div>
        )}
      </Fragment>
    );
  };

  const name = me?.name ?? "";
  const toggleButton = (
    <button
      onClick={toggle}
      title={`${collapsed ? "Expand menu" : "Collapse menu"} ([)`}
      aria-label={collapsed ? "Expand menu" : "Collapse menu"}
      className="inline-flex size-8 items-center justify-center rounded-6 text-gray-600 hover:bg-gray-100 active:bg-gray-200"
    >
      <PanelLeft size={18} className={cn(collapsed && "rotate-180")} />
    </button>
  );

  // Vault's header action: a bell beside the logo, with a dot while notifications wait.
  const unread = count("unreadNotifications");
  const onNotifications = pathname === "/admin/notifications";
  const bellDot = unread > 0 && <span className="absolute left-4.5 top-0.75 size-3 rounded-full border-2 border-white bg-primary-600" aria-hidden />;
  const bellLabel = unread > 0 ? `Notifications (${unread} unread)` : "Notifications";

  return (
    <aside className={cn("sticky top-0 z-40 flex h-screen shrink-0 flex-col border-r border-gray-300 bg-white transition-[width] duration-200 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none", expanded ? "w-62" : "w-16")}>
      {expanded ? (
        <div className="flex h-14 shrink-0 items-center justify-between pl-4 pr-3">
          <Link href="/admin" className="flex h-5 min-w-0 items-center" title="Nordhavn Investor Portal — Admin">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`${BASE}/royc-wordmark.png`} alt="ROYC" className="h-4.5 w-auto object-contain" />
          </Link>
          <div className="flex items-center gap-1">
            <Link
              href="/admin/notifications"
              title={bellLabel}
              aria-label={bellLabel}
              className={cn("relative inline-flex size-8 items-center justify-center rounded-6", onNotifications ? "bg-primary-100 text-primary-600" : "text-gray-600 hover:bg-gray-100 active:bg-gray-200")}
            >
              <Bell size={18} />
              {bellDot}
            </Link>
            {toggleButton}
          </div>
        </div>
      ) : (
        // The rail's symbol turns into the expand button on hover and keyboard focus.
        <div className="group relative flex h-14 shrink-0 items-center justify-center">
          <span className="flex shrink-0 transition-opacity group-focus-within:opacity-0 group-hover:opacity-0">
            <RoycSymbol />
          </span>
          <span className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">{toggleButton}</span>
        </div>
      )}

      <div className="flex shrink-0 flex-col gap-0.5 px-2.5 pb-1">
        {/* The rail has no header row for the bell, so it gets a row of its own (vault's RailOnlyRow). */}
        {!expanded && (
          <Link href="/admin/notifications" title={bellLabel} aria-label={bellLabel} className={cn(row(false), onNotifications ? ROW_CURRENT : ROW_REST)}>
            <Bell size={18} strokeWidth={1.8} className={cn("shrink-0", onNotifications ? "text-primary-600" : "text-gray-600")} />
            {bellDot}
          </Link>
        )}
        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          title={expanded ? undefined : `Search or jump to (${IS_MAC ? "⌘K" : "Ctrl K"})`}
          className={cn(row(expanded), "border pl-3", expanded ? "border-gray-300 text-gray-500 hover:border-gray-400" : "border-transparent text-gray-700 hover:bg-gray-200")}
        >
          <Search size={18} className="shrink-0 text-gray-600" />
          {expanded && (
            <>
              <span className="min-w-0 flex-1 truncate text-left text-sm leading-5">Search or jump to…</span>
              <KeyHint label={IS_MAC ? "⌘K" : "Ctrl K"} />
            </>
          )}
        </button>
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="flex flex-col gap-0.5 px-2.5 pb-2 pt-1">
          {GROUPS.map((g, gi) => (
            <Fragment key={g.label ?? gi}>
              {g.label && <GroupLabel label={g.label} expanded={expanded} />}
              {g.items.map(renderItem)}
            </Fragment>
          ))}
        </div>
      </nav>

      <div className="relative flex shrink-0 flex-col gap-0.5 border-t border-gray-300 px-2.5 py-2">
        {BOTTOM_ITEMS.map(renderItem)}
        <button
          type="button"
          onClick={() => {
            setFlyout(undefined);
            setUserMenuOpen((o) => !o);
          }}
          title={expanded ? undefined : name || "Account"}
          className={cn(row(expanded), "h-11 pl-2", userMenuOpen ? "bg-gray-200" : "hover:bg-gray-200")}
        >
          <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-gray-300 text-xs leading-4 font-medium text-gray-700">{name ? name.split(" ").map((p) => p[0]).join("").slice(0, 2).toUpperCase() : "AD"}</span>
          {expanded && (
            <>
              <span className="flex min-w-0 flex-1 flex-col text-left">
                <span className="truncate text-sm leading-5 font-medium text-gray-800">{name || "\u00a0"}</span>
                <span className="truncate text-xs leading-4 tracking-[0.1px] text-gray-500">Advisor</span>
              </span>
              <ChevronsUpDown size={16} className="shrink-0 text-gray-500" />
            </>
          )}
        </button>
        {userMenuOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setUserMenuOpen(false)} />
            <div className="absolute bottom-2 left-[calc(100%+8px)] z-50 w-60 rounded-lg border border-gray-300 bg-white p-1.5 shadow-menu">
              <div className="px-2 pb-2 pt-1.5">
                <p className="break-words text-sm leading-5 font-medium text-gray-800">{name || "Signed out"}</p>
                <p className="text-xs leading-4 tracking-[0.1px] text-gray-500">Operations portal</p>
              </div>
              <div className="my-1 h-px bg-gray-300" />
              <MenuRow
                icon={LogOut}
                label="Sign out"
                onClick={async () => {
                  await fetch(`${BASE}/api/logout`, { method: "POST" });
                  window.location.href = `${BASE}/login`;
                }}
              />
            </div>
          </>
        )}
      </div>

      {flyout && flyoutSection?.kind === "section" && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setFlyout(undefined)} />
          <div className="fixed left-[72px] z-50 flex w-60 flex-col gap-0.5 rounded-lg border border-gray-300 bg-white p-1.5 shadow-menu" style={{ top: Math.min(flyout.top, typeof window !== "undefined" ? window.innerHeight - 48 - flyoutSection.pages.length * 34 : flyout.top) }}>
            <div className="flex px-2 pb-1.5 pt-1">
              <span className="text-sm leading-5 font-medium text-gray-800">{flyoutSection.label}</span>
            </div>
            {flyoutSection.pages.map((p) => (
              <SubPageRow
                key={p.href}
                page={p}
                current={currentPage?.href === p.href}
                context="flyout"
                count={count(p.badge)}
                onNavigate={() => {
                  remember(p.href);
                  setFlyout(undefined);
                }}
              />
            ))}
          </div>
        </>
      )}

      <SearchDialog
        open={searchOpen}
        recent={recent}
        onClose={(href) => {
          setSearchOpen(false);
          if (href) remember(href);
        }}
      />
    </aside>
  );
}

function MenuRow({ icon: Icon, label, onClick }: { icon: LucideIcon; label: string; onClick: () => void }): ReactNode {
  return (
    <button type="button" onClick={onClick} className="flex h-9 w-full items-center gap-2.5 rounded-6 px-2 text-left text-sm leading-5 text-gray-700 hover:bg-gray-200 hover:text-gray-800">
      <Icon size={16} className="shrink-0 text-gray-600" />
      {label}
    </button>
  );
}

/** The ROYC symbol (vault-repo packages/ui/src/assets/brand/royc-symbol.svg). */
function RoycSymbol() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-label="ROYC" className="text-gray-800">
      <rect width="20" height="20" rx="2.5" fill="currentColor" />
      <path d="M4.615 6.431H14.707L9.516 15.431L8.787 9.768L4.615 6.431Z" fill="white" />
    </svg>
  );
}
