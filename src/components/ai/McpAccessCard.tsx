"use client";

import { Check, Copy, KeyRound, Plug, Trash2 } from "lucide-react";
import { useState } from "react";
import { Alert, Field, Input } from "@/components/ops";
import { usePortalContext } from "@/components/portal";
import { Button, Card, EmptyState, relativeTime, usePolling } from "@/components/ui";
import { BASE } from "@/lib/base";

interface KeyRow {
  id: string;
  name: string;
  prefix: string;
  owner: string;
  createdAt: string;
  lastUsedAt?: string;
}

const INVESTOR_TOOLS = ["get_my_context", "search_investment_accounts", "list_investments", "list_investment_documents", "get_document_link", "get_investor_360", "list_transactions", "read_document"];

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted hover:bg-subtle hover:text-ink"
      title="Copy"
    >
      {done ? <Check size={13} className="text-accent" /> : <Copy size={13} />}
    </button>
  );
}

/**
 * "Connect an AI assistant" (SPEC §8.4): an investor creates a personal API key for the portal's MCP server and uses it
 * from Claude (or any MCP client). The key acts with the investor's own scope — only their accounts, investments and
 * documents (like ROYC's royc-mcp). Advisors see their own keys here too (admin scope).
 */
export function McpAccessCard() {
  const { me, isImpersonating } = usePortalContext();
  const { data: keys, refresh, error } = usePolling<KeyRow[]>(`${BASE}/api/keys`, { interval: 0 });
  const [name, setName] = useState("Claude");
  const [busy, setBusy] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const url = typeof window !== "undefined" ? `${window.location.origin}${BASE}/api/mcp` : `${BASE}/api/mcp`;
  const mine = (keys ?? []).filter((k) => k.owner === me?.user);

  const create = async () => {
    setBusy(true);
    setErr(null);
    const r = await fetch(`${BASE}/api/keys`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) });
    const j = (await r.json().catch(() => ({}))) as { secret?: string; error?: string };
    setBusy(false);
    if (!r.ok || !j.secret) return setErr(j.error ?? "Could not create the key");
    setSecret(j.secret);
    refresh();
  };
  const revoke = async (id: string) => {
    await fetch(`${BASE}/api/keys?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    refresh();
  };

  if (isImpersonating)
    return (
      <Card className="px-5 py-4 text-[13px] text-muted">
        <span className="inline-flex items-center gap-1.5 font-medium text-ink">
          <Plug size={14} className="text-accent" /> AI assistant access
        </span>
        <p className="mt-1">Personal API keys can only be created by the investor themselves.</p>
      </Card>
    );

  const config = JSON.stringify({ mcpServers: { "nordhavn-portal": { type: "http", url, headers: { Authorization: `Bearer ${secret ?? "<your key>"}` } } } }, null, 2);
  return (
    <Card className="p-5">
      <div className="flex items-start gap-3">
        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
          <Plug size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-gray-800">Connect your own AI assistant</p>
          <p className="mt-0.5 text-[13px] text-gray-600">
            Use Claude or another MCP-compatible assistant with your portfolio. A personal key gives the assistant read access to <strong>your own</strong> accounts, investments and documents — nothing else. Anything binding it prepares still waits for your confirmation here.
          </p>
        </div>
      </div>

      {secret && (
        <Alert tone="green" className="mt-4">
          <p className="font-medium">Your new key — copy it now, it is shown only once.</p>
          <div className="mt-1.5 flex items-center gap-1 rounded-md bg-white px-2 py-1 font-mono text-[12px] text-ink">
            <span className="min-w-0 flex-1 truncate">{secret}</span>
            <CopyButton text={secret} />
          </div>
        </Alert>
      )}

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <div>
          <p className="mb-2 text-[12px] font-medium text-ink-soft">Your keys</p>
          {error ? (
            <Alert>{error}</Alert>
          ) : !keys ? (
            <div className="h-12 animate-pulse rounded-lg bg-subtle" />
          ) : mine.length === 0 ? (
            <EmptyState icon={KeyRound} title="No keys yet">
              Create one to connect an assistant.
            </EmptyState>
          ) : (
            <div className="divide-y divide-line rounded-lg border border-line">
              {mine.map((k) => (
                <div key={k.id} className="flex items-center gap-3 px-3 py-2 text-[13px]">
                  <KeyRound size={14} className="shrink-0 text-muted" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-ink">{k.name}</p>
                    <p className="text-[11px] text-faint">
                      <span className="font-mono">{k.prefix}…</span> · created {relativeTime(k.createdAt)} · {k.lastUsedAt ? `last used ${relativeTime(k.lastUsedAt)}` : "never used"}
                    </p>
                  </div>
                  <button onClick={() => revoke(k.id)} className="inline-flex h-7 w-7 items-center justify-center rounded-md text-faint hover:bg-red-100 hover:text-danger" title="Revoke">
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="mt-3 flex items-end gap-2">
            <Field label="Key name" className="flex-1">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Claude on my laptop" />
            </Field>
            <Button variant="primary" onClick={create} busy={busy} disabled={!name.trim()}>
              <KeyRound size={14} /> Create key
            </Button>
          </div>
          {err && <p className="mt-1 text-[12px] text-danger">{err}</p>}
        </div>
        <div>
          <p className="mb-2 text-[12px] font-medium text-ink-soft">How to connect</p>
          <div className="flex items-center gap-1 rounded-md border border-line bg-subtle px-2 py-1 font-mono text-[12px] text-ink">
            <span className="min-w-0 flex-1 truncate">{url}</span>
            <CopyButton text={url} />
          </div>
          <div className="relative mt-2">
            <pre className="max-h-48 overflow-auto rounded-md border border-line bg-subtle p-2.5 text-[11px] leading-relaxed text-ink-soft">{config}</pre>
            <span className="absolute right-1 top-1">
              <CopyButton text={config} />
            </span>
          </div>
          <p className="mt-2 text-[12px] text-muted">
            Tools your assistant gets include{" "}
            {INVESTOR_TOOLS.map((t) => (
              <code key={t} className="mr-1 rounded bg-subtle px-1 py-0.5 text-[11px]">
                {t}
              </code>
            ))}
          </p>
        </div>
      </div>
    </Card>
  );
}
