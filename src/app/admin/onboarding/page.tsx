"use client";

import { OnboardingPipeline } from "@/components/onboarding/Pipeline";
import { useCopilotContext } from "@/components/portal";
import { LinkButton, Page, PageHeader } from "@/components/ui";

export default function AdminOnboardingPage() {
  useCopilotContext({ label: "Onboarding pipeline (all onboardings by stage, days stalled, prefill and pre-check status)" });
  return (
    <Page wide>
      <PageHeader title="Onboarding" subtitle="Every account onboarding by stage — who is stalled, what the documents suggested and what the pre-check flagged." actions={<LinkButton href="/admin/accounts" variant="secondary">All accounts</LinkButton>} />
      <div className="mt-6">
        <OnboardingPipeline />
      </div>
    </Page>
  );
}
