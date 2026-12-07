"use client";

import { Bell, CheckCircle2, ExternalLink, FileText, Loader2, MessageSquareReply, Play, ShieldCheck, TrendingUp, XCircle } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { Modal } from "@/components/ops";
import { usePortalContext } from "@/components/portal";
import { Button, Markdown, buttonClass, cn } from "@/components/ui";
import { BASE } from "@/lib/base";
import { useRunStatus } from "./useRunStatus";

type Variant = "primary" | "secondary" | "ghost";
type Size = "xs" | "sm" | "md";

/**
 * Start an agent with a task from a page and show its live status (advisors only — renders nothing for investors and
 * while an advisor views the investor portal). When the run finishes the result opens in a dialog with a link to the
 * full run. `onDone` fires when it completes (e.g. to refresh the page's data).
 *
 *   <AgentRunButton agentId="client-review" task={`Prepare a review for ${inv.name} (${inv.id})`} investorId={inv.id} label="Prepare review" />
 */
export function AgentRunButton({
  agentId,
  task,
  investorId,
  refId,
  label,
  runLabel,
  icon,
  variant = "secondary",
  size = "sm",
  className,
  onDone,
  confirm,
}: {
  agentId: string;
  task: string;
  investorId?: string;
  refId?: string;
  label: ReactNode;
  /** Short label for the run list (default: the button label when it is a string). */
  runLabel?: string;
  icon?: ReactNode;
  variant?: Variant;
  size?: Size;
  className?: string;
  onDone?: (result: string | undefined, runId: string) => void;
  /** Ask before starting (e.g. "Draft reminders for 9 investors?"). */
  confirm?: string;
}) {
  const { isAdmin, isImpersonating } = usePortalContext();
  const [runId, setRunId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showResult, setShowResult] = useState(false);
  const run = useRunStatus(runId);
  const running = starting || (Boolean(runId) && (!run || run.status === "running"));

  useEffect(() => {
    if (run && run.status !== "running") {
      if (run.status === "completed") setShowResult(true);
      onDone?.(run.result, run.id);
    }
  }, [run?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!isAdmin || isImpersonating) return null;

  const start = async () => {
    if (confirm && !window.confirm(confirm)) return;
    setStarting(true);
    setError(null);
    setShowResult(false);
    const r = await fetch(`${BASE}/api/ai/run`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId, task, investorId, refId, label: runLabel ?? (typeof label === "string" ? label : undefined) }),
    });
    const j = (await r.json().catch(() => ({}))) as { runId?: string; error?: string };
    setStarting(false);
    if (!r.ok || !j.runId) setError(j.error ?? "Could not start the agent");
    else setRunId(j.runId);
  };

  const iconSize = size === "xs" ? 12 : 14;
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <span className="inline-flex items-center gap-2">
        <button type="button" onClick={running ? undefined : start} disabled={running} className={cn(buttonClass(variant, size, false), "gap-1.5", running && "cursor-wait", className)} title={task}>
          {running ? <Loader2 size={iconSize} className="animate-spin" /> : (icon ?? <Play size={iconSize} className={variant === "primary" ? undefined : "text-accent"} />)}
          {label}
        </button>
        {runId && run && (
          <span className="inline-flex items-center gap-1.5 text-[12px] text-muted">
            {run.status === "running" ? (
              <>
                {run.agentName ?? "Agent"} working{run.steps ? ` · step ${run.steps}` : ""}
              </>
            ) : run.status === "completed" ? (
              <button onClick={() => setShowResult(true)} className="inline-flex items-center gap-1 text-accent hover:underline">
                <CheckCircle2 size={12} /> Done — view result
              </button>
            ) : (
              <span className="inline-flex items-center gap-1 text-danger">
                <XCircle size={12} /> {run.status}
              </span>
            )}
            <Link href={`/admin/runs/${runId}`} className="inline-flex items-center gap-0.5 hover:text-ink" title="Open the run (live tool calls)">
              <ExternalLink size={11} /> run
            </Link>
          </span>
        )}
      </span>
      {error && <span className="text-[12px] text-danger">{error}</span>}
      <Modal
        open={showResult && Boolean(run?.result)}
        onClose={() => setShowResult(false)}
        title={run?.agentName ?? "Agent result"}
        width="max-w-3xl"
        footer={
          <>
            <Link href={`/admin/runs/${runId}`} className={buttonClass("secondary", "sm")}>
              <ExternalLink size={13} /> Open run
            </Link>
            <Button size="sm" variant="primary" onClick={() => setShowResult(false)}>
              Close
            </Button>
          </>
        }
      >
        <Markdown className="prose-sm text-[14px]">{run?.result ?? ""}</Markdown>
      </Modal>
    </span>
  );
}

// ---------- presets for the admin investor / account / message pages ----------

type PresetProps = { variant?: Variant; size?: Size; className?: string; onDone?: (result: string | undefined, runId: string) => void };

/** Client Review / Meeting Prep for an investor (saves a review note + PDF on the investor). */
export function PrepareReviewButton({ investorId, investorName, ...p }: { investorId: string; investorName: string } & PresetProps) {
  return <AgentRunButton agentId="client-review" task={`Prepare a client review for ${investorName} (${investorId}).`} investorId={investorId} label="Prepare review" runLabel={`Review: ${investorName}`} icon={<FileText size={p.size === "xs" ? 12 : 14} className="text-accent" />} {...p} />;
}

/** Opportunity Matcher for one investor (creates proposal drafts). */
export function SuggestOpportunitiesButton({ investorId, investorName, ...p }: { investorId: string; investorName: string } & PresetProps) {
  return <AgentRunButton agentId="opportunity-matcher" task={`Suggest open opportunities for ${investorName} (${investorId}) and prepare a proposal draft for the best fit(s). Do not send.`} investorId={investorId} label="Suggest opportunities" runLabel={`Matching: ${investorName}`} icon={<TrendingUp size={p.size === "xs" ? 12 : 14} className="text-accent" />} {...p} />;
}

/** Onboarding Chaser for one investor (or one account): drafts a reminder that waits for approval. */
export function DraftReminderButton({ investorId, investorName, accountId, accountNumber, ...p }: { investorId: string; investorName: string; accountId?: string; accountNumber?: string } & PresetProps) {
  const what = accountId ? `account ${accountNumber ?? accountId} (${accountId})` : "their accounts";
  return <AgentRunButton agentId="onboarding-chaser" task={`Draft a personalised onboarding reminder for ${investorName} (${investorId}) about ${what}: say exactly what is still missing (steps, documents, open change requests) and link to continue. Ignore the 7-day reminder rule — the advisor asked for this one. But if a reminder is already waiting for approval (pendingReminders), do not queue another: say which request (apr_…) the advisor should approve, edit or reject.`} investorId={investorId} refId={accountId} label="Draft reminder" runLabel={`Reminder: ${investorName}`} icon={<Bell size={p.size === "xs" ? 12 : 14} className="text-accent" />} {...p} />;
}

/** KYC Pre-check for an account (writes the pre-check brief onto the account). */
export function RunKycPrecheckButton({ accountId, accountNumber, investorId, ...p }: { accountId: string; accountNumber: string; investorId?: string } & PresetProps) {
  return <AgentRunButton agentId="kyc-precheck" task={`Run the KYC pre-check for account ${accountNumber} (${accountId}).`} investorId={investorId} refId={accountId} label="Run KYC pre-check" runLabel={`Pre-check: ${accountNumber}`} icon={<ShieldCheck size={p.size === "xs" ? 12 : 14} className="text-accent" />} {...p} />;
}

/** Inbox Triage for one thread: triage + a draft reply in the thread (Message.draft) for the advisor to edit and send. */
export function DraftReplyButton({ threadId, subject, investorId, ...p }: { threadId: string; subject?: string; investorId?: string } & PresetProps) {
  return <AgentRunButton agentId="inbox-triage" task={`Triage thread ${threadId}${subject ? ` ("${subject}")` : ""} and draft a reply for the advisor.`} investorId={investorId} refId={threadId} label="Draft reply" runLabel={`Reply: ${subject ?? threadId}`} icon={<MessageSquareReply size={p.size === "xs" ? 12 : 14} className="text-accent" />} {...p} />;
}

/** Invite Assistant: (re)personalise one draft invite's welcome message. */
export function PersonaliseInviteButton({ inviteId, name, ...p }: { inviteId: string; name?: string } & PresetProps) {
  return <AgentRunButton agentId="invite-assistant" task={`Personalise the welcome message of draft invite ${inviteId}${name ? ` (${name})` : ""}: read it with list_invites, then update_invite with a warmer, specific subject and message based on the notes. Do not send.`} refId={inviteId} label="Personalise invite" runLabel={`Invite: ${name ?? inviteId}`} {...p} />;
}
