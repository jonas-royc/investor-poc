"use client";

import { Code2, MessageSquare, Plug, Zap } from "lucide-react";
import Link from "next/link";
import { Pill } from "@/components/ops";
import { AgentAvatar, Card, LinkButton, LiveDot, Page, PageHeader, SectionTitle, relativeTime, usePolling } from "@/components/ui";
import type { AgentDefinition, RunSummary } from "@/lib/types";
import { BASE } from "@/lib/base";

const EVENT_LABEL: Record<string, string> = {
  prefill_documents_uploaded: "KYC documents uploaded",
  onboarding_submitted: "Onboarding submitted",
  document_published: "Document published",
  message_received: "Investor message received",
  invite_accepted: "Invite accepted",
  subscription_submitted: "Subscription submitted",
};
const triggerLabel = (t: AgentDefinition["trigger"]) => (t.kind === "event" && t.event ? `Auto: ${EVENT_LABEL[t.event] ?? t.event}` : "On demand");

/** Topic groups for the catalogue (agents not listed fall into "Other"). */
const GROUPS: { title: string; hint: string; ids: string[] }[] = [
  { title: "Onboarding & KYC", hint: "Prefill from documents, pre-check before the GP, chase what's stuck", ids: ["onboarding-prefill", "kyc-precheck", "onboarding-chaser"] },
  { title: "Client work", hint: "Reviews, suitability matching, inbox, briefings", ids: ["client-review", "opportunity-matcher", "inbox-triage", "advisor-briefing", "investor-snapshot", "subscription-check"] },
  { title: "Capital activity & communications", hint: "Liquidity watch, invites, bulk communications", ids: ["liquidity-watch", "invite-assistant", "investor-communications"] },
  { title: "Investor-facing", hint: "Written for investors, shown in their portal", ids: ["document-explainer", "portfolio-insight"] },
  { title: "Analysis", hint: "Python sandbox with portal datasets", ids: ["portfolio-analyst"] },
];

function AgentCard({ a, running, lastRun }: { a: AgentDefinition; running: boolean; lastRun?: RunSummary }) {
  return (
    <Link href={`/admin/agents/${a.id}`} className="group flex flex-col rounded-lg border border-line bg-white p-5 transition-colors hover:border-line-strong hover:bg-subtle/50">
      <div className="flex items-center gap-3">
        <AgentAvatar icon={a.icon} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium text-ink">{a.name}</p>
          <p className="text-[12px] text-muted">
            v{a.version} · {a.effort} effort{lastRun ? ` · last run ${relativeTime(lastRun.startedAt)}` : ""}
          </p>
        </div>
        {running && <LiveDot />}
        {!a.enabled && <Pill tone="red">disabled</Pill>}
      </div>
      <p className="mt-3 flex-1 text-[13px] leading-relaxed text-muted">{a.description}</p>
      <div className="mt-4 flex flex-wrap gap-1.5 text-[11px]">
        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 ${a.trigger.kind === "event" ? "bg-accent-soft text-accent" : "bg-subtle text-muted"}`}>
          <Zap size={10} /> {triggerLabel(a.trigger)}
        </span>
        <span className="inline-flex items-center gap-1 rounded-full bg-subtle px-2 py-0.5 text-muted">
          <Plug size={10} /> {a.tools.length} MCP tools
        </span>
        {a.codeExecution && (
          <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-accent">
            <Code2 size={10} /> Python sandbox
          </span>
        )}
      </div>
    </Link>
  );
}

export default function AgentsPage() {
  const { data } = usePolling<AgentDefinition[]>(`${BASE}/api/agents`, { interval: 10000 });
  const { data: runs } = usePolling<RunSummary[]>(`${BASE}/api/runs?limit=200`, { interval: 4000 });
  const lastRun = (id: string) => runs?.find((r) => r.agentId === id);
  const running = (id: string) => Boolean(runs?.some((r) => r.agentId === id && r.status === "running"));
  const grouped = new Set(GROUPS.flatMap((g) => g.ids));
  const other = (data ?? []).filter((a) => !grouped.has(a.id));
  const events = (data ?? []).filter((a) => a.trigger.kind === "event");
  const today = runs?.filter((r) => Date.now() - new Date(r.startedAt).getTime() < 86_400_000) ?? [];
  return (
    <Page wide>
      <PageHeader
        title="AI agents"
        subtitle="Specialist agents for the advisor team and investors. Each connects to the Investor Portal MCP server with a least-privilege tool list and the access scope of the person it works for; anything with external or irreversible effect (sending, signing, submitting) waits for approval — or for the investor's confirmation."
        actions={
          <>
            <LinkButton href="/admin/runs" size="sm">
              Runs
            </LinkButton>
            <LinkButton href="/admin/copilot" size="sm" variant="primary">
              <MessageSquare size={14} /> Advisor Copilot
            </LinkButton>
          </>
        }
      />
      <div className="mt-6 grid gap-3 sm:grid-cols-3">
        <Card className="px-4 py-3">
          <p className="text-sm text-gray-600">Agents</p>
          <p className="mt-0.5 text-xl font-bold text-gray-800">{data?.length ?? "—"}</p>
          <p className="text-xs text-gray-600">{data?.filter((a) => a.enabled).length ?? 0} enabled</p>
        </Card>
        <Card className="px-4 py-3">
          <p className="text-sm text-gray-600">Runs in the last 24h</p>
          <p className="mt-0.5 text-xl font-bold text-gray-800">{runs ? today.length : "—"}</p>
          <p className="text-xs text-gray-600">
            {today.filter((r) => r.source === "automation").length} automatic · {today.filter((r) => r.status === "running").length} running
          </p>
        </Card>
        <Card className="px-4 py-3">
          <p className="text-sm text-gray-600">Event triggers</p>
          <div className="mt-1 flex flex-wrap gap-1">
            {events.map((a) => (
              <span key={a.id} className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] text-accent" title={a.name}>
                <Zap size={10} /> {EVENT_LABEL[a.trigger.event ?? ""] ?? a.trigger.event}
              </span>
            ))}
          </div>
          <p className="mt-1 text-xs text-gray-600">
            Switch automations in <Link href="/admin/settings" className="text-accent hover:underline">Settings</Link>
          </p>
        </Card>
      </div>
      {[...GROUPS, { title: "Other", hint: "", ids: other.map((a) => a.id) }].map((g) => {
        const agents = g.ids.map((id) => data?.find((a) => a.id === id)).filter((a): a is AgentDefinition => Boolean(a));
        if (!agents.length) return null;
        return (
          <section key={g.title} className="mt-8">
            <SectionTitle>
              {g.title} {g.hint && <span className="text-[13px] font-normal text-muted">— {g.hint}</span>}
            </SectionTitle>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {agents.map((a) => (
                <AgentCard key={a.id} a={a} running={running(a.id)} lastRun={lastRun(a.id)} />
              ))}
            </div>
          </section>
        );
      })}
    </Page>
  );
}
