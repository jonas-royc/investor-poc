"use client";

import { ArrowRight, FileSearch, ShieldCheck, Sparkles } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { NewAccountForm } from "@/components/onboarding/NewAccountForm";
import { typeLabel } from "@/components/onboarding/shared";
import { Progress, StatusPill } from "@/components/ops";
import { FullPageSpinner, useCopilotContext, usePortalContext } from "@/components/portal";
import { Card, Page, PageHeader, useTool } from "@/components/ui";

interface AccountRow {
  id: string;
  number: string;
  name: string;
  accountType: string;
  entityType?: string;
  status: string;
  completedSteps: number;
  totalSteps: number;
}

export default function NewAccountPage() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <NewAccount />
    </Suspense>
  );
}

/**
 * Open an investment account (Area B). New investors land here after accepting their invite (/accounts/new, ?welcome=1 or no account yet):
 * choose the account type and the fund administrator's workflow, then the onboarding wizard starts.
 */
function NewAccount() {
  const asked = useSearchParams().get("welcome") === "1";
  const { investorId, investorName, isAdmin } = usePortalContext();
  useCopilotContext({ investorId, label: "Opening a new investment account" });
  const { data: accounts } = useTool<AccountRow[]>("list_accounts", { investorId }, { interval: 0 });
  // The invite landing: ?welcome=1, or an investor without any account yet (the invite accept sends them here).
  const welcome = asked || (!isAdmin && !!accounts && accounts.length === 0);
  const open = (accounts ?? []).filter((a) => ["draft", "onboarding", "changes_requested"].includes(a.status));
  return (
    <Page>
      {welcome ? (
        <div className="mb-8 rounded-xl border border-primary-300 bg-primary-100/50 px-7 py-6">
          <p className="text-sm font-medium text-primary-800">Welcome to Nordhavn Private Markets{investorName ? `, ${investorName.split(" ")[0]}` : ""}</p>
          <h1 className="mt-1 text-gray-800">Let’s open your first investment account</h1>
          <div className="mt-4 grid gap-3 text-sm text-gray-700 sm:grid-cols-3">
            <p className="flex items-start gap-2">
              <ShieldCheck size={16} className="mt-0.5 shrink-0 text-primary-700" /> The fund administrator needs to know who you are (KYC) before you can invest.
            </p>
            <p className="flex items-start gap-2">
              <FileSearch size={16} className="mt-0.5 shrink-0 text-primary-700" /> Upload your passport and a recent bill — we read them and fill in most answers for you.
            </p>
            <p className="flex items-start gap-2">
              <Sparkles size={16} className="mt-0.5 shrink-0 text-primary-700" /> Save at any time and come back; your advisor can help on a short call.
            </p>
          </div>
        </div>
      ) : (
        <PageHeader title="Open an investment account" subtitle="Choose who holds the account and which funds you will invest in. The onboarding questions follow from your choices." />
      )}

      {open.length > 0 && (
        <Card className="mb-6 px-5 py-4">
          <p className="mb-2 text-sm font-semibold text-gray-800">Continue an onboarding you started</p>
          <div className="divide-y divide-gray-200">
            {open.map((a) => (
              <Link key={a.id} href={`/accounts/${a.id}/onboarding`} className="flex items-center gap-4 py-2.5 text-sm hover:text-primary-700">
                <span className="min-w-0 flex-1">
                  <span className="font-medium text-gray-800">{a.name}</span>
                  <span className="text-gray-500">
                    {" "}
                    · {a.number} · {typeLabel(a.accountType, a.entityType)}
                  </span>
                </span>
                <StatusPill status={a.status} />
                <span className="hidden w-32 sm:block">
                  <Progress value={a.totalSteps ? a.completedSteps / a.totalSteps : 0} />
                </span>
                <ArrowRight size={14} className="text-gray-400" />
              </Link>
            ))}
          </div>
        </Card>
      )}

      <Card className="px-6 py-6">
        <NewAccountForm investorId={investorId} linkFor={(r) => (welcome ? `/accounts/${r.accountId}/prefill?welcome=1` : `/accounts/${r.accountId}/onboarding/${r.nextStepId}`)} />
      </Card>
    </Page>
  );
}
