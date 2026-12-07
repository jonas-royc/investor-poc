"use client";

import type { UIMessage } from "ai";
import { MessageSquare, Plus, Sparkles, Trash2 } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { CopilotChat } from "@/components/CopilotChat";
import { usePortalContext } from "@/components/portal";
import { Button, Spinner, cn, relativeTime, usePolling } from "@/components/ui";
import { BASE } from "@/lib/base";

// The Investor Copilot full page (Area D). Chat history on the left (per signed-in user), ?c=<chatId> opens a chat and
// ?q=<prompt> starts a new one with that question. Admins viewing as an investor get the Advisor Copilot (the server
// picks the persona from the role) with the investor as context.
const newId = () => `chat_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const INVESTOR_SUGGESTIONS: [string, string][] = [
  ["How is my portfolio doing?", "Give me a short overview of my portfolio: value, commitments, unfunded and anything coming up."],
  ["Upcoming capital calls", "Do I have any capital calls or distributions coming up? When and how much?"],
  ["What do I still need to do?", "Is anything waiting for me — onboarding steps, documents to sign, confirmations?"],
  ["Explain my latest document", "Explain the most recent document published to me in plain language."],
];

function AssistantInner() {
  const { isAdmin, investorId, investorName } = usePortalContext();
  const params = useSearchParams();
  const router = useRouter();
  const q = params.get("q") ?? undefined;
  const [chatId, setChatId] = useState(() => params.get("c") ?? newId());
  const [messages, setMessages] = useState<UIMessage[] | null>(null);
  const { data: chats, refresh } = usePolling<{ id: string; title?: string; updatedAt: string }[]>(`${BASE}/api/chats`, { interval: 10000 });

  useEffect(() => {
    let cancelled = false;
    setMessages(null);
    fetch(`${BASE}/api/chats/${chatId}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((c) => !cancelled && setMessages(c.messages ?? []))
      .catch(() => !cancelled && setMessages([]));
    return () => {
      cancelled = true;
    };
  }, [chatId]);

  const open = (id: string) => {
    setChatId(id);
    router.replace(`/assistant?c=${id}`);
  };
  const fresh = () => {
    setChatId(newId());
    router.replace("/assistant");
  };
  const remove = async (id: string) => {
    await fetch(`${BASE}/api/chats/${id}`, { method: "DELETE" });
    refresh();
    if (id === chatId) fresh();
  };

  return (
    <div className="flex h-[calc(100dvh-var(--shell-top,0px))]">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-line bg-white lg:flex">
        <div className="border-b border-line p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-ink">
            <Sparkles size={15} className="text-accent" /> {isAdmin ? "Advisor Copilot" : "Your assistant"}
          </p>
          <p className="mt-1 text-[12px] leading-snug text-muted">
            {isAdmin ? `Viewing as ${investorName ?? "investor"} — answers use their data as context.` : "Answers about your own portfolio, documents and onboarding. Not investment advice."}
          </p>
          <Button variant="primary" size="sm" className="mt-3 w-full" onClick={fresh}>
            <Plus size={15} /> New chat
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {chats && chats.length === 0 && <p className="px-2.5 py-3 text-[12px] text-faint">Your conversations will appear here.</p>}
          {(chats ?? []).map((c) => (
            <div key={c.id} className={cn("group flex items-center rounded-lg", c.id === chatId ? "bg-active" : "hover:bg-hover")}>
              <button onClick={() => open(c.id)} className="min-w-0 flex-1 px-2.5 py-2 text-left">
                <p className="flex items-center gap-1.5 truncate text-[13px] text-ink">
                  <MessageSquare size={12} className="shrink-0 text-faint" /> <span className="truncate">{c.title ?? "Untitled"}</span>
                </p>
                <p className="pl-[18px] text-[11px] text-faint">{relativeTime(c.updatedAt)}</p>
              </button>
              <button onClick={() => remove(c.id)} className="mr-1 hidden h-7 w-7 items-center justify-center rounded-md text-faint hover:text-danger group-hover:inline-flex" title="Delete chat">
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        {messages ? (
          <CopilotChat
            key={chatId}
            chatId={chatId}
            initialMessages={messages}
            initialPrompt={messages.length ? undefined : q}
            onFirstMessage={() => {
              router.replace(`/assistant?c=${chatId}`);
              setTimeout(refresh, 4000);
            }}
            persona={isAdmin ? "advisor" : "investor"}
            context={{ path: "/assistant", investorId }}
            suggestions={isAdmin ? undefined : INVESTOR_SUGGESTIONS}
          />
        ) : (
          <Spinner className="h-full" />
        )}
      </div>
    </div>
  );
}

export default function AssistantPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <AssistantInner />
    </Suspense>
  );
}
