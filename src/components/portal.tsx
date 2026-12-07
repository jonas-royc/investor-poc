"use client";

// Shared client pieces of the two shells (SPEC §9):
//  - usePortalContext(): who is signed in, their role, and WHICH INVESTOR the investor portal shows
//    (the investor themself, or the investor an admin is "viewing as").
//  - CopilotLauncher: the floating Copilot button + slide-over chat (Investor Copilot or Advisor Copilot by role).
//  - useCopilotContext(): pages tell the Copilot what is on screen ("explain this").
//  - PlaceholderPage: what every not-yet-built route renders (says which area owns it).

import type { UIMessage } from "ai";
import { Maximize2, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { CopilotPageContext } from "@/lib/copilot";
import { BASE } from "@/lib/base";
import { CopilotChat } from "./CopilotChat";
import { Card, cn, Page, PageHeader, Spinner } from "./ui";

// ---------- who am I ----------

export interface PortalMe {
  user: string;
  username: string;
  name: string;
  role: "admin" | "investor";
  /** Investor logins: their investor profile id. */
  investorId?: string;
  investorName?: string;
  /** Admins viewing the investor portal as an investor. */
  viewAs?: { investorId: string; name: string };
}

export interface PortalContextValue {
  me: PortalMe | null | undefined;
  loading: boolean;
  isAdmin: boolean;
  /** True when an admin is viewing the investor portal as an investor. */
  isImpersonating: boolean;
  /**
   * The investor the INVESTOR portal shows: the signed-in investor, or the investor an admin is viewing as.
   * Pass it as `investorId` to tools (investors may omit it — the server pins them to themselves anyway).
   */
  investorId: string | undefined;
  investorName: string | undefined;
  refresh: () => Promise<void>;
  /** Admins: start viewing the investor portal as `investorId` (audited), then navigate to "/". */
  viewAs: (investorId: string) => Promise<{ error?: string }>;
  /** Admins: stop viewing as and go back to /admin. */
  stopViewAs: () => Promise<void>;
  /**
   * The investor portal's account switcher: an account id (acc_…) to narrow pages to one investment account, or
   * undefined for "All accounts". Remembered per browser.
   */
  accountId: string | undefined;
  setAccountId: (id: string | undefined) => void;
}

const PortalCtx = createContext<PortalContextValue | null>(null);

async function fetchMe(): Promise<PortalMe | null> {
  try {
    const r = await fetch(`${BASE}/api/me`, { cache: "no-store" });
    return r.ok ? ((await r.json()) as PortalMe) : null;
  } catch {
    return null;
  }
}

const ACCOUNT_KEY = "investor-portal:account";

/**
 * `adminPortal`: the admin console never renders "as" an investor, even while the advisor's view-as cookie is still set
 * (they left the investor portal without "Exit to admin"), so advisor-only widgets keep working there.
 */
export function PortalProvider({ children, initial, adminPortal = false }: { children: ReactNode; initial?: PortalMe | null; adminPortal?: boolean }) {
  const strip = useCallback((m: PortalMe | null | undefined) => (adminPortal && m?.viewAs ? { ...m, viewAs: undefined } : m), [adminPortal]);
  const [me, setMe] = useState<PortalMe | null | undefined>(() => strip(initial));
  const [accountId, setAccountIdState] = useState<string | undefined>(undefined);
  const refresh = useCallback(async () => setMe(strip(await fetchMe())), [strip]);
  useEffect(() => {
    if (initial === undefined) void refresh();
  }, [initial, refresh]);
  const scopeKey = me ? `${ACCOUNT_KEY}:${me.user}:${me.viewAs?.investorId ?? me.investorId ?? ""}` : null;
  useEffect(() => {
    if (!scopeKey) return;
    try {
      setAccountIdState(localStorage.getItem(scopeKey) || undefined);
    } catch {}
  }, [scopeKey]);
  const setAccountId = useCallback(
    (id: string | undefined) => {
      setAccountIdState(id);
      try {
        if (scopeKey) {
          if (id) localStorage.setItem(scopeKey, id);
          else localStorage.removeItem(scopeKey);
        }
      } catch {}
    },
    [scopeKey],
  );
  const value = useMemo<PortalContextValue>(() => {
    const isAdmin = me?.role === "admin";
    const investorId = me ? (isAdmin ? me.viewAs?.investorId : me.investorId) : undefined;
    const investorName = me ? (isAdmin ? me.viewAs?.name : (me.investorName ?? me.name)) : undefined;
    return {
      me,
      loading: me === undefined,
      isAdmin,
      isImpersonating: Boolean(isAdmin && me?.viewAs),
      investorId,
      investorName,
      refresh,
      viewAs: async (id: string) => {
        const r = await fetch(`${BASE}/api/view-as`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ investorId: id }) });
        if (!r.ok) return { error: ((await r.json().catch(() => ({}))) as { error?: string }).error ?? r.statusText };
        window.location.href = `${BASE}/`;
        return {};
      },
      stopViewAs: async () => {
        // Back to the investor's admin page (where "Enter investor portal" usually starts), not the dashboard.
        const id = me?.viewAs?.investorId;
        await fetch(`${BASE}/api/view-as`, { method: "DELETE" });
        window.location.href = id ? `${BASE}/admin/investors/${id}` : `${BASE}/admin`;
      },
      accountId,
      setAccountId,
    };
  }, [me, refresh, accountId, setAccountId]);
  return <PortalCtx.Provider value={value}>{children}</PortalCtx.Provider>;
}

/** Who is signed in and which investor the investor portal shows. Works inside both shells. */
export function usePortalContext(): PortalContextValue {
  const v = useContext(PortalCtx);
  if (!v) throw new Error("usePortalContext must be used inside <PortalProvider> (the investor and admin layouts provide it)");
  return v;
}

export async function signOut() {
  await fetch(`${BASE}/api/logout`, { method: "POST" });
  window.location.href = `${BASE}/login`;
}

// ---------- Copilot page context ----------

const CopilotCtx = createContext<{ context: CopilotPageContext; setContext: (c: CopilotPageContext | null) => void } | null>(null);

/**
 * Pages declare what is on screen so "explain this" works:
 *   useCopilotContext({ holdingId: h.id, label: `Holding: ${h.name}` });
 * The context is cleared when the page unmounts. The path is added automatically.
 */
export function useCopilotContext(ctx: CopilotPageContext | null) {
  const c = useContext(CopilotCtx);
  const key = JSON.stringify(ctx);
  useEffect(() => {
    if (!c) return;
    c.setContext(ctx);
    return () => c.setContext(null);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
}

const newChatId = () => `chat_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/**
 * The floating Copilot button (bottom right) and its slide-over chat. Persona follows the role:
 * investors get "Ask Nordhavn AI" (Investor Copilot), admins get Advisor Copilot. Wrap the shell's content in it.
 * `fullPageHref` is the full-page chat for the open conversation, with `{chatId}` where its id goes
 * ("/admin/copilot/{chatId}", "/assistant?c={chatId}"), so "Open full page" continues the same chat.
 */
export function CopilotLauncher({ children, fullPageHref }: { children: ReactNode; fullPageHref: string }) {
  const { me, investorId } = usePortalContext();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [chatId, setChatId] = useState(newChatId);
  const [pageCtx, setPageCtx] = useState<CopilotPageContext | null>(null);
  // Area D: "Ask AI" / "Explain" buttons open the slide-over pre-filled (window event "ip:copilot-open", see components/ai).
  const [askCtx, setAskCtx] = useState<CopilotPageContext | null>(null);
  const [askPrompt, setAskPrompt] = useState<string | undefined>(undefined);
  useEffect(() => {
    const onOpen = (e: Event) => {
      const d = ((e as CustomEvent).detail ?? {}) as { prompt?: string; context?: CopilotPageContext };
      setAskCtx(d.context ?? null);
      setAskPrompt(d.prompt);
      setChatId(newChatId());
      setOpen(true);
    };
    window.addEventListener("ip:copilot-open", onOpen);
    return () => window.removeEventListener("ip:copilot-open", onOpen);
  }, []);
  const persona = me?.role === "admin" ? "advisor" : "investor";
  const context = useMemo<CopilotPageContext>(() => ({ path: pathname, ...(investorId && !pageCtx?.investorId && !askCtx?.investorId ? { investorId } : {}), ...(pageCtx ?? {}), ...(askCtx ?? {}) }), [pathname, investorId, pageCtx, askCtx]);
  const ctxValue = useMemo(() => ({ context, setContext: setPageCtx }), [context]);
  const hideButton = pathname === "/assistant" || pathname.startsWith("/admin/copilot");
  return (
    <CopilotCtx.Provider value={ctxValue}>
      {children}
      {!open && !hideButton && me && (
        <button
          onClick={() => setOpen(true)}
          className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-full bg-accent px-4 py-2.5 text-sm font-medium text-white shadow-lg hover:opacity-95"
          aria-label={persona === "advisor" ? "Open Advisor Copilot" : "Ask Nordhavn AI"}
        >
          <Sparkles size={16} /> {persona === "advisor" ? "Copilot" : "Ask Nordhavn AI"}
        </button>
      )}
      {open && (
        <div className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[480px] flex-col border-l border-line bg-white shadow-2xl">
          <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
            <Sparkles size={16} className="text-accent" />
            <span className="flex-1 text-sm font-medium text-ink">{persona === "advisor" ? "Advisor Copilot" : "Ask Nordhavn AI"}</span>
            <button onClick={() => { setAskCtx(null); setAskPrompt(undefined); setChatId(newChatId()); }} className="rounded px-2 py-1 text-xs text-muted hover:bg-subtle hover:text-ink">
              New chat
            </button>
            <Link href={fullPageHref.replace("{chatId}", chatId)} onClick={() => setOpen(false)} className="rounded p-1.5 text-muted hover:bg-subtle hover:text-ink" title="Open full page">
              <Maximize2 size={14} />
            </Link>
            <button onClick={() => { setOpen(false); setAskPrompt(undefined); }} className="rounded p-1.5 text-muted hover:bg-subtle hover:text-ink" aria-label="Close">
              <X size={16} />
            </button>
          </div>
          <div className="min-h-0 flex-1">
            <CopilotChat key={chatId} chatId={chatId} initialMessages={[] as UIMessage[]} initialPrompt={askPrompt} context={context} persona={persona} compact />
          </div>
        </div>
      )}
    </CopilotCtx.Provider>
  );
}

/** The current Copilot page context (for full-page chat views that want to pass it on). */
export function useCurrentCopilotContext(): CopilotPageContext | undefined {
  return useContext(CopilotCtx)?.context;
}

// ---------- placeholders ----------

const AREA_NAMES: Record<string, string> = {
  A: "Area A — Investor portal",
  B: "Area B — Onboarding & KYC",
  C: "Area C — Admin portal",
  D: "Area D — AI agents, copilots & inline AI",
};

/** What a route renders until its owning area builds it. */
export function PlaceholderPage({ title, area, route, description, tools }: { title: string; area: "A" | "B" | "C" | "D"; route: string; description: string; tools?: string[] }) {
  return (
    <Page>
      <PageHeader title={title} subtitle={description} />
      <Card className="px-5 py-4">
        <p className="text-sm text-ink">
          <span className="font-medium">Placeholder.</span> Owned by <span className="font-medium">{AREA_NAMES[area]}</span> (route <code className="rounded bg-subtle px-1 py-0.5 text-[12px]">{route}</code>). See docs/FOUNDATION.md.
        </p>
        {tools?.length ? (
          <p className="mt-2 text-[13px] text-muted">
            Tools: {tools.map((t) => (
              <code key={t} className="mr-1.5 rounded bg-subtle px-1 py-0.5 text-[12px]">
                {t}
              </code>
            ))}
          </p>
        ) : null}
      </Card>
    </Page>
  );
}

export function FullPageSpinner() {
  return (
    <div className={cn("flex min-h-[40vh] items-center justify-center")}>
      <Spinner />
    </div>
  );
}
