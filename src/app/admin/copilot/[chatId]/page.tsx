"use client";

import type { UIMessage } from "ai";
import { MessageSquare, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, use, useEffect, useState } from "react";
import { CopilotChat } from "@/components/CopilotChat";
import { LinkButton, Spinner, cn, relativeTime, usePolling } from "@/components/ui";
import { BASE } from "@/lib/base";

function ChatPage({ chatId }: { chatId: string }) {
  const q = useSearchParams().get("q") ?? undefined;
  const router = useRouter();
  const [messages, setMessages] = useState<UIMessage[] | null>(null);
  const { data: chats, refresh } = usePolling<{ id: string; title?: string; updatedAt: string }[]>(`${BASE}/api/chats`, { interval: 8000 });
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

  const remove = async (id: string) => {
    await fetch(`${BASE}/api/chats/${id}`, { method: "DELETE" });
    refresh();
    if (id === chatId) router.push("/admin/copilot");
  };

  return (
    <div className="flex h-screen">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-line lg:flex">
        <div className="p-3">
          <LinkButton href="/admin/copilot" variant="primary" size="sm" className="w-full">
            <Plus size={16} /> New chat
          </LinkButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {(chats ?? []).map((c) => (
            <div key={c.id} className={cn("group flex items-center rounded-lg", c.id === chatId ? "bg-active" : "hover:bg-hover")}>
              <Link href={`/admin/copilot/${c.id}`} className="min-w-0 flex-1 px-2.5 py-2">
                <p className="flex items-center gap-1.5 truncate text-[13px] text-ink">
                  <MessageSquare size={12} className="shrink-0 text-faint" /> <span className="truncate">{c.title ?? "Untitled"}</span>
                </p>
                <p className="pl-[18px] text-[11px] text-faint">{relativeTime(c.updatedAt)}</p>
              </Link>
              <button onClick={() => remove(c.id)} className="mr-1 hidden h-7 w-7 items-center justify-center rounded-md text-faint hover:text-danger group-hover:inline-flex" title="Delete chat">
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        {messages ? <CopilotChat key={chatId} chatId={chatId} initialMessages={messages} initialPrompt={messages.length ? undefined : q} onFirstMessage={() => setTimeout(refresh, 4000)} /> : <Spinner className="h-full" />}
      </div>
    </div>
  );
}

export default function Page({ params }: { params: Promise<{ chatId: string }> }) {
  const { chatId } = use(params);
  return (
    <Suspense fallback={<Spinner />}>
      <ChatPage chatId={chatId} />
    </Suspense>
  );
}
