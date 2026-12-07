"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AdminAccountPage } from "@/components/onboarding/AccountReview";
import { useCopilotContext } from "@/components/portal";
import { Page } from "@/components/ui";

export default function AdminAccount() {
  const { id } = useParams<{ id: string }>();
  useCopilotContext({ accountId: id, label: `Investment account ${id} (KYC review)` });
  return (
    <Page wide>
      <Link href="/admin/accounts" className="mb-3 inline-flex items-center gap-1 text-sm text-gray-600 hover:text-gray-800">
        <ArrowLeft size={14} /> Accounts
      </Link>
      <AdminAccountPage accountId={id} />
    </Page>
  );
}
