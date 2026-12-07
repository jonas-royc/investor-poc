"use client";

// Area A — where the investor portal embeds Area D's inline AI widgets (SPEC §8.3; FOUNDATION §10).
// One place to adapt: pages use these slots; each renders the Area D widget from "@/components/ai".
//
// Slot                     Where                                   Area D widget
// AiInsightSlot            Home, Portfolio overview                AiSummaryCard kind="portfolio" + AskAiButton prompts
// ExplainSlot              Holding detail, capital calls           AskAiButton (prompt + page context)
// AskAboutFundSlot         Opportunity detail                      AskAboutFundButton + AskAiButton prompts
// SuitabilitySlot          Opportunity detail, invest wizard       SuitabilityButton (non-advice)
// DocumentSummarySlot      Document viewer                         AiSummaryCard kind="document" + ExplainButton

import { MessageCircleQuestion, ShieldQuestion } from "lucide-react";
import { AiSummaryCard, AskAboutFundButton, AskAiButton, ExplainButton, SuitabilityButton } from "@/components/ai";
import { usePortalContext } from "@/components/portal";
import { cn } from "@/components/ui";

export interface SlotContext {
  investorId?: string;
  accountId?: string;
  holdingId?: string;
  opportunityId?: string;
  documentId?: string;
  subscriptionId?: string;
  label?: string;
}

/** AI insight card (Home / Portfolio): the cached portfolio insight + quick questions for the Copilot. */
export function AiInsightSlot({ investorId, accountId, scope, className }: { investorId?: string; accountId?: string; scope: "home" | "portfolio"; className?: string }) {
  const prompts =
    scope === "home"
      ? ["What do I need to do this month?", "Explain my next capital call", "How did my portfolio perform this year?"]
      : ["What is my unfunded commitment?", "Which fund contributes most to my returns?", "How much will I need for capital calls in the next 12 months?"];
  return (
    <div className={cn("space-y-3", className)}>
      {investorId && <AiSummaryCard kind="portfolio" id={investorId} title="Nordhavn AI insight" />}
      <div className="flex flex-wrap gap-2">
        {prompts.map((q) => (
          <AskAiButton key={q} prompt={q} label={q} size="xs" variant="ghost" className="rounded-full border border-primary-300 bg-white px-2.5 text-primary-700" context={{ investorId, accountId, label: scope === "home" ? "Investor home" : "Portfolio" }} />
        ))}
      </div>
    </div>
  );
}

/** "Explain" next to a holding, transaction or call — opens the Copilot pre-filled. */
export function ExplainSlot({ prompt, label = "Explain", context, className }: { prompt: string; label?: string; context?: SlotContext; className?: string }) {
  return <AskAiButton prompt={prompt} label={label} context={context} className={className} />;
}

/** "Ask about this fund" on an opportunity. */
export function AskAboutFundSlot({ opportunityId, name }: { opportunityId: string; name: string; investorId?: string }) {
  const qs = [`What are the main risks of ${name}?`, `How do the fees of ${name} work?`, `How liquid is ${name} and when could I get my money back?`];
  return (
    <div className="rounded-lg border border-gray-300 bg-white px-4 py-3.5">
      <p className="flex items-center gap-1.5 text-sm font-bold text-gray-800">
        <MessageCircleQuestion size={15} className="text-primary-600" /> Ask about this fund
      </p>
      <div className="mt-2 flex flex-col items-start gap-1">
        {qs.map((q) => (
          <AskAiButton key={q} prompt={q} label={q} size="xs" variant="ghost" icon={<span />} className="h-auto! max-w-full shrink! justify-start! whitespace-normal! break-words px-0 py-0.5 text-left text-[13px] font-normal text-primary-700 hover:bg-transparent hover:underline" context={{ opportunityId, label: `Fund: ${name}` }} />
        ))}
      </div>
      <AskAboutFundButton opportunityId={opportunityId} name={name} className="mt-3 w-full" />
    </div>
  );
}

/** "Is this suitable for me?" — clearly marked non-advice. */
export function SuitabilitySlot({ opportunityId, name, investorId, investorName, compact }: { opportunityId: string; name: string; investorId?: string; investorName?: string; compact?: boolean }) {
  return (
    <div className={cn("rounded-lg border border-gray-300 bg-white", compact ? "px-3 py-2.5" : "px-4 py-3.5")}>
      <p className="flex items-center gap-1.5 text-sm font-bold text-gray-800">
        <ShieldQuestion size={15} className="text-primary-600" /> Is this suitable for me?
      </p>
      <p className="mt-1 text-xs leading-4 text-gray-500">An AI explanation of the facts (risk level, liquidity, minimums) against your profile — not investment advice. Talk to your advisor before investing.</p>
      <SuitabilityButton opportunityId={opportunityId} name={name} investorId={investorId} investorName={investorName} className="mt-2.5 w-full" />
    </div>
  );
}

/** Plain-language summary of a document (cached; Document Explainer agent) + "Explain". */
export function DocumentSummarySlot({ documentId, title, shared }: { documentId: string; title: string; hasSummary?: boolean; shared?: boolean }) {
  const { isAdmin } = usePortalContext();
  return (
    <div className="space-y-2.5">
      <AiSummaryCard kind="document" id={documentId} compact title="In plain language" readOnly={shared && !isAdmin} />
      <ExplainButton kind="document" id={documentId} name={title} label="Ask about this document" className="w-full" />
    </div>
  );
}
