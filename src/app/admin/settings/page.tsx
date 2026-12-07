"use client";

import { Check, Copy, KeyRound, Plug, Trash2 } from "lucide-react";
import { Suspense, useEffect, useState } from "react";
import { Alert, DataTable, Input, Pill, Segmented, Tabs, useTab } from "@/components/ops";
import { Button, Card, Page, PageHeader, SectionTitle, Spinner, cn, relativeTime, usePolling } from "@/components/ui";
import type { ApiKey, Settings } from "@/lib/portal/types";
import { BASE } from "@/lib/base";
import { GpSimulator } from "@/components/admin/GpSimulator"; // Area C
import { UsersList } from "@/components/admin/UsersList"; // Area C

interface ToolInfo {
  name: string;
  title: string;
  category: string;
  description: string;
  effect: "read" | "draft" | "commit";
  audience: string;
  policy: "auto" | "approval";
  fourEyes: boolean;
  defaultPolicy?: "auto" | "approval";
}

function SettingsPage() {
  const [tab, setTab] = useTab<"mcp" | "approvals" | "automations" | "tools" | "demo" | "gp" | "users">("mcp");
  return (
    <Page wide>
      <PageHeader title="Settings & MCP" subtitle="Connect external agents over MCP, set which actions need a second person (maker-checker for agents, four-eyes for people), control automations and reset the demo." />
      <Tabs
        className="mt-6"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "mcp", label: "MCP access" },
          { key: "approvals", label: "Approval policy" },
          { key: "automations", label: "Automations" },
          { key: "tools", label: "Tool catalog" },
          { key: "gp", label: "GP simulator" },
          { key: "users", label: "Users" },
          { key: "demo", label: "Demo data" },
        ]}
      />
      <div className="mt-6">
        {tab === "mcp" && <McpAccess />}
        {tab === "approvals" && <ApprovalPolicy />}
        {tab === "automations" && <Automations />}
        {tab === "tools" && <ToolCatalog />}
        {tab === "demo" && <DemoData />}
        {tab === "gp" && <GpSimulator />}
        {tab === "users" && <UsersList />}
      </div>
    </Page>
  );
}

function CopyBox({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-lg border border-line bg-subtle p-3 pr-12 font-mono text-[12px] text-ink-soft">{text}</pre>
      <button
        onClick={() => {
          navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
        className="absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-white hover:text-ink"
        title="Copy"
      >
        {copied ? <Check size={13} /> : <Copy size={13} />}
      </button>
    </div>
  );
}

/** A one-time secret: white box (so the selection highlight is visible), click selects all, plus a copy button. */
function SecretBox({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable (e.g. insecure context): the text is still selectable.
    }
  };
  return (
    <div className="mt-2 flex items-center gap-2 rounded-lg border border-accent-line bg-white py-1.5 pl-3 pr-1.5">
      <code className="min-w-0 flex-1 cursor-text select-all break-all font-mono text-[12px] text-ink selection:bg-accent selection:text-white">{value}</code>
      <button
        onClick={copy}
        title={copied ? "Copied" : "Copy to clipboard"}
        aria-label="Copy API key to clipboard"
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium text-accent hover:bg-accent-soft"
      >
        {copied ? <Check size={14} /> : <Copy size={14} />}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

function McpAccess() {
  const { data: keys, refresh } = usePolling<Omit<ApiKey, "hash">[]>(`${BASE}/api/keys`, { interval: 0 });
  const [name, setName] = useState("Claude Code");
  const [secret, setSecret] = useState<string | null>(null);
  const [origin, setOrigin] = useState("http://localhost:3000");
  useEffect(() => setOrigin(window.location.origin), []);
  const url = `${origin}${BASE}/api/mcp`;
  const create = async () => {
    const res = await fetch(`${BASE}/api/keys`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) });
    const json = await res.json();
    setSecret(json.secret);
    refresh();
  };
  const revoke = async (id: string) => {
    await fetch(`${BASE}/api/keys?id=${id}`, { method: "DELETE" });
    refresh();
  };
  const token = secret ?? "<API key>";
  return (
    <div className="grid gap-5 lg:grid-cols-5">
      <div className="space-y-5 lg:col-span-3">
        <Card className="p-5">
          <SectionTitle>
            <Plug size={15} className="text-accent" /> Nordhavn Investor Portal MCP server
          </SectionTitle>
          <p className="text-[13px] leading-relaxed text-muted">
            Every capability of the portal — investors, accounts and onboarding (KYC), opportunities, subscriptions, holdings and capital activity, documents, messages, invites, proposals and communications — is exposed as MCP tools over Streamable HTTP. A key acts with its owner's role: an investor's key only sees that investor's data. The in-app agents use exactly this server. External agents (Claude Code, Claude Desktop, your own agent platform) can connect with an API key and act as an "API client": their commit actions follow the approval policy.
          </p>
          <p className="mb-1 mt-4 text-[12px] font-medium text-ink-soft">Endpoint</p>
          <CopyBox text={url} />
          <p className="mb-1 mt-4 text-[12px] font-medium text-ink-soft">Claude Code</p>
          <CopyBox text={`claude mcp add --transport http investor-portal ${url} --header "Authorization: Bearer ${token}"`} />
          <p className="mb-1 mt-4 text-[12px] font-medium text-ink-soft">JSON config (Claude Desktop, other MCP clients)</p>
          <CopyBox text={JSON.stringify({ mcpServers: { "investor-portal": { type: "http", url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2)} />
        </Card>
      </div>
      <div className="space-y-5 lg:col-span-2">
        <Card className="p-5">
          <SectionTitle>
            <KeyRound size={15} className="text-accent" /> API keys
          </SectionTitle>
          <div className="flex gap-2">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Key name" />
            <Button variant="primary" onClick={create}>
              Create
            </Button>
          </div>
          {secret && (
            <Alert tone="green" className="mt-3">
              <p className="font-medium">Copy this key now — it is shown only once.</p>
              <SecretBox value={secret} />
            </Alert>
          )}
          <div className="mt-4 space-y-2">
            {(keys ?? []).length === 0 && <p className="text-[13px] text-muted">No API keys yet.</p>}
            {(keys ?? []).map((k) => (
              <div key={k.id} className="flex items-center justify-between rounded-lg border border-line px-3 py-2">
                <div>
                  <p className="text-[13px] font-medium text-ink">{k.name}</p>
                  <p className="font-mono text-[11px] text-muted">
                    {k.prefix}… · {k.owner} · {k.lastUsedAt ? `used ${relativeTime(k.lastUsedAt)}` : "never used"}
                  </p>
                </div>
                <button onClick={() => revoke(k.id)} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-faint hover:bg-danger-soft hover:text-danger" title="Revoke">
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}

function ApprovalPolicy() {
  const { data: tools, refresh } = usePolling<ToolInfo[]>(`${BASE}/api/tools`, { interval: 0 });
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const patch = async (body: Partial<Settings>) => {
    setError(null);
    const res = await fetch(`${BASE}/api/settings`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) setError((await res.json()).error);
    refresh();
  };
  const commit = (tools ?? []).filter((t) => t.effect === "commit" && t.audience !== "user");
  const rows = commit.filter((t) => !q || `${t.name} ${t.title} ${t.category}`.toLowerCase().includes(q.toLowerCase()));
  const auto = commit.filter((t) => t.policy === "auto").length;
  const fourEyes = commit.filter((t) => t.fourEyes).length;
  return (
    <>
      <p className="mb-4 max-w-3xl text-[13px] text-muted">
        Commit actions have an external or irreversible effect: sending invites, proposals, communications and messages, signing and submitting subscriptions and redemptions, submitting onboarding, requesting KYC changes. When the Investor Copilot (or an agent run for an investor) calls one, it becomes a confirmation card for the investor instead. When an AI agent or API client calls one set to <b>Requires approval</b>, it becomes an approval request instead (maker-checker). People act directly unless <b>Four-eyes</b> is on for that action: then their request also waits for a second person, and nobody can approve their own request. Read and draft actions never need approval. Every change here is recorded on the audit log.
      </p>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search actions…" className="max-w-sm" />
        {tools && (
          <span className="text-[12px] text-muted">
            {commit.length} commit actions · {commit.length - auto} require approval for agents · {fourEyes} with four-eyes for people
          </span>
        )}
      </div>
      {error && <Alert className="mb-3">{error}</Alert>}
      <DataTable
        rows={tools ? rows : undefined}
        rowKey={(r) => r.name}
        empty="No commit actions match your search."
        columns={[
          { key: "n", header: "Action", cell: (r) => (<div><p className="font-medium text-ink">{r.title}</p><p className="font-mono text-[11px] text-muted">{r.name}</p></div>), sortValue: (r) => r.title.toLowerCase() },
          { key: "c", header: "Area", cell: (r) => <span className="whitespace-nowrap text-ink-soft">{r.category}</span> },
          { key: "d", header: "What it does", cell: (r) => <span className="line-clamp-2 text-[12px] text-muted" title={r.description}>{r.description}</span>, sortable: false },
          {
            key: "p",
            header: "AI agents & API clients",
            align: "right",
            cell: (r) => (
              <Segmented
                value={r.policy}
                onChange={(v) => patch({ approvalPolicy: { [r.name]: v } })}
                options={[
                  { value: "approval", label: "Requires approval" },
                  { value: "auto", label: "Auto" },
                ]}
              />
            ),
            sortValue: (r) => r.policy,
          },
          {
            key: "f",
            header: "Four-eyes for people",
            align: "center",
            cell: (r) => (
              <button
                onClick={() => patch({ fourEyesForPeople: { [r.name]: !r.fourEyes } })}
                className={cn("relative inline-block h-6 w-11 shrink-0 rounded-full align-middle transition-colors", r.fourEyes ? "bg-accent" : "bg-line-strong")}
                aria-label={`Four-eyes for ${r.title}`}
                title={r.fourEyes ? "On: a person's own action waits for a second person" : "Off: people act directly"}
              >
                <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all", r.fourEyes ? "left-[22px]" : "left-0.5")} />
              </button>
            ),
            sortValue: (r) => (r.fourEyes ? 1 : 0),
          },
        ]}
      />
    </>
  );
}

function Automations() {
  const { data, setData } = usePolling<Settings>(`${BASE}/api/settings`, { interval: 0 });
  if (!data) return <Spinner />;
  const toggle = async (key: keyof Settings["automations"]) => {
    const res = await fetch(`${BASE}/api/settings`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ automations: { [key]: !data.automations[key] } }) });
    if (res.ok) setData(await res.json());
  };
  const items: { key: keyof Settings["automations"]; title: string; text: string }[] = [
    { key: "prefillOnUpload", title: "Prefill onboarding from uploaded documents", text: "When an investor uploads passport, proof of address or company documents for prefill, the Onboarding Prefill agent reads them with citations and suggests answers for the onboarding steps." },
    { key: "precheckOnSubmit", title: "KYC pre-check on submission", text: "When an onboarding is submitted, the KYC Pre-check agent writes a brief for the advisor: completeness, consistency, expiry dates, UBO percentages, PEP and simulated sanctions screening." },
    { key: "explainNewDocuments", title: "Explain new documents", text: "When a capital call notice, distribution notice or quarterly report is published, the Document Explainer writes a plain-language summary for the investor." },
    { key: "triageInbox", title: "Triage incoming messages", text: "When an investor sends a message, Inbox Triage classifies it (intent, priority), suggests actions and drafts a reply for the advisor." },
  ];
  return (
    <div className="max-w-3xl space-y-3">
      {items.map((i) => (
        <Card key={i.key} className="flex items-start gap-4 px-5 py-4">
          <div className="min-w-0 flex-1">
            <p className="font-medium text-ink">{i.title}</p>
            <p className="mt-0.5 text-[13px] text-muted">{i.text}</p>
          </div>
          <button onClick={() => toggle(i.key)} className={cn("relative mt-1 h-6 w-11 shrink-0 rounded-full transition-colors", data.automations[i.key] ? "bg-accent" : "bg-line-strong")} aria-label={i.title}>
            <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all", data.automations[i.key] ? "left-[22px]" : "left-0.5")} />
          </button>
        </Card>
      ))}
    </div>
  );
}

function DemoData() {
  const [log, setLog] = useState<string[]>([]);
  const [keepAgents, setKeepAgents] = useState(true);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = (m: string) => setLog((l) => [`${new Date().toLocaleTimeString()} — ${m}`, ...l].slice(0, 10));
  const reset = async () => {
    if (!confirm) {
      setConfirm(true);
      setTimeout(() => setConfirm(false), 5000);
      return;
    }
    setConfirm(false);
    setBusy(true);
    setError(null);
    const res = await fetch(`${BASE}/api/demo`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "reset", keepAgents }) });
    const json = await res.json();
    setBusy(false);
    if (res.ok) add(json.summary);
    else setError(json.error);
  };
  return (
    <div className="grid max-w-5xl gap-4 lg:grid-cols-2">
      <Card className="p-5">
        <SectionTitle>Reset to starting state</SectionTitle>
        <p className="text-[13px] leading-relaxed text-muted">
          Rebuilds the original demo exactly as delivered: about 45 investors and 50 accounts across every onboarding state, 8 opportunities, holdings with capital calls and distributions, generated notices and reports, invites, messages, proposals and notifications. Clears agent runs, approvals and the audit log. Logins are kept.
        </p>
        <p className="mt-2 text-[13px] text-ink-soft">Kept: user accounts, API keys, settings and approval policies, Copilot chats.</p>
        <label className="mt-3 flex items-center gap-2 text-[13px] text-ink-soft">
          <input type="checkbox" checked={keepAgents} onChange={(e) => setKeepAgents(e.target.checked)} />
          Keep my agent configuration changes
        </label>
        <div className="mt-4 flex items-center gap-3">
          <Button variant="danger" onClick={reset} busy={busy}>
            {confirm ? "Click again to reset everything" : "Reset demo data"}
          </Button>
        </div>
        {error && <Alert className="mt-3">{error}</Alert>}
      </Card>
      {log.length > 0 && (
        <Card className="p-5 lg:col-span-2">
          <SectionTitle>Activity</SectionTitle>
          <ul className="space-y-1 text-[13px] text-ink-soft">
            {log.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function ToolCatalog() {
  const { data } = usePolling<ToolInfo[]>(`${BASE}/api/tools`, { interval: 0 });
  const [q, setQ] = useState("");
  const rows = (data ?? []).filter((t) => !q || `${t.name} ${t.title} ${t.description} ${t.category}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <div className="mb-3 flex items-center gap-3">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tools…" className="max-w-sm" />
        {data && <span className="text-[12px] text-muted">{data.filter((t) => t.audience !== "user").length} tools exposed over MCP · {data.filter((t) => t.audience === "user").length} human-only</span>}
      </div>
      <DataTable
        dense
        rows={data ? rows : undefined}
        rowKey={(r) => r.name}
        columns={[
          { key: "n", header: "Tool", cell: (r) => <span className="font-mono text-[12px] text-ink">{r.name}</span> },
          { key: "c", header: "Area", cell: (r) => <span className="whitespace-nowrap text-ink-soft">{r.category}</span> },
          { key: "e", header: "Effect", cell: (r) => <Pill tone={r.effect === "commit" ? "amber" : r.effect === "draft" ? "blue" : "gray"}>{r.effect}</Pill> },
          { key: "a", header: "Access", cell: (r) => (r.audience === "user" ? <Pill tone="red">human only</Pill> : <Pill tone="green">MCP + UI</Pill>) },
          { key: "d", header: "Description", cell: (r) => <span className="text-[12px] text-muted">{r.description}</span> },
        ]}
      />
    </>
  );
}

export default function Page_() {
  return (
    <Suspense fallback={<Spinner />}>
      <SettingsPage />
    </Suspense>
  );
}
