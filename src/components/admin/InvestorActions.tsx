"use client";

import { useEffect, useState } from "react";
import { Alert, Field, Input, Modal, Select, Textarea } from "@/components/ops";
import { Button, callTool } from "@/components/ui";

/** Advisor → investor secure message (new thread). */
export function MessageModal({ open, onClose, investorId, investorName, onSent, defaultSubject }: { open: boolean; onClose: () => void; investorId: string; investorName: string; onSent?: (threadId: string) => void; defaultSubject?: string }) {
  const [subject, setSubject] = useState(defaultSubject ?? "");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setSubject(defaultSubject ?? "");
      setBody(`Dear ${investorName.split(" ")[0]},\n\n\n\nKind regards,`);
      setError(null);
      setNote(null);
    }
  }, [open, defaultSubject, investorName]);
  const send = async () => {
    setBusy(true);
    setError(null);
    const r = await callTool<{ threadId?: string; pendingApproval?: boolean; message?: string }>("reply_to_thread", { investorId, subject, body });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    if (r.data.pendingApproval) return setNote(r.data.message ?? "Waiting for approval.");
    onSent?.(r.data.threadId!);
    onClose();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Message ${investorName}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={send} busy={busy} disabled={!subject.trim() || body.trim().length < 5}>
            Send message
          </Button>
        </>
      }
    >
      <p className="mb-4 text-[13px] text-muted">A secure message in the investor portal. The investor also gets a notification and an email telling them a message is waiting.</p>
      <div className="space-y-4">
        <Field label="Subject">
          <Input value={subject} onChange={(e) => setSubject(e.target.value)} autoFocus placeholder="e.g. Your upcoming Northwind capital call" />
        </Field>
        <Field label="Message">
          <Textarea rows={9} value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>
      </div>
      {error && <Alert className="mt-4">{error}</Alert>}
      {note && <Alert tone="amber" className="mt-4">{note}</Alert>}
    </Modal>
  );
}

/** Invite a person to an existing investor profile (member of an organization, co-holder, or the client's own login). */
export function InviteMemberModal({ open, onClose, investorId, investorName, isOrganization, onDone }: { open: boolean; onClose: () => void; investorId: string; investorName: string; isOrganization: boolean; onDone?: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"owner" | "viewer" | "signatory">("viewer");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<"draft" | "send" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setName("");
      setEmail("");
      setRole(isOrganization ? "signatory" : "viewer");
      setMessage("");
      setError(null);
      setDone(null);
    }
  }, [open, isOrganization]);
  const create = async (send: boolean) => {
    setBusy(send ? "send" : "draft");
    setError(null);
    const r = await callTool<{ id: string }>("create_invite", { investorId, name, email, memberRole: role, message: message || undefined });
    if (!r.ok) {
      setBusy(null);
      return setError(r.error);
    }
    if (send) {
      const s = await callTool<{ pendingApproval?: boolean; message?: string }>("send_invites", { inviteIds: [r.data.id] });
      setBusy(null);
      if (!s.ok) return setError(`Invite created as a draft, but sending failed: ${s.error}`);
      setDone(s.data.pendingApproval ? (s.data.message ?? "Waiting for approval.") : `Invitation sent to ${email}. You can follow it under Invites and see the email in the Outbox.`);
    } else {
      setBusy(null);
      setDone("Draft invite created — review and send it under Invites.");
    }
    onDone?.();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Invite a member to ${investorName}`}
      footer={
        done ? (
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={() => create(false)} busy={busy === "draft"} disabled={!name.trim() || !email.trim() || Boolean(busy)}>
              Save as draft
            </Button>
            <Button variant="primary" onClick={() => create(true)} busy={busy === "send"} disabled={!name.trim() || !email.trim() || Boolean(busy)}>
              Send invite
            </Button>
          </>
        )
      }
    >
      {done ? (
        <Alert tone="green">{done}</Alert>
      ) : (
        <>
          <p className="mb-4 text-[13px] text-muted">
            The person gets their own login to {investorName}&apos;s portal{isOrganization ? " (e.g. a director, CFO or authorised signatory)" : " (e.g. a spouse or co-holder)"}. Their access follows the role.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name">
              <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
            </Field>
            <Field label="Email">
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label="Role" className="sm:col-span-2" hint="Owner: full access · Viewer: read-only · Signatory: can sign subscriptions">
              <Select value={role} onChange={(e) => setRole(e.target.value as "owner" | "viewer" | "signatory")}>
                <option value="owner">Owner</option>
                <option value="viewer">Viewer</option>
                <option value="signatory">Signatory</option>
              </Select>
            </Field>
            <Field label="Personal message (optional)" className="sm:col-span-2" hint="Leave empty for the standard welcome text.">
              <Textarea rows={4} value={message} onChange={(e) => setMessage(e.target.value)} />
            </Field>
          </div>
          {error && <Alert className="mt-4">{error}</Alert>}
        </>
      )}
    </Modal>
  );
}

const TEMPLATES: Record<string, (first: string) => { subject: string; body: string }> = {
  onboarding_reminder: (first) => ({ subject: "Reminder: complete your onboarding", body: `Dear ${first},\n\nYour onboarding in the Nordhavn Investor Portal is almost there — a few steps remain before we can submit your account to the fund administrator. You can upload your documents and the assistant will fill in most of the answers for you.\n\nI am happy to help if anything is unclear.\n\nKind regards,` }),
  capital_call_reminder: (first) => ({ subject: "Reminder: upcoming capital call", body: `Dear ${first},\n\nA friendly reminder that a capital call is due shortly. The notice with the amount, due date and payment instructions is in your portal under Documents. Please make sure the funds are available on your linked account by the due date.\n\nKind regards,` }),
  kyc_changes_requested: (first) => ({ subject: "Action needed on your onboarding", body: `Dear ${first},\n\nThe fund administrator is waiting for a few updates to your onboarding before it can be approved. You will find the details in the portal.\n\nKind regards,` }),
  subscription_update: (first) => ({ subject: "Your subscription is ready to sign", body: `Dear ${first},\n\nThe subscription we discussed is prepared and waiting for your signature in the portal.\n\nKind regards,` }),
  other: (first) => ({ subject: "", body: `Dear ${first},\n\n\n\nKind regards,` }),
};

/** Send a reminder (email + notification) to an investor. */
export function ReminderModal({ open, onClose, investorId, investorName, defaultKind = "onboarding_reminder", accountId, transactionId, subscriptionId, onSent }: { open: boolean; onClose: () => void; investorId: string; investorName: string; defaultKind?: string; accountId?: string; transactionId?: string; subscriptionId?: string; onSent?: () => void }) {
  const [kind, setKind] = useState(defaultKind);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const first = investorName.split(" ")[0];
  useEffect(() => {
    if (open) {
      setKind(defaultKind);
      const t = TEMPLATES[defaultKind]?.(first) ?? TEMPLATES.other(first);
      setSubject(t.subject);
      setBody(t.body);
      setError(null);
      setDone(null);
    }
  }, [open, defaultKind, first]);
  const send = async () => {
    setBusy(true);
    setError(null);
    const r = await callTool<{ pendingApproval?: boolean; message?: string; to?: string }>("send_investor_reminder", { investorId, kind, subject, body, accountId, transactionId, subscriptionId });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    setDone(r.data.pendingApproval ? (r.data.message ?? "Waiting for approval") : `Reminder sent to ${r.data.to}. It is in the Outbox and the investor's notifications.`);
    onSent?.();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Send a reminder to ${investorName}`}
      footer={
        done ? (
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" onClick={send} busy={busy} disabled={subject.trim().length < 3 || body.trim().length < 10}>
              Send reminder
            </Button>
          </>
        )
      }
    >
      {done ? (
        <Alert tone="green">{done}</Alert>
      ) : (
        <div className="space-y-4">
          <Field label="Reminder about">
            <Select
              value={kind}
              onChange={(e) => {
                setKind(e.target.value);
                const t = TEMPLATES[e.target.value](first);
                setSubject(t.subject);
                setBody(t.body);
              }}
            >
              <option value="onboarding_reminder">Onboarding not finished</option>
              <option value="capital_call_reminder">Capital call due</option>
              <option value="kyc_changes_requested">KYC changes outstanding</option>
              <option value="subscription_update">Subscription awaiting signature</option>
              <option value="other">Other</option>
            </Select>
          </Field>
          <Field label="Subject">
            <Input value={subject} onChange={(e) => setSubject(e.target.value)} />
          </Field>
          <Field label="Message" hint="Sent as an email (see Outbox) and a notification in the investor's portal.">
            <Textarea rows={8} value={body} onChange={(e) => setBody(e.target.value)} />
          </Field>
          {error && <Alert>{error}</Alert>}
        </div>
      )}
    </Modal>
  );
}
