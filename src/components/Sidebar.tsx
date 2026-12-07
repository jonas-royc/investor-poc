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
  Send,
  Settings,
  Sparkles,
  Users,
  WalletCards,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, useEffect, useMemo, useState } from "react";
import { ActionDot, CountBadge, GroupLabel, MenuRow, ROW_CURRENT, ROW_REST, RoycSymbol, SearchDialog, SearchRow, WaitingDot, findCurrentPage, navRow, useNavHotkeys, useRecentPages, useStoredFlag, type Tone } from "./nav";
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

const findCurrent = (pathname: string) => findCurrentPage(ALL_PAGES, pathname, "/admin");

const sectionOf = (page: NavPage | undefined) => (page ? ALL_ITEMS.find((i) => i.kind === "section" && i.pages.some((p) => p.href === page.href))?.label : undefined);

const STORAGE_KEY = "investor-portal:admin-sidebar-collapsed";
const RECENT_KEY = "investor-portal:admin-recent-pages";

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


// ---------- The bar ----------

export function Sidebar() {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useStoredFlag(STORAGE_KEY);
  const expanded = !collapsed;
  const currentPage = findCurrent(pathname);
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
  const [recent, remember] = useRecentPages(RECENT_KEY);

  const toggle = () => {
    setFlyout(undefined);
    setCollapsed((c) => !c);
  };

  useNavHotkeys({
    onSearch: () => {
      setFlyout(undefined);
      setUserMenuOpen(false);
      setSearchOpen(true);
    },
    onToggle: toggle,
    onEscape: () => {
      setFlyout(undefined);
      setUserMenuOpen(false);
    },
  });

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
        <Link key={item.href} href={item.href} onClick={() => remember(item.href)} title={expanded ? undefined : item.label} className={cn(navRow(expanded), current ? ROW_CURRENT : ROW_REST)}>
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
            navRow(expanded),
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
  const bellDot = <ActionDot show={unread > 0} />;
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
          <Link href="/admin/notifications" title={bellLabel} aria-label={bellLabel} className={cn(navRow(false), onNotifications ? ROW_CURRENT : ROW_REST)}>
            <Bell size={18} strokeWidth={1.8} className={cn("shrink-0", onNotifications ? "text-primary-600" : "text-gray-600")} />
            {bellDot}
          </Link>
        )}
        <SearchRow expanded={expanded} onClick={() => setSearchOpen(true)} />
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
          className={cn(navRow(expanded), "h-11 pl-2", userMenuOpen ? "bg-gray-200" : "hover:bg-gray-200")}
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
        pages={ALL_PAGES}
        recent={recent}
        onClose={(href) => {
          setSearchOpen(false);
          if (href) remember(href);
        }}
      />
    </aside>
  );
}
