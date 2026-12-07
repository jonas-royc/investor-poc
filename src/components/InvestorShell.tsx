"use client";

// The INVESTOR portal shell (SPEC §9): top header with logo, nav, notifications bell, account switcher and user menu;
// a sticky impersonation banner when an advisor is viewing the portal as the investor; the floating Copilot.

import { Bell, ChevronDown, Eye, LogOut, Settings, ShieldCheck, Sparkles, UserRound } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { BASE } from "@/lib/base";
import { CopilotLauncher, signOut, usePortalContext } from "./portal";
import { cn, usePolling } from "./ui";

interface InvestorOverview {
  investorId: string | null;
  accounts: { id: string; number: string; name: string; status: string; accountType: string }[];
  unreadNotifications: number;
  unreadMessages: number;
  pendingConfirmations: number;
}

const NAV: { href: string; label: string; badge?: keyof InvestorOverview }[] = [
  { href: "/", label: "Home" },
  { href: "/portfolio", label: "Portfolio" },
  { href: "/opportunities", label: "Opportunities" },
  { href: "/documents", label: "Documents" },
  { href: "/messages", label: "Messages", badge: "unreadMessages" },
];

const isCurrent = (pathname: string, href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));

export function InvestorShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { me, investorId, investorName, isImpersonating, stopViewAs, accountId, setAccountId } = usePortalContext();
  const { data, refresh } = usePolling<InvestorOverview>(investorId ? `${BASE}/api/overview?investorId=${investorId}` : null, { interval: 10000 });
  const [menu, setMenu] = useState<"user" | "account" | null>(null);
  useEffect(() => {
    setMenu(null);
    refresh();
  }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  const accounts = data?.accounts ?? [];
  const selected = accounts.find((a) => a.id === accountId);
  const unread = data?.unreadNotifications ?? 0;
  const initials = (investorName ?? me?.name ?? "").split(" ").map((p) => p[0]).join("").slice(0, 2).toUpperCase();

  return (
    <CopilotLauncher fullPageHref="/assistant">
      <div className="flex min-h-screen w-full flex-col bg-gray-50">
        {isImpersonating && (
          <div className="sticky top-0 z-50 flex items-center gap-3 bg-gray-900 px-6 py-2 text-sm text-white">
            <Eye size={15} className="shrink-0" />
            <span className="min-w-0 flex-1 truncate">
              You are viewing the portal as <b>{investorName}</b> — actions are recorded as done by {me?.name} on their behalf.
            </span>
            <button onClick={() => void stopViewAs()} className="rounded-md bg-white/15 px-3 py-1 text-[13px] font-medium hover:bg-white/25">
              Exit to admin
            </button>
          </div>
        )}
        <header className={cn("z-40 border-b border-gray-300 bg-white", isImpersonating ? "sticky top-9" : "sticky top-0")}>
          <div className="mx-auto flex h-14 max-w-7xl items-center gap-6 px-6">
            <Link href="/" className="flex shrink-0 items-center gap-2" title="Nordhavn Investor Portal">
              <span className="inline-flex size-7 items-center justify-center rounded-md bg-gray-900 text-[13px] font-bold text-white">N</span>
              <span className="hidden text-[15px] font-bold tracking-tight text-gray-800 sm:inline">Nordhavn</span>
            </Link>
            <nav className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
              {NAV.map((n) => {
                const count = n.badge ? Number(data?.[n.badge] ?? 0) : 0;
                return (
                  <Link
                    key={n.href}
                    href={n.href}
                    className={cn(
                      "inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm font-medium",
                      isCurrent(pathname, n.href) ? "bg-primary-100 text-primary-700" : "text-gray-700 hover:bg-gray-100",
                    )}
                  >
                    {n.label}
                    {count > 0 && <span className="rounded-full bg-primary-600 px-1.5 text-[11px] leading-4 text-white">{count}</span>}
                  </Link>
                );
              })}
            </nav>

            {/* Account switcher */}
            <div className="relative hidden md:block">
              <button onClick={() => setMenu(menu === "account" ? null : "account")} className="inline-flex h-9 max-w-[240px] items-center gap-1.5 rounded-md border border-gray-300 px-3 text-sm text-gray-700 hover:bg-gray-50">
                <span className="truncate">{selected ? `${selected.name} · ${selected.number}` : "All accounts"}</span>
                <ChevronDown size={14} className="shrink-0" />
              </button>
              {menu === "account" && (
                <div className="absolute right-0 top-11 w-72 rounded-lg border border-gray-300 bg-white p-1.5 shadow-menu">
                  <button onClick={() => (setAccountId(undefined), setMenu(null))} className={cn("block w-full rounded-md px-2.5 py-2 text-left text-sm hover:bg-gray-100", !selected && "bg-gray-100 font-medium")}>
                    All accounts
                  </button>
                  {accounts.map((a) => (
                    <button key={a.id} onClick={() => (setAccountId(a.id), setMenu(null))} className={cn("block w-full rounded-md px-2.5 py-2 text-left text-sm hover:bg-gray-100", selected?.id === a.id && "bg-gray-100 font-medium")}>
                      <span className="block truncate text-gray-800">{a.name}</span>
                      <span className="block text-xs text-gray-500">
                        {a.number} · {a.status.replace(/_/g, " ")}
                      </span>
                    </button>
                  ))}
                  <Link href="/accounts/new" className="mt-1 block rounded-md border-t border-gray-200 px-2.5 py-2 text-sm text-primary-700 hover:bg-gray-100">
                    + Add investment account
                  </Link>
                </div>
              )}
            </div>

            <Link href="/notifications" className={cn("relative inline-flex size-9 items-center justify-center rounded-md", pathname === "/notifications" ? "bg-primary-100 text-primary-600" : "text-gray-600 hover:bg-gray-100")} title={unread ? `Notifications (${unread} unread)` : "Notifications"}>
              <Bell size={18} />
              {unread > 0 && <span className="absolute right-1 top-1 inline-flex min-w-4 items-center justify-center rounded-full bg-primary-600 px-1 text-[10px] leading-4 text-white">{unread}</span>}
            </Link>

            {/* User menu */}
            <div className="relative">
              <button onClick={() => setMenu(menu === "user" ? null : "user")} className="inline-flex items-center gap-2 rounded-md py-1 pl-1 pr-2 hover:bg-gray-100">
                <span className="inline-flex size-8 items-center justify-center rounded-full bg-gray-300 text-xs font-medium text-gray-700">{initials || <UserRound size={14} />}</span>
                <ChevronDown size={14} className="text-gray-500" />
              </button>
              {menu === "user" && (
                <div className="absolute right-0 top-11 w-60 rounded-lg border border-gray-300 bg-white p-1.5 shadow-menu">
                  <div className="px-2.5 py-2">
                    <p className="truncate text-sm font-medium text-gray-800">{investorName}</p>
                    <p className="truncate text-xs text-gray-500">{isImpersonating ? `Viewed by ${me?.name}` : me?.username}</p>
                  </div>
                  <MenuLink href="/settings" icon={<Settings size={15} />} label="Settings" />
                  <MenuLink href="/confirmations" icon={<ShieldCheck size={15} />} label={`Confirmations${data?.pendingConfirmations ? ` (${data.pendingConfirmations})` : ""}`} />
                  <MenuLink href="/assistant" icon={<Sparkles size={15} />} label="Ask Nordhavn AI" />
                  {isImpersonating ? (
                    <button onClick={() => void stopViewAs()} className="flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-sm text-gray-700 hover:bg-gray-100">
                      <Eye size={15} /> Exit to admin
                    </button>
                  ) : (
                    <button onClick={() => void signOut()} className="flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-sm text-gray-700 hover:bg-gray-100">
                      <LogOut size={15} /> Sign out
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>
        {menu && <div className="fixed inset-0 z-30" onClick={() => setMenu(null)} />}
        <main className="mx-auto w-full max-w-7xl min-w-0 flex-1">{children}</main>
      </div>
    </CopilotLauncher>
  );
}

function MenuLink({ href, icon, label }: { href: string; icon: ReactNode; label: string }) {
  return (
    <Link href={href} className="flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm text-gray-700 hover:bg-gray-100">
      {icon} {label}
    </Link>
  );
}
