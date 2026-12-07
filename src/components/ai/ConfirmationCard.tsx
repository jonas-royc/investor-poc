"use client";

import { Bot, Check, CheckCheck, Clock, KeyRound, ShieldCheck, User, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert, Input, StatusPill } from "@/components/ops";
import { usePortalContext } from "@/components/portal";
import { Button, EmptyState, Markdown, callTool, cn, relativeTime, useTool } from "@/components/ui";
import type { Approval } from "@/lib/portal/types";

/** What happens when the investor confirms, per tool (plain language). */
const EFFECTS: Record<string, string> = {
  sign_subscription: "Your subscription is signed and sent to the fund manager (GP) for acceptance.",
  cancel_subscription: "The subscription is cancelled.",
  submit_redemption: "Your redemption request is sent to the fund manager for the next dealing date.",
  send_message: "The message is sent to your advisor.",
  submit_onboarding: "Your account details are submitted to the fund manager for review.",
  share_account_access: "The person gets access to the account with the role shown.",
  respond_to_proposal: "Your answer is sent to your advisor.",
  respond_to_change_request: "Your answer is sent with your onboarding.",
};

function requester(a: Approval) {
  const r = a.requestedBy;
  if (r.type === "agent") return { icon: Bot, text: r.id === "investor-copilot" ? "Prepared by Ask Nordhavn AI at your request" : `Prepared by ${r.name} (AI)` };
  if (r.type === "api") return { icon: KeyRound, text: `Requested by ${r.name} (API)` };
  return { icon: User, text: `Requested by ${r.name}` };
}

/**
 * An action the Investor Copilot (or an agent working for the investor) prepared and that waits for the investor's
 * confirmation. Investor-friendly wording; advisors viewing as the investor may confirm on their behalf (recorded as
 * such). Decides through decide_approval like every approval.
 */
export function ConfirmationCard({ approval, onDecided, compact }: { approval: Approval; onDecided?: (a: Approval) => void; compact?: boolean }) {
  const { isImpersonating } = usePortalContext();
  const [current, setCurrent] = useState(approval);
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [declining, setDeclining] = useState(false);
  const [comment, setComment] = useState("");
  useEffect(() => setCurrent(approval), [approval]);

  const decide = async (decision: "approve" | "reject") => {
    setBusy(decision);
    setError(null);
    const r = await callTool<Approval>("decide_approval", { approvalId: current.id, decision, comment: comment || undefined });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setCurrent(r.data);
    onDecided?.(r.data);
  };

  const who = requester(current);
  const Icon = who.icon;
  const pending = current.status === "pending";
  return (
    <div className={cn("rounded-lg border bg-white", pending ? "border-yellow-300 shadow-sm" : "border-line")}>
      <div className={cn(compact ? "px-4 py-3" : "px-5 py-4")}>
        <div className="flex flex-wrap items-center gap-2">
          {pending ? <Clock size={15} className="text-yellow-600" /> : current.status === "approved" ? <CheckCheck size={15} className="text-accent" /> : <X size={15} className="text-muted" />}
          <p className="font-medium text-ink">{current.title}</p>
          <StatusPill status={current.status === "approved" ? "confirmed" : current.status === "rejected" ? "declined" : current.status === "pending" ? "awaiting_confirmation" : current.status} />
        </div>
        <div className="mt-1.5 text-[13px] leading-relaxed text-ink-soft">
          <Markdown className="prose-sm text-[13px] prose-p:my-0.5">{current.summary}</Markdown>
        </div>
        {pending && EFFECTS[current.toolName] && (
          <p className="mt-2 flex items-start gap-1.5 text-[12px] text-gray-600">
            <ShieldCheck size={13} className="mt-px shrink-0 text-accent" /> When you confirm: {EFFECTS[current.toolName]}
          </p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
          <span className="inline-flex items-center gap-1">
            <Icon size={12} /> {who.text}
          </span>
          <span>{relativeTime(current.requestedAt)}</span>
          {current.decidedBy && (
            <span>
              {current.status === "rejected" ? "Declined" : current.status === "approved" ? "Confirmed" : "Decided"} by {current.decidedBy.name} {current.decidedAt && relativeTime(current.decidedAt)}
              {current.comment && ` — “${current.comment}”`}
            </span>
          )}
        </div>
        {current.error && <Alert className="mt-2">This could not be completed: {current.error}</Alert>}
        {error && <Alert className="mt-2">{error}</Alert>}
        {pending && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button size="sm" variant="primary" onClick={() => decide("approve")} busy={busy === "approve"}>
              <Check size={13} /> {isImpersonating ? "Confirm on their behalf" : "Confirm"}
            </Button>
            {declining ? (
              <>
                <Input placeholder="Why not? (optional)" value={comment} onChange={(e) => setComment(e.target.value)} className="h-8 w-56 text-[13px]" autoFocus />
                <Button size="sm" variant="danger" onClick={() => decide("reject")} busy={busy === "reject"}>
                  Decline
                </Button>
              </>
            ) : (
              <Button size="sm" variant="ghost" onClick={() => setDeclining(true)}>
                <X size={13} /> Decline
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The investor's confirmations (Confirmations page, investor home): requests their copilot or an agent prepared,
 * pending first, then recent decisions.
 */
export function ConfirmationsList({ limitDecided = 10, pendingOnly, emptyText }: { limitDecided?: number; pendingOnly?: boolean; emptyText?: string }) {
  const { investorId } = usePortalContext();
  const { data, refresh, error } = useTool<Approval[]>("list_approvals", { investorId }, { interval: 8000 });
  if (error) return <Alert>{error}</Alert>;
  if (!data)
    return (
      <div className="space-y-2">
        {[0, 1].map((i) => (
          <div key={i} className="h-24 animate-pulse rounded-lg bg-subtle" />
        ))}
      </div>
    );
  const mine = data.filter((a) => a.investorConfirmable && (!investorId || a.investorId === investorId));
  const pending = mine.filter((a) => a.status === "pending");
  const decided = mine.filter((a) => a.status !== "pending").slice(0, limitDecided);
  if (!pending.length && (pendingOnly || !decided.length))
    return (
      <EmptyState icon={CheckCheck} title="Nothing to confirm">
        {emptyText ?? "When Ask Nordhavn AI prepares something binding for you — signing a subscription, sending a message, a redemption request — it waits here for your confirmation."}
      </EmptyState>
    );
  return (
    <div className="space-y-3">
      {pending.map((a) => (
        <ConfirmationCard key={a.id} approval={a} onDecided={refresh} />
      ))}
      {!pendingOnly && decided.length > 0 && (
        <>
          <p className="pt-3 text-[12px] font-medium uppercase tracking-wider text-faint">Recently decided</p>
          {decided.map((a) => (
            <ConfirmationCard key={a.id} approval={a} compact />
          ))}
        </>
      )}
    </div>
  );
}
