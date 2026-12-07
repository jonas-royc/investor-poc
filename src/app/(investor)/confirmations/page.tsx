"use client";

import { ShieldCheck } from "lucide-react";
import { useCopilotContext, usePortalContext } from "@/components/portal";
import { Card, Page, PageHeader } from "@/components/ui";
import { ConfirmationsList } from "@/components/ai";

export default function ConfirmationsPage() {
  const { investorId, isImpersonating, investorName } = usePortalContext();
  useCopilotContext(investorId ? { investorId, label: "Confirmations" } : null);
  return (
    <Page>
      <PageHeader title="Confirmations" subtitle="Binding actions Nordhavn AI prepared for you — nothing happens until you confirm" />
      {isImpersonating && <p className="mt-2 text-xs text-gray-500">Viewing {investorName}'s confirmations. You can confirm or reject on their behalf; the decision is recorded as yours, on behalf of {investorName}.</p>}
      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
        <ConfirmationsList limitDecided={15} />
        <Card className="self-start px-4 py-4 text-[13px] leading-5 text-gray-600">
          <p className="mb-1.5 flex items-center gap-1.5 font-bold text-gray-800"><ShieldCheck size={15} className="text-primary-600" /> How confirmations work</p>
          <p>When you ask Nordhavn AI to do something binding — sign a subscription, send a message, request a redemption — it prepares the action and waits here.</p>
          <p className="mt-2">Review the details, then confirm or reject. Rejected actions are not carried out. Each decision is recorded in your activity history.</p>
        </Card>
      </div>
    </Page>
  );
}
