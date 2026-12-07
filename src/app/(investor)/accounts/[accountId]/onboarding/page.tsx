"use client";

import { useParams } from "next/navigation";
import { OnboardingRedirect } from "@/components/onboarding/OnboardingRedirect";
import { investorLinks } from "@/components/onboarding/types";

export default function AccountOnboardingEntry() {
  const { accountId } = useParams<{ accountId: string }>();
  return <OnboardingRedirect accountId={accountId} links={investorLinks(accountId)} />;
}
