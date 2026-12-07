"use client";

import { AccountsList } from "@/components/onboarding/Pipeline";
import { useCopilotContext } from "@/components/portal";
import { LinkButton, Page, PageHeader } from "@/components/ui";

export default function AdminAccountsPage() {
  useCopilotContext({ label: "Investment accounts (status, onboarding progress, KYC expiry)" });
  return (
    <Page wide>
      <PageHeader title="Accounts" subtitle="Investment accounts across all investors, with onboarding progress and KYC validity." actions={<LinkButton href="/admin/onboarding" variant="secondary">Onboarding pipeline</LinkButton>} />
      <div className="mt-6">
        <AccountsList />
      </div>
    </Page>
  );
}
