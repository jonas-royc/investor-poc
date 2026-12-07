"use client";

import { useParams } from "next/navigation";
import { OnboardingWizard } from "@/components/onboarding/OnboardingWizard";
import { investorLinks } from "@/components/onboarding/types";
import { useCopilotContext, usePortalContext } from "@/components/portal";
import { Page } from "@/components/ui";

export default function OnboardingStepPage() {
  const { accountId, stepId } = useParams<{ accountId: string; stepId: string }>();
  const { investorId } = usePortalContext();
  useCopilotContext({ investorId, accountId, label: `Onboarding of account ${accountId}, step ${stepId}` });
  return (
    <Page wide>
      <OnboardingWizard accountId={accountId} stepId={stepId} links={investorLinks(accountId)} mode="investor" />
    </Page>
  );
}
