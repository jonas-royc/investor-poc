"use client";

import { Info } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { EmptyState, Page, Spinner, useTool } from "@/components/ui";
import type { OnboardingView, WizardLinks } from "./types";

/** /accounts/<id> and /accounts/<id>/onboarding: continue at the first incomplete step. */
export function OnboardingRedirect({ accountId, links }: { accountId: string; links: WizardLinks }) {
  const router = useRouter();
  const { data, error } = useTool<OnboardingView>("get_onboarding", { accountId }, { interval: 0 });
  useEffect(() => {
    if (data) router.replace(links.step(data.evaluation.nextStepId));
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error)
    return (
      <Page>
        <EmptyState icon={Info} title="Account not found">
          It may belong to another investor, or the link is out of date.
        </EmptyState>
      </Page>
    );
  return <Spinner />;
}
