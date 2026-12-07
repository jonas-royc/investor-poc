"use client";

import { useParams } from "next/navigation";
import { OnboardingRedirect } from "@/components/onboarding/OnboardingRedirect";
import { adminLinks } from "@/components/onboarding/types";

export default function AdminOnboardingEntry() {
  const { id } = useParams<{ id: string }>();
  return <OnboardingRedirect accountId={id} links={adminLinks(id)} />;
}
