"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { PrefillWorkspace } from "@/components/onboarding/PrefillWorkspace";
import { investorLinks } from "@/components/onboarding/types";
import { useCopilotContext, usePortalContext } from "@/components/portal";
import { Page, PageHeader } from "@/components/ui";

export default function PrefillPage() {
  const { accountId } = useParams<{ accountId: string }>();
  const welcome = useSearchParams().get("welcome") === "1";
  const { investorId } = usePortalContext();
  useCopilotContext({ investorId, accountId, label: `Prefilling the onboarding of account ${accountId} from documents` });
  return (
    <Page wide>
      <Link href={`/accounts/${accountId}/onboarding`} className="mb-3 inline-flex items-center gap-1 text-sm text-gray-600 hover:text-gray-800">
        <ArrowLeft size={14} /> Onboarding
      </Link>
      <PageHeader title={welcome ? "Let your documents do the typing" : "Prefill from documents"} subtitle="Upload your KYC documents and we suggest the answers — every suggestion quotes the line it came from." />
      <div className="mt-6">
        <PrefillWorkspace accountId={accountId} links={investorLinks(accountId)} mode="investor" welcome={welcome} />
      </div>
    </Page>
  );
}
