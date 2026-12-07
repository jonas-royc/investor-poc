"use client";

import { Building2, Check, Landmark, User, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Alert, Field, Input, Select } from "@/components/ops";
import { Button, callTool, cn } from "@/components/ui";
import { STEP_SPECS, WORKFLOW_LABELS } from "@/lib/portal/workflows/index";
import type { AccountType, WorkflowKey } from "@/lib/portal/types";

const TYPES: { value: AccountType; label: string; hint: string; icon: typeof User }[] = [
  { value: "individual", label: "Individual", hint: "An account in your own name", icon: User },
  { value: "joint", label: "Joint", hint: "Held together with a spouse or partner", icon: Users },
  { value: "entity", label: "Company or other entity", hint: "Holding company, trust, foundation, partnership, pension fund …", icon: Building2 },
];

/** Choose account type → workflow → start the onboarding wizard (add_investment_account). */
export function NewAccountForm({ investorId, linkFor, onCreated }: { investorId?: string; linkFor: (r: { accountId: string; nextStepId: string }) => string; onCreated?: () => void }) {
  const router = useRouter();
  const [accountType, setAccountType] = useState<AccountType | null>(null);
  const [workflowKey, setWorkflowKey] = useState<WorkflowKey>("royc");
  const [entityType, setEntityType] = useState("");
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState("EUR");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const entityOptions = STEP_SPECS[workflowKey]["account-type"].fields.find((f) => f.key === "entityType")?.options ?? [];

  const create = async () => {
    setBusy(true);
    setErr(null);
    const r = await callTool<{ accountId: string; nextStepId: string }>("add_investment_account", { investorId, accountType, entityType: accountType === "entity" ? entityType : undefined, workflowKey, name: name.trim() || undefined, currency });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    onCreated?.();
    router.push(linkFor(r.data));
  };

  return (
    <div className="space-y-6">
      <Section n={1} title="Who will hold the account?">
        <div className="grid gap-3 sm:grid-cols-3">
          {TYPES.map((t) => (
            <Choice key={t.value} on={accountType === t.value} onClick={() => setAccountType(t.value)} icon={<t.icon size={18} />} title={t.label} hint={t.hint} />
          ))}
        </div>
      </Section>

      <Section n={2} title="Which funds will you invest in?">
        <div className="grid gap-3 sm:grid-cols-2">
          {(Object.keys(WORKFLOW_LABELS) as WorkflowKey[]).map((k) => (
            <Choice key={k} on={workflowKey === k} onClick={() => setWorkflowKey(k)} icon={<Landmark size={18} />} title={`${WORKFLOW_LABELS[k].gp}`} hint={WORKFLOW_LABELS[k].description} />
          ))}
        </div>
        <p className="mt-2 text-xs text-gray-500">The fund administrator decides which questions are asked; your advisor can help you choose.</p>
      </Section>

      {accountType && (
        <Section n={3} title="Details">
          <div className="grid gap-4 sm:grid-cols-3">
            {accountType === "entity" && (
              <Field label="Type of entity">
                <Select value={entityType} onChange={(e) => setEntityType(e.target.value)}>
                  <option value="">Choose…</option>
                  {entityOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label={accountType === "entity" ? "Legal name of the entity" : "Account name (optional)"} hint={accountType === "entity" ? "As in the business register" : "Defaults to the holder names"}>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={accountType === "entity" ? "e.g. Lindqvist Ventures AB" : ""} />
            </Field>
            <Field label="Reference currency">
              <Select value={currency} onChange={(e) => setCurrency(e.target.value)}>
                {["EUR", "USD", "GBP", "CHF", "SEK", "DKK", "NOK"].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </Select>
            </Field>
          </div>
        </Section>
      )}

      {err && <Alert>{err}</Alert>}
      <div className="flex items-center justify-end gap-3">
        <span className="text-xs text-gray-500">{accountType ? "About 10–15 minutes — you can save and come back at any time." : ""}</span>
        <Button variant="primary" busy={busy} disabled={!accountType || (accountType === "entity" && !entityType)} onClick={create}>
          Start onboarding
        </Button>
      </div>
    </div>
  );
}

function Section({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section>
      <p className="mb-2.5 flex items-center gap-2 text-sm font-semibold text-gray-800">
        <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-gray-800 text-[11px] text-white">{n}</span>
        {title}
      </p>
      {children}
    </section>
  );
}

function Choice({ on, onClick, icon, title, hint }: { on: boolean; onClick: () => void; icon: ReactNode; title: string; hint: string }) {
  return (
    <button type="button" onClick={onClick} className={cn("relative flex h-full items-start gap-3 rounded-lg border bg-white px-4 py-3.5 text-left transition-colors", on ? "border-primary-600 ring-1 ring-primary-600" : "border-gray-300 hover:border-gray-400")}>
      <span className={cn("mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md", on ? "bg-primary-600 text-white" : "bg-gray-100 text-gray-600")}>{icon}</span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-gray-800">{title}</span>
        <span className="mt-0.5 block text-xs leading-4 text-gray-500">{hint}</span>
      </span>
      {on && <Check size={15} className="absolute right-3 top-3 text-primary-600" />}
    </button>
  );
}
