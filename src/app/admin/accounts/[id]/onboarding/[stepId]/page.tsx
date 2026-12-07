"use client";

import { useParams } from "next/navigation";
import { OnboardingWizard } from "@/components/onboarding/OnboardingWizard";
import { adminLinks } from "@/components/onboarding/types";
import { useCopilotContext } from "@/components/portal";
import { Page } from "@/components/ui";

export default function AdminOnboardingStepPage() {
  const { id, stepId } = useParams<{ id: string; stepId: string }>();
  useCopilotContext({ accountId: id, label: `Onboarding of account ${id} (advisor view), step ${stepId}` });
  return (
    <Page wide>
      <OnboardingWizard accountId={id} stepId={stepId} links={adminLinks(id)} mode="admin" />
    </Page>
  );
}
