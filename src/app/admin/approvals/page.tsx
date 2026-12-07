"use client";

import { CheckCheck, Eye } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { ApprovalCard, InvestorSelect, Segmented, Select, Tabs, useParam, useTab } from "@/components/ops";
import { EmptyState, Page, PageHeader, Spinner, useMe, useTool } from "@/components/ui";
import type { Approval } from "@/lib/portal/types";

const REQUESTER: Record<string, (a: Approval) => boolean> = {
  all: () => true,
  agent: (a) => a.requestedBy.type === "agent",
  api: (a) => a.requestedBy.type === "api",
  user: (a) => a.requestedBy.type === "user",
};

function Approvals() {
  const me = useMe();
  const [tab, setTab] = useTab<"pending" | "history">("pending");
  const [who, setWho] = useParam("by", "all");
  const [investorId, setInvestorId] = useParam("investor", "");
  const [decision, setDecision] = useParam("decision", "");
  const { data, refresh } = useTool<Approval[]>("list_approvals", { investorId: investorId || undefined }, { interval: 3000 });
  const filtered = (data ?? []).filter(REQUESTER[who] ?? REQUESTER.all);
  const pending = filtered.filter((a) => a.status === "pending");
  const history = filtered.filter((a) => a.status !== "pending" && (!decision || a.status === decision));
  const list = tab === "pending" ? pending : history;
  const isOwn = (a: Approval) => Boolean(me) && ((a.requestedBy.type === "user" && a.requestedBy.id === me) || (a.requestedBy.type !== "user" && a.requestedBy.onBehalfOf === me));
  return (
    <Page>
      <PageHeader
        title="Approvals"
        subtitle={
          <>
            Maker-checker: when an AI agent or API client wants to do something with external or irreversible effect — send an invite, proposal, communication or message, sign or submit a subscription, request KYC changes — it lands here. With four-eyes on (Settings &amp; MCP), people&apos;s own actions wait here for a second person too. Approving runs the action under the requester&apos;s name with you recorded as approver.
          </>
        }
      />
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <Segmented
          value={who}
          onChange={setWho}
          options={[
            { value: "all", label: "Everyone" },
            { value: "agent", label: "AI agents" },
            { value: "api", label: "API clients" },
            { value: "user", label: "People (four-eyes)" },
          ]}
        />
        <InvestorSelect value={investorId} onChange={setInvestorId} allowAll />
        {tab === "history" && (
          <Select value={decision} onChange={(e) => setDecision(e.target.value)} className="w-auto">
            <option value="">All decisions</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
            <option value="failed">Failed</option>
          </Select>
        )}
      </div>
      <Tabs
        className="mt-4"
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "pending", label: "Pending", count: pending.length },
          { key: "history", label: "Decided", count: history.length },
        ]}
      />
      <div className="mt-5 space-y-3">
        {!data && <Spinner />}
        {data && list.length === 0 && (
          <EmptyState icon={CheckCheck} title={tab === "pending" ? "Nothing waiting for approval" : "No decisions yet"}>
            {tab === "pending" ? (
              <>
                Agent and API requests appear here. Policies per action are set under <Link href="/admin/settings?tab=approvals" className="text-accent hover:underline">Settings &amp; MCP</Link>.
              </>
            ) : (
              "Approved, rejected and failed requests appear here."
            )}
          </EmptyState>
        )}
        {list.map((a) => (
          <div key={a.id}>
            {a.status === "pending" && isOwn(a) && (
              <p className="mb-1 flex items-center gap-1.5 pl-1 text-[12px] text-warn">
                <Eye size={12} /> {a.requestedBy.type === "user" ? "Your own request — four-eyes: a second person must approve it." : "Requested on your behalf — if four-eyes is on for this action, a second person must approve it."}
              </p>
            )}
            <ApprovalCard approval={a} onDecided={refresh} />
          </div>
        ))}
      </div>
    </Page>
  );
}

export default function ApprovalsPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Approvals />
    </Suspense>
  );
}
