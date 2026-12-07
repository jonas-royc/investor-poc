"use client";

import { useMemo, useState } from "react";
import { AiConversationList } from "@/components/AiCallLog";
import { Segmented, Select, Tabs } from "@/components/ops";
import { RunList } from "@/components/RunList";
import { Page, PageHeader, useMe, usePolling } from "@/components/ui";
import type { AgentDefinition, AiConversationMeta, RunSummary } from "@/lib/types";
import { BASE } from "@/lib/base";

type Tab = "runs" | "chat" | "document" | "other";
type Filter = "all" | "running" | "automation" | "approvals" | "failed";

export default function RunsPage() {
  const [tab, setTab] = useState<Tab>("runs");
  const [filter, setFilter] = useState<Filter>("all");
  const [agentId, setAgentId] = useState("");
  const me = useMe();
  const { data } = usePolling<RunSummary[]>(`${BASE}/api/runs?limit=200`, { interval: 2500 });
  const { data: agents } = usePolling<AgentDefinition[]>(`${BASE}/api/agents`, { interval: 0 });
  // The AI log of conversations that are not agent runs (agent runs show theirs on the run page).
  const { data: logs } = usePolling<AiConversationMeta[]>(`${BASE}/api/ai-log?kinds=chat,document,other`, { interval: tab === "runs" ? 30_000 : 5000 });
  const of = (kind: AiConversationMeta["kind"]) => logs?.filter((c) => c.kind === kind);
  const runs = useMemo(
    () =>
      data?.filter(
        (r) =>
          (!agentId || r.agentId === agentId) &&
          (filter === "all" ||
            (filter === "running" && r.status === "running") ||
            (filter === "automation" && r.source === "automation") ||
            (filter === "approvals" && (r.approvalsRequested ?? 0) > 0) ||
            (filter === "failed" && (r.status === "failed" || r.status === "interrupted"))),
      ),
    [data, filter, agentId],
  );
  const count = (f: Filter) => data?.filter((r) => (f === "running" ? r.status === "running" : f === "automation" ? r.source === "automation" : f === "approvals" ? (r.approvalsRequested ?? 0) > 0 : r.status === "failed" || r.status === "interrupted")).length ?? 0;
  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: "runs", label: "Agent runs", count: data?.length },
    { key: "chat", label: "Copilot chats", count: of("chat")?.length },
    { key: "document", label: "Document reads", count: of("document")?.length },
  ];
  if (of("other")?.length) tabs.push({ key: "other", label: "Other AI calls", count: of("other")?.length });
  return (
    <Page>
      <PageHeader
        title="Agent runs"
        subtitle="Every agent run — started by advisors, by events (documents uploaded, onboarding submitted, messages received, documents published, invites accepted), by inline AI buttons, the Copilot or API clients — with live tool calls over MCP. Every model call is logged with its full request and response: open a run and expand AI conversation, or see the Copilot and document-read calls in their tabs."
      />
      <Tabs className="mt-6" tabs={tabs} value={tab} onChange={setTab} />
      <div className="mt-4">
        {tab === "runs" ? (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <Segmented
                value={filter}
                onChange={setFilter}
                options={[
                  { value: "all", label: "All" },
                  { value: "running", label: `Running${count("running") ? ` · ${count("running")}` : ""}` },
                  { value: "automation", label: `Automations${count("automation") ? ` · ${count("automation")}` : ""}` },
                  { value: "approvals", label: `Requested approvals${count("approvals") ? ` · ${count("approvals")}` : ""}` },
                  { value: "failed", label: `Failed${count("failed") ? ` · ${count("failed")}` : ""}` },
                ]}
              />
              <Select value={agentId} onChange={(e) => setAgentId(e.target.value)} className="h-8 w-56 text-[13px]">
                <option value="">All agents</option>
                {(agents ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </div>
            <RunList runs={runs} emptyText={filter === "all" && !agentId ? "No runs yet. Give an agent a task in Agents, or use an AI button on an investor or account page." : "No runs match this filter."} />
          </>
        ) : (
          <AiConversationList
            conversations={of(tab)}
            empty={tab === "chat" ? "No Copilot conversations logged yet." : tab === "document" ? "No document reads logged yet." : "No other AI calls logged."}
            linkFor={(c) => (c.kind === "chat" && me && c.id.startsWith(`${me}__`) ? `/admin/copilot/${c.id.slice(me.length + 2)}` : undefined)}
          />
        )}
      </div>
    </Page>
  );
}
