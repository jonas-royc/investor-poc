"use client";

// The INVESTOR portal shell (SPEC §9): a side menu in place of the old top header, modelled on vault-repo's investor
// side navigation (packages/ui `InvestorAdminPortalNavigationBar`, behind the `investor_admin_side_navigation` flag
// there; apps/web-investor-portal `features/investor-navigation`):
//  - header: logo, the Confirmations ("tasks") and Notifications actions with a dot while something waits, the toggle;
//  - "Search or jump to" (⌘K), then the pages (Home, Opportunities, Portfolio, Documents, Messages, the account);
//  - footer: Ask Nordhavn AI and the user, whose menu switches investment account, opens Settings and signs out.
// 248px expanded, a 64px rail collapsed (`[` or the toggle, remembered) from 1280px; from 768px to 1279px a rail that
// expands over the content; below 768px a top bar whose menu button opens the menu as a drawer.
// A sticky banner above it all while an advisor is viewing the portal as the investor; the floating Copilot.

import {
  Bell,
  Check,
  ChevronsUpDown,
  Eye,
  FileText,
  HandCoins,
  House,
  Layers,
  ListChecks,
  LogOut,
  Menu,
  MessagesSquare,
  PanelLeft,
  PieChart,
  Plus,
  Settings,
  Sparkles,
  WalletCards,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { BASE } from "@/lib/base";
import {
  ActionDot,
  CountBadge,
  MenuRow,
  ROW_CURRENT,
  ROW_REST,
  SearchDialog,
  SearchRow,
  WaitingDot,
  findCurrentPage,
  navRow,
  useNavHotkeys,
  useRecentPages,
  useStoredFlag,
  type SearchPage,
  type Tone,
} from "./nav";
import { CopilotLauncher, signOut, usePortalContext } from "./portal";
import { cn, usePolling } from "./ui";

interface InvestorOverview {
  investorId: string | null;
  accounts: { id: string; number: string; name: string; status: string; accountType: string }[];
  unreadNotifications: number;
  unreadMessages: number;
  pendingConfirmations: number;
}
type Account = InvestorOverview["accounts"][number];
type CountKey = "unreadNotifications" | "unreadMessages" | "pendingConfirmations";

interface NavPage {
  /** Where the row links to. */
  to: string;
  label: string;
  icon: LucideIcon;
  /** The path prefixes that make this row current (the first is its own path; "/" matches only itself). */
  paths: string[];
  badge?: CountKey;
  tone?: Tone;
}

const STORAGE_KEY = "investor-portal:investor-sidebar-collapsed";
const RECENT_KEY = "investor-portal:investor-recent-pages";
const BANNER_HEIGHT = 36;

/** The menu's pages. The last row is the selected account's details, or every investment account under "All accounts". */
function navPages(selected: Account | undefined): NavPage[] {
  return [
    { to: "/", label: "Home", icon: House, paths: ["/"] },
    { to: "/opportunities", label: "Opportunities", icon: HandCoins, paths: ["/opportunities"] },
    { to: "/portfolio", label: "Portfolio", icon: PieChart, paths: ["/portfolio"] },
    { to: "/documents", label: "Documents", icon: FileText, paths: ["/documents"] },
    { to: "/messages", label: "Messages", icon: MessagesSquare, paths: ["/messages"], badge: "unreadMessages", tone: "positive" },
    selected
      ? { to: `/settings/accounts/${selected.id}`, label: "Account details", icon: WalletCards, paths: ["/settings/accounts", "/accounts"] }
      : { to: "/settings?tab=accounts", label: "Investment accounts", icon: WalletCards, paths: ["/settings/accounts", "/accounts"] },
  ];
}

/** Header actions (vault's Tasks and Notifications): icons beside the logo, rows of their own on the rail. */
const ACTIONS: { to: string; label: string; icon: LucideIcon; badge: CountKey }[] = [
  { to: "/confirmations", label: "Confirmations", icon: ListChecks, badge: "pendingConfirmations" },
  { to: "/notifications", label: "Notifications", icon: Bell, badge: "unreadNotifications" },
];

const currentOf = (pages: NavPage[], pathname: string) =>
  findCurrentPage(
    pages.map((page) => ({ href: page.paths[0], activePaths: page.paths.slice(1), page })),
    pathname,
    "/",
  )?.page;

/** "mobile" below 768px, "tablet" to 1279px, "desktop" from 1280px (vault's breakpoints). */
function useLayout(): "mobile" | "tablet" | "desktop" {
  const [layout, setLayout] = useState<"mobile" | "tablet" | "desktop">("desktop");
  useEffect(() => {
    const md = window.matchMedia("(min-width: 768px)");
    const xl = window.matchMedia("(min-width: 1280px)");
    const update = () => setLayout(xl.matches ? "desktop" : md.matches ? "tablet" : "mobile");
    update();
    md.addEventListener("change", update);
    xl.addEventListener("change", update);
    return () => {
      md.removeEventListener("change", update);
      xl.removeEventListener("change", update);
    };
  }, []);
  return layout;
}

// ---------- The shell ----------

export function InvestorShell({ children }: { children: ReactNode }) {
  const { me, investorName, isImpersonating, stopViewAs } = usePortalContext();
  const bannerHeight = isImpersonating ? BANNER_HEIGHT : 0;

  return (
    <CopilotLauncher fullPageHref="/assistant?c={chatId}">
      {/* --banner-h: the impersonation banner; --shell-top: everything above a page (pages that fill the screen use it). */}
      <div
        className="min-h-screen w-full bg-gray-50 [--shell-top:calc(var(--banner-h)+3.5rem)] md:[--shell-top:var(--banner-h)]"
        style={{ "--banner-h": `${bannerHeight}px` } as CSSProperties}
      >
        {isImpersonating && (
          <div className="sticky top-0 z-50 flex h-9 items-center gap-3 bg-gray-900 px-4 text-sm text-white md:px-6">
            <Eye size={15} className="shrink-0" />
            <span className="min-w-0 flex-1 truncate">
              You are viewing the portal as <b>{investorName}</b> — actions are recorded as done by {me?.name} on their behalf.
            </span>
            <button onClick={() => void stopViewAs()} className="shrink-0 rounded-md bg-white/15 px-3 py-0.5 text-[13px] font-medium hover:bg-white/25">
              Exit to admin
            </button>
          </div>
        )}
        <div className="flex flex-col md:flex-row">
          <InvestorNavigation />
          <main className="min-w-0 flex-1">{children}</main>
        </div>
      </div>
    </CopilotLauncher>
  );
}

// ---------- The menu ----------

function InvestorNavigation() {
  const pathname = usePathname();
  const router = useRouter();
  const layout = useLayout();
  const { me, investorId, investorName, isImpersonating, stopViewAs, accountId, setAccountId } = usePortalContext();
  const { data, refresh } = usePolling<InvestorOverview>(investorId ? `${BASE}/api/overview?investorId=${investorId}` : null, { interval: 10000 });

  const [collapsed, setCollapsed] = useStoredFlag(STORAGE_KEY);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [recent, remember] = useRecentPages(RECENT_KEY);

  const closeAll = () => {
    setOverlayOpen(false);
    setDrawerOpen(false);
    setUserMenuOpen(false);
  };
  useEffect(() => {
    closeAll();
    refresh();
  }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(closeAll, [layout]);

  const toggle = () => {
    setUserMenuOpen(false);
    if (layout === "desktop") setCollapsed((c) => !c);
    else if (layout === "tablet") setOverlayOpen((o) => !o);
    else setDrawerOpen((o) => !o);
  };
  useNavHotkeys({
    onSearch: () => {
      setUserMenuOpen(false);
      setSearchOpen(true);
    },
    onToggle: toggle,
    onEscape: closeAll,
  });

  const accounts = data?.accounts ?? [];
  const selected = accounts.find((a) => a.id === accountId);
  const pages = useMemo(() => navPages(selected), [selected]);
  const current = currentOf(pages, pathname);
  const count = (key?: CountKey) => (key && data ? Number(data[key] ?? 0) : 0);

  const searchPages = useMemo<SearchPage[]>(
    () => [
      ...pages.map((p) => ({ href: p.to, label: p.label })),
      ...ACTIONS.map((a) => ({ href: a.to, label: a.label })),
      { href: "/assistant", label: "Ask Nordhavn AI" },
      { href: "/settings", label: "Settings" },
      { href: "/accounts/new", label: "Add investment account" },
      ...accounts.map((a) => ({ href: `/settings/accounts/${a.id}`, label: `${a.name} · ${a.number}`, section: "Investment accounts" })),
    ],
    [pages, accounts],
  );

  const initials = (investorName ?? me?.name ?? "").split(" ").map((p) => p[0]).join("").slice(0, 2).toUpperCase();
  const user = {
    name: investorName ?? me?.name ?? "",
    initials,
    caption: selected ? selected.name : "All accounts",
    detail: isImpersonating ? `Viewed by ${me?.name}` : `Signed in as ${me?.username ?? ""}`,
  };

  /** The menu column: in the sidebar (`expanded` or the rail) or, below 768px, in the drawer. */
  const column = (expanded: boolean, inDrawer: boolean) => {
    const actionButton = (a: (typeof ACTIONS)[number]) => {
      const n = count(a.badge);
      const on = pathname === a.to;
      const label = n > 0 ? `${a.label} (${n})` : a.label;
      return (
        <Link
          key={a.to}
          href={a.to}
          title={label}
          aria-label={label}
          className={cn("relative inline-flex size-8 items-center justify-center rounded-6", on ? "bg-primary-100 text-primary-600" : "text-gray-600 hover:bg-gray-100 active:bg-gray-200")}
        >
          <a.icon size={18} />
          <ActionDot show={n > 0} />
        </Link>
      );
    };
    const toggleButton = inDrawer || layout === "tablet" ? (
      <button onClick={closeAll} title="Close menu" aria-label="Close menu" className="inline-flex size-8 items-center justify-center rounded-6 text-gray-600 hover:bg-gray-100 active:bg-gray-200">
        <X size={18} />
      </button>
    ) : (
      <ToggleButton collapsed={!expanded} onClick={toggle} />
    );

    return (
      <nav className="flex h-full w-full flex-col bg-white">
        {expanded ? (
          <div className="flex h-14 shrink-0 items-center justify-between pl-4 pr-3">
            <Link href="/" onClick={() => remember("/")} className="flex h-6 min-w-0 items-center" title="Nordhavn Investor Portal">
              <NordhavnLogo />
            </Link>
            <div className="flex items-center gap-1">
              {ACTIONS.map(actionButton)}
              {toggleButton}
            </div>
          </div>
        ) : (
          // The rail's symbol turns into the expand button on hover and keyboard focus.
          <div className="group relative flex h-14 shrink-0 items-center justify-center">
            <span className="flex shrink-0 transition-opacity group-focus-within:opacity-0 group-hover:opacity-0">
              <NordhavnSymbol />
            </span>
            <span className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
              <ToggleButton collapsed onClick={toggle} />
            </span>
          </div>
        )}

        <div className="flex shrink-0 flex-col gap-0.5 px-2.5 pb-1">
          {/* The rail has no header row for the actions, so each gets a row of its own (vault's RailOnlyRow). */}
          {!expanded &&
            ACTIONS.map((a) => {
              const n = count(a.badge);
              const on = pathname === a.to;
              return (
                <Link key={a.to} href={a.to} title={n > 0 ? `${a.label} (${n})` : a.label} aria-label={a.label} className={cn(navRow(false), on ? ROW_CURRENT : ROW_REST)}>
                  <a.icon size={18} strokeWidth={1.8} className={cn("shrink-0", on ? "text-primary-600" : "text-gray-600")} />
                  <ActionDot show={n > 0} />
                </Link>
              );
            })}
          <SearchRow
            expanded={expanded}
            onClick={() => {
              setUserMenuOpen(false);
              setSearchOpen(true);
            }}
          />
        </div>
        {!expanded && <div className="mx-5 my-2 h-px shrink-0 bg-gray-300" />}

        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
          <div className="flex flex-col gap-0.5 px-2.5 pb-2 pt-1">
            {pages.map((page) => {
              const on = current === page;
              const n = count(page.badge);
              return (
                <Link key={page.label} href={page.to} onClick={() => remember(page.to)} title={expanded ? undefined : page.label} className={cn(navRow(expanded), on ? ROW_CURRENT : ROW_REST)}>
                  <page.icon size={18} strokeWidth={1.8} className={cn("shrink-0", on ? "text-primary-600" : "text-gray-600")} />
                  {expanded && (
                    <span className="flex min-w-0 flex-1 items-center gap-2.5">
                      <span className="min-w-0 flex-1 truncate text-sm leading-5 font-medium">{page.label}</span>
                      {n > 0 && <CountBadge value={n} tone={page.tone} />}
                    </span>
                  )}
                  <WaitingDot show={n > 0} expanded={expanded} tone={page.tone} />
                </Link>
              );
            })}
          </div>
        </div>

        <div className={cn("relative flex shrink-0 flex-col gap-0.5 border-t px-2.5 py-2", expanded ? "border-transparent" : "border-gray-300")}>
          <Link href="/assistant" onClick={() => remember("/assistant")} title={expanded ? undefined : "Ask Nordhavn AI"} className={cn(navRow(expanded), pathname.startsWith("/assistant") ? ROW_CURRENT : ROW_REST)}>
            <Sparkles size={18} strokeWidth={1.8} className={cn("shrink-0", pathname.startsWith("/assistant") ? "text-primary-600" : "text-gray-600")} />
            {expanded && <span className="min-w-0 flex-1 truncate text-sm leading-5 font-medium">Ask Nordhavn AI</span>}
          </Link>
          <button
            type="button"
            onClick={() => setUserMenuOpen((o) => !o)}
            title={expanded ? undefined : `${user.name} · ${user.caption}`}
            className={cn(navRow(expanded), "h-11 pl-2", userMenuOpen ? "bg-gray-200" : "hover:bg-gray-200")}
          >
            <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-gray-300 text-xs leading-4 font-medium text-gray-700">{user.initials || "—"}</span>
            {expanded && (
              <>
                <span className="flex min-w-0 flex-1 flex-col text-left">
                  <span className="truncate text-sm leading-5 font-medium text-gray-800">{user.name || " "}</span>
                  <span className="truncate text-xs leading-4 tracking-[0.1px] text-gray-500">{user.caption}</span>
                </span>
                <ChevronsUpDown size={16} className="shrink-0 text-gray-500" />
              </>
            )}
          </button>
          {userMenuOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setUserMenuOpen(false)} />
              <div
                className={cn(
                  "absolute z-50 flex max-h-[calc(100dvh-var(--banner-h)-24px)] w-68 flex-col rounded-lg border border-gray-300 bg-white p-1.5 shadow-menu",
                  // Beside the bar; in the drawer there is no room beside it, so above the user row.
                  inDrawer ? "bottom-[calc(100%-4px)] left-2.5 right-2.5 w-auto" : "bottom-2 left-[calc(100%+8px)]",
                )}
              >
                <div className="px-2 pb-2 pt-1.5">
                  <p className="break-words text-sm leading-5 font-medium text-gray-800">{user.name}</p>
                  <p className="text-xs leading-4 tracking-[0.1px] text-gray-500">{user.detail}</p>
                </div>
                <div className="my-1 h-px shrink-0 bg-gray-300" />
                <p className="px-2 pb-1 pt-1.5 text-[10px] leading-4 font-medium tracking-[0.4px] text-gray-500 uppercase">Investment account</p>
                <div className="min-h-0 overflow-y-auto">
                  <AccountRow icon={<Layers size={16} className="text-gray-600" />} title="All accounts" selected={!selected} onClick={() => (setAccountId(undefined), setUserMenuOpen(false))} />
                  {accounts.map((a) => (
                    <AccountRow
                      key={a.id}
                      icon={<WalletCards size={16} className="text-gray-600" />}
                      title={a.name}
                      subtitle={`${a.number} · ${a.status.replace(/_/g, " ")}`}
                      selected={selected?.id === a.id}
                      onClick={() => (setAccountId(a.id), setUserMenuOpen(false))}
                    />
                  ))}
                </div>
                <MenuRow icon={Plus} label="Add investment account" onClick={() => router.push("/accounts/new")} />
                <div className="my-1 h-px shrink-0 bg-gray-300" />
                <MenuRow icon={Settings} label="Settings" onClick={() => router.push("/settings")} />
                {isImpersonating ? <MenuRow icon={Eye} label="Exit to admin" onClick={() => void stopViewAs()} /> : <MenuRow icon={LogOut} label="Sign out" onClick={() => void signOut()} />}
              </div>
            </>
          )}
        </div>
      </nav>
    );
  };

  const sidebarExpanded = layout === "desktop" ? !collapsed : overlayOpen;
  const overlay = layout === "tablet";

  return (
    <>
      {/* Below 768px: a top bar; its menu button opens the menu as a drawer. */}
      <div className="sticky top-[var(--banner-h)] z-40 flex h-14 shrink-0 items-center gap-2 border-b border-gray-300 bg-white pl-2 pr-3 md:hidden">
        <button onClick={() => setDrawerOpen(true)} aria-label="Open menu" className="inline-flex size-9 items-center justify-center rounded-6 text-gray-700 hover:bg-gray-100">
          <Menu size={20} />
        </button>
        <Link href="/" className="flex min-w-0 flex-1 items-center" title="Nordhavn Investor Portal">
          <NordhavnLogo />
        </Link>
        {ACTIONS.map((a) => {
          const n = count(a.badge);
          return (
            <Link key={a.to} href={a.to} aria-label={a.label} className={cn("relative inline-flex size-9 items-center justify-center rounded-6", pathname === a.to ? "bg-primary-100 text-primary-600" : "text-gray-600 hover:bg-gray-100")}>
              <a.icon size={18} />
              <ActionDot show={n > 0} />
            </Link>
          );
        })}
      </div>
      {layout === "mobile" && drawerOpen && (
        <>
          <div className="fixed inset-x-0 bottom-0 top-[var(--banner-h)] z-[45] bg-black/50" onClick={closeAll} />
          <div className="fixed bottom-0 left-0 top-[var(--banner-h)] z-50 w-[300px] max-w-[calc(100vw-48px)] shadow-panel">{column(true, true)}</div>
        </>
      )}

      {/* From 768px: the side menu. Below 1280px a rail whose expanded menu lies over the content. */}
      <div className={cn("sticky top-[var(--banner-h)] hidden h-[calc(100dvh-var(--banner-h))] shrink-0 transition-[width] duration-200 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none md:block", !overlay && sidebarExpanded ? "w-62" : "w-16", overlay && overlayOpen ? "z-[45]" : "z-30")}>
        {overlay && <div className={cn("fixed inset-x-0 bottom-0 top-[var(--banner-h)] z-30 bg-black/50 transition-opacity", overlayOpen ? "opacity-100" : "pointer-events-none opacity-0")} onClick={closeAll} />}
        <div
          className={cn(
            "h-full border-r border-gray-300 bg-white transition-[width] duration-200 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none",
            overlay ? cn("absolute inset-y-0 left-0 z-40", sidebarExpanded ? "w-62 shadow-panel" : "w-16") : "w-full",
          )}
        >
          {layout !== "mobile" && column(sidebarExpanded, false)}
        </div>
      </div>

      <SearchDialog
        open={searchOpen}
        pages={searchPages}
        recent={recent}
        onClose={(href) => {
          setSearchOpen(false);
          if (href) remember(href);
        }}
      />
    </>
  );
}

// ---------- Pieces ----------

function ToggleButton({ collapsed, onClick }: { collapsed: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      title={`${collapsed ? "Expand menu" : "Collapse menu"} ([)`}
      aria-label={collapsed ? "Expand menu" : "Collapse menu"}
      className="inline-flex size-8 items-center justify-center rounded-6 text-gray-600 hover:bg-gray-100 active:bg-gray-200"
    >
      <PanelLeft size={18} className={cn(collapsed && "rotate-180")} />
    </button>
  );
}

function AccountRow({ icon, title, subtitle, selected, onClick }: { icon: ReactNode; title: string; subtitle?: string; selected: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={cn("flex w-full items-center gap-2.5 rounded-6 px-2 py-1.5 text-left hover:bg-gray-200", selected && "bg-gray-100")}>
      <span className="flex shrink-0">{icon}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn("truncate text-sm leading-5 text-gray-800", selected && "font-medium")}>{title}</span>
        {subtitle && <span className="truncate text-xs leading-4 text-gray-500">{subtitle}</span>}
      </span>
      {selected && <Check size={16} className="shrink-0 text-primary-600" />}
    </button>
  );
}

/** The distribution partner's mark: the rail's symbol, and the logo's first half. */
function NordhavnSymbol() {
  return <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-gray-900 text-[12px] font-bold text-white">N</span>;
}

function NordhavnLogo() {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <NordhavnSymbol />
      <span className="truncate text-[15px] font-bold tracking-tight text-gray-800">Nordhavn</span>
    </span>
  );
}
