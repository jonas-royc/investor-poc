"use client";

import { HelpCircle, MessageCircleQuestion, ScanSearch, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import type { CopilotPageContext } from "@/lib/copilot";
import { usePortalContext } from "@/components/portal";
import { buttonClass, cn } from "@/components/ui";
import { openCopilot } from "./copilot-bus";

type Variant = "primary" | "secondary" | "ghost";
type Size = "xs" | "sm" | "md";

/**
 * "Ask AI": opens the Copilot (Investor Copilot or Advisor Copilot by role) with page context and, when `prompt` is
 * given, sends it right away. Without a prompt the chat opens empty with the context attached.
 *
 *   <AskAiButton prompt="Summarise this account's onboarding" context={{ accountId: acc.id, label: `Account ${acc.number}` }} />
 */
export function AskAiButton({
  prompt,
  context,
  label = "Ask AI",
  icon,
  variant = "secondary",
  size = "sm",
  className,
  title,
}: {
  prompt?: string;
  context?: CopilotPageContext;
  label?: ReactNode;
  icon?: ReactNode;
  variant?: Variant;
  size?: Size;
  className?: string;
  title?: string;
}) {
  const { investorId, isImpersonating } = usePortalContext();
  return (
    <button
      type="button"
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        // In the investor portal (also when an advisor views as an investor) the investor is implied.
        openCopilot({ prompt, context: { ...(investorId && (isImpersonating || !context?.investorId) ? { investorId } : {}), ...(context ?? {}) } });
      }}
      className={cn(buttonClass(variant, size), "gap-1.5", className)}
    >
      {icon ?? <Sparkles size={size === "xs" ? 12 : 14} className={variant === "primary" ? undefined : "text-accent"} />}
      {label}
    </button>
  );
}

export type ExplainKind = "holding" | "transaction" | "document" | "opportunity" | "account" | "subscription" | "proposal" | "capital_call" | "distribution";

const EXPLAIN_PROMPTS: Record<ExplainKind, (name?: string) => string> = {
  holding: (n) => `Explain this holding${n ? ` (${n})` : ""} in plain language: what the fund is, how much I committed, what has been called and distributed, what it is worth now and how it has performed (TVPI/IRR or total return), and anything coming up that I need to know about.`,
  transaction: (n) => `Explain this transaction${n ? ` (${n})` : ""}: what it is, why it happened, the amount and dates, and what (if anything) I need to do.`,
  capital_call: (n) => `Explain this capital call${n ? ` (${n})` : ""}: how much is due and when, what it is for, how much of my commitment will be called after it, and what I need to do.`,
  distribution: (n) => `Explain this distribution${n ? ` (${n})` : ""}: how much I received and when, what it comes from, and what it means for my investment.`,
  document: (n) => `Read this document${n ? ` ("${n}")` : ""} and explain it in plain language: what it is, the key numbers and dates, and whether I need to do anything.`,
  opportunity: (n) => `Tell me about this fund${n ? ` (${n})` : ""} in plain language: strategy, structure and liquidity, fees, minimum investment, risk level and the main risks.`,
  account: (n) => `Explain the status of this investment account${n ? ` (${n})` : ""}: onboarding progress, what is missing, open change requests and what happens next.`,
  subscription: (n) => `Explain this subscription${n ? ` (${n})` : ""}: amount, status, what has been done and what the next step is.`,
  proposal: (n) => `Explain this proposal${n ? ` ("${n}")` : ""}: what is proposed, the amounts, and the reasoning — and what I should consider before deciding.`,
};

const ID_FIELD: Record<ExplainKind, keyof CopilotPageContext> = {
  holding: "holdingId",
  transaction: "transactionId",
  capital_call: "transactionId",
  distribution: "transactionId",
  document: "documentId",
  opportunity: "opportunityId",
  account: "accountId",
  subscription: "subscriptionId",
  proposal: "proposalId",
};

/**
 * "Explain": opens the Copilot pre-filled with a plain-language explanation request about one record.
 *
 *   <ExplainButton kind="holding" id={h.id} name={h.opportunity} />
 *   <ExplainButton kind="capital_call" id={t.id} name={`${fund} call ${t.number}`} size="xs" variant="ghost" />
 */
export function ExplainButton({ kind, id, name, label = "Explain", variant = "secondary", size = "sm", className, context }: { kind: ExplainKind; id: string; name?: string; label?: ReactNode; variant?: Variant; size?: Size; className?: string; context?: CopilotPageContext }) {
  return (
    <AskAiButton
      prompt={EXPLAIN_PROMPTS[kind](name)}
      context={{ [ID_FIELD[kind]]: id, label: `${kind.replace("_", " ")}: ${name ?? id}`, ...(context ?? {}) }}
      label={label}
      icon={<ScanSearch size={size === "xs" ? 12 : 14} className={variant === "primary" ? undefined : "text-accent"} />}
      variant={variant}
      size={size}
      className={className}
      title="Explain with AI"
    />
  );
}

/** "Ask about this fund" on an opportunity page: opens the Copilot with the fund as context (no prompt sent). */
export function AskAboutFundButton({ opportunityId, name, variant = "secondary", size = "sm", className }: { opportunityId: string; name: string; variant?: Variant; size?: Size; className?: string }) {
  return (
    <AskAiButton
      context={{ opportunityId, label: `Fund: ${name}` }}
      prompt={`I'm looking at ${name}. Give me a short overview: strategy, how the fund works (structure, capital calls or dealing, liquidity), fees, minimum investment, risk level and the main risks.`}
      label="Ask about this fund"
      icon={<MessageCircleQuestion size={14} className={variant === "primary" ? undefined : "text-accent"} />}
      variant={variant}
      size={size}
      className={className}
    />
  );
}

/**
 * "Is this suitable for me?" on an opportunity page: the Investor Copilot answers from explain_suitability (facts
 * about eligibility, risk, minimum, liquidity, concentration), clearly marked as not investment advice. For an advisor
 * it asks about the investor in context (`investorId`).
 */
export function SuitabilityButton({ opportunityId, name, investorId, investorName, variant = "secondary", size = "sm", className }: { opportunityId: string; name: string; investorId?: string; investorName?: string; variant?: Variant; size?: Size; className?: string }) {
  const { isAdmin, isImpersonating } = usePortalContext();
  const forClient = isAdmin && !isImpersonating;
  const prompt = forClient
    ? `Is ${name} suitable for ${investorName ?? "this client"}${investorId ? ` (${investorId})` : ""}? Use explain_suitability and list each check with its status, then the points to discuss with the client.`
    : `Is ${name} suitable for me? Check it against my profile and portfolio and explain the facts in plain language.`;
  return (
    <AskAiButton
      context={{ opportunityId, ...(investorId ? { investorId } : {}), label: `Suitability: ${name}` }}
      prompt={prompt}
      label={forClient ? "Suitable for this client?" : "Is this suitable for me?"}
      icon={<HelpCircle size={14} className={variant === "primary" ? undefined : "text-accent"} />}
      variant={variant}
      size={size}
      className={className}
      title="Factual suitability check — not investment advice"
    />
  );
}
