"use client";

// Area A — account settings panels shared by /settings and /settings/accounts/[accountId].

import { Landmark, Pencil, Plus, Star, Trash2, UserPlus, Users } from "lucide-react";
import { useState } from "react";
import { usePortalContext } from "@/components/portal";
import { Alert, Field, Input, Modal, Pill, Select, StatusPill } from "@/components/ops";
import { Button, Card, Spinner, callTool, useTool } from "@/components/ui";
import type { AccountAccess, BankAccount } from "@/lib/portal/types";

export interface AccountDetail {
  id: string;
  number: string;
  name: string;
  investorId: string;
  accountType: string;
  entityType?: string;
  workflowKey: string;
  currency: string;
  status: string;
  bankAccounts: BankAccount[];
  access: AccountAccess[];
}

const CURRENCIES = ["EUR", "USD", "GBP", "CHF", "SEK", "DKK", "NOK"];
const ROLE_LABEL: Record<AccountAccess["role"], string> = { owner: "Owner", signatory: "Signatory", viewer: "Viewer" };
const ROLE_HINT: Record<AccountAccess["role"], string> = { owner: "Full access, can manage the account", signatory: "Can view and sign subscriptions", viewer: "Read-only access to holdings and documents" };

export function maskIban(iban: string) {
  return iban.length > 8 ? `${iban.slice(0, 4)} ···· ${iban.slice(-4)}` : iban;
}

/** Bank accounts of one investment account: list, add, edit, make primary, remove (update_bank_account). */
export function BankAccountsPanel({ accountId, title }: { accountId: string; title?: string }) {
  const { data: acc, refresh } = useTool<AccountDetail>("get_account", { accountId }, { interval: 0 });
  const [edit, setEdit] = useState<BankAccount | "new" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  if (!acc) return <Card className="flex h-24 items-center justify-center"><Spinner /></Card>;
  const act = async (b: BankAccount, input: Record<string, unknown>) => {
    setBusy(b.id);
    setErr(null);
    const r = await callTool("update_bank_account", { accountId, bankAccountId: b.id, ...input });
    setBusy(null);
    if (!r.ok) setErr(r.error);
    refresh();
  };
  return (
    <Card className="px-5 py-4">
      <div className="flex items-center justify-between gap-2">
        <p className="font-bold text-gray-800">{title ?? "Bank accounts"}</p>
        <Button size="sm" onClick={() => setEdit("new")}><Plus size={14} /> Add bank account</Button>
      </div>
      {err && <Alert className="mt-3">{err}</Alert>}
      {acc.bankAccounts.length === 0 ? (
        <p className="mt-3 text-[13px] text-gray-500">No bank account yet. Add the account investments are paid from and distributions are paid to.</p>
      ) : (
        <ul className="mt-3 divide-y divide-gray-200">
          {acc.bankAccounts.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center gap-3 py-2.5">
              <Landmark size={18} className="shrink-0 text-gray-500" />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-gray-800">
                  {b.bankName} <span className="font-normal text-gray-500">· {b.currency}</span>
                  {b.primary && <Pill tone="green">Primary</Pill>}
                  {b.verified === false ? <Pill tone="amber">Being verified</Pill> : <Pill tone="gray">Verified</Pill>}
                </p>
                <p className="text-xs text-gray-500">{maskIban(b.iban)}{b.bic ? ` · ${b.bic}` : ""} · {b.holder}</p>
              </div>
              <div className="flex items-center gap-1">
                {!b.primary && <Button size="sm" variant="ghost" onClick={() => act(b, { primary: true })} busy={busy === b.id} title="Make primary"><Star size={14} /></Button>}
                <Button size="sm" variant="ghost" onClick={() => setEdit(b)} title="Edit"><Pencil size={14} /></Button>
                <Button size="sm" variant="ghost" onClick={() => confirm(`Remove ${b.bankName} ${maskIban(b.iban)}?`) && act(b, { remove: true })} title="Remove"><Trash2 size={14} /></Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-[11px] text-gray-500">New or changed bank accounts are verified by Nordhavn before they are used for payments.</p>
      {edit && <BankModal accountId={accountId} holder={acc.name} currency={acc.currency} bank={edit === "new" ? null : edit} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), refresh())} />}
    </Card>
  );
}

function BankModal({ accountId, holder, currency, bank, onClose, onSaved }: { accountId: string; holder: string; currency: string; bank: BankAccount | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ bankName: bank?.bankName ?? "", iban: bank?.iban ?? "", bic: bank?.bic ?? "", holder: bank?.holder ?? holder, currency: bank?.currency ?? currency, primary: bank?.primary ?? false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    const r = await callTool("update_bank_account", { accountId, bankAccountId: bank?.id, ...f, bic: f.bic });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    onSaved();
  };
  return (
    <Modal open onClose={onClose} title={bank ? "Edit bank account" : "Add bank account"} footer={<><Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button><Button size="sm" variant="primary" onClick={save} busy={busy}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Bank name" className="sm:col-span-2"><Input value={f.bankName} onChange={(e) => setF({ ...f, bankName: e.target.value })} /></Field>
        <Field label="IBAN" className="sm:col-span-2"><Input value={f.iban} onChange={(e) => setF({ ...f, iban: e.target.value })} placeholder="SE35 5000 0000 0549 1000 0003" /></Field>
        <Field label="BIC / SWIFT"><Input value={f.bic} onChange={(e) => setF({ ...f, bic: e.target.value })} /></Field>
        <Field label="Currency">
          <Select value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>
            {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
          </Select>
        </Field>
        <Field label="Account holder" className="sm:col-span-2" hint="Must be the holder of the investment account."><Input value={f.holder} onChange={(e) => setF({ ...f, holder: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-[13px] text-gray-700 sm:col-span-2"><input type="checkbox" checked={f.primary} onChange={(e) => setF({ ...f, primary: e.target.checked })} className="accent-primary-600" /> Use as primary account for payments and distributions</label>
      </div>
      {err && <Alert className="mt-3">{err}</Alert>}
    </Modal>
  );
}

/** People with access to one investment account (share_account_access). */
export function AccessPanel({ accountId, title }: { accountId: string; title?: string }) {
  const { isImpersonating, isAdmin } = usePortalContext();
  const advisorView = isAdmin && !isImpersonating;
  const { data: acc, refresh } = useTool<AccountDetail>("get_account", { accountId }, { interval: 0 });
  const [invite, setInvite] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  if (!acc) return <Card className="flex h-24 items-center justify-center"><Spinner /></Card>;
  const act = async (a: AccountAccess, input: Record<string, unknown>) => {
    if (!a.email) return setErr("This person has no email address on file — ask your advisor to change their access.");
    setErr(null);
    const r = await callTool<{ message?: string }>("share_account_access", { accountId, email: a.email, ...input });
    if (!r.ok) return setErr(r.error);
    if (r.pendingApproval) setNote("Waiting for confirmation under Confirmations.");
    else if (r.data?.message) setNote(r.data.message);
    refresh();
  };
  return (
    <Card className="px-5 py-4">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-bold text-gray-800"><Users size={16} className="text-gray-500" /> {title ?? "Access & sharing"}</p>
        <Button size="sm" onClick={() => setInvite(true)}><UserPlus size={14} /> Invite someone</Button>
      </div>
      {err && <Alert className="mt-3">{err}</Alert>}
      {note && <Alert tone="green" className="mt-3">{note}</Alert>}
      {acc.access.length === 0 ? (
        <p className="mt-3 text-[13px] text-gray-500">{advisorView ? "No one else has been given access to this account." : "Only you have access to this account."}</p>
      ) : (
        <ul className="mt-3 divide-y divide-gray-200">
          {acc.access.map((a, k) => (
            <li key={a.email ?? a.username ?? k} className="flex flex-wrap items-center gap-3 py-2.5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-gray-200 text-xs font-bold text-gray-600">{(a.name ?? a.email ?? a.username ?? "?").slice(0, 1).toUpperCase()}</span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-gray-800">{a.name ?? a.email ?? a.username} {a.status === "pending" && <Pill tone="amber">Invitation pending</Pill>}</p>
                <p className="text-xs text-gray-500">{a.email ?? a.username} · {ROLE_HINT[a.role]}</p>
              </div>
              <Select value={a.role} onChange={(e) => act(a, { action: "change_role", role: e.target.value })} className="w-auto" aria-label="Role">
                {(Object.keys(ROLE_LABEL) as AccountAccess["role"][]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
              </Select>
              {advisorView && a.status === "pending" && a.email && (
                <Button size="sm" variant="secondary" onClick={() => act(a, { action: "send_invite" })}>Send invitation</Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => confirm(`Revoke access of ${a.name ?? a.email}?`) && act(a, { action: "revoke" })}>Revoke</Button>
            </li>
          ))}
        </ul>
      )}
      {isImpersonating && <p className="mt-2 text-[11px] text-gray-500">Changes you make here are recorded as made by you on the investor's behalf.</p>}
      {advisorView && <p className="mt-2 text-[11px] text-gray-500">Accepting the invitation creates the person's login on this investor profile and activates their access. Changes are recorded as made by you on the investor's behalf.</p>}
      {invite && <InviteModal accountId={accountId} accountName={acc.name} advisorView={advisorView} onClose={() => setInvite(false)} onDone={(pending, msg) => (setInvite(false), setNote(pending ? "Waiting for confirmation under Confirmations." : (msg ?? "Invitation sent.")), refresh())} />}
    </Card>
  );
}

function InviteModal({ accountId, accountName, advisorView, onClose, onDone }: { accountId: string; accountName: string; advisorView?: boolean; onClose: () => void; onDone: (pending: boolean, message?: string) => void }) {
  const [f, setF] = useState({ name: "", email: "", role: "viewer" as AccountAccess["role"] });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setErr(null);
    const r = await callTool<{ message?: string }>("share_account_access", { accountId, action: "invite", email: f.email.trim(), name: f.name.trim() || undefined, role: f.role });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    onDone(Boolean(r.pendingApproval), r.pendingApproval ? undefined : r.data?.message);
  };
  return (
    <Modal open onClose={onClose} title={`Share ${accountName}`} footer={<><Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button><Button size="sm" variant="primary" onClick={send} busy={busy} disabled={!f.email.includes("@")}>Send invitation</Button></>}>
      <div className="space-y-3">
        <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. your accountant or family member" /></Field>
        <Field label="Email"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Access">
          <div className="space-y-2">
            {(Object.keys(ROLE_LABEL) as AccountAccess["role"][]).map((r) => (
              <label key={r} className="flex cursor-pointer items-start gap-2.5 rounded-md border border-gray-300 px-3 py-2 text-[13px] hover:bg-gray-100">
                <input type="radio" checked={f.role === r} onChange={() => setF({ ...f, role: r })} className="mt-0.5 accent-primary-600" />
                <span><b className="text-gray-800">{ROLE_LABEL[r]}</b><span className="block text-xs text-gray-500">{ROLE_HINT[r]}</span></span>
              </label>
            ))}
          </div>
        </Field>
        <p className="text-xs text-gray-500">{advisorView ? "They receive a personal invitation link by email at once." : "Your advisor verifies the person and then sends them a personal invitation link to create their login."}</p>
        {err && <Alert>{err}</Alert>}
      </div>
    </Modal>
  );
}

export function AccountStatusPill({ status }: { status: string }) {
  const label: Record<string, string> = { draft: "Not started", onboarding: "Onboarding", submitted: "In review", changes_requested: "Changes requested", approved: "Active", rejected: "Rejected", inactive: "Inactive" };
  return <StatusPill status={status} label={label[status]} />;
}
