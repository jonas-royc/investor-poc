"use client";

import { Check, Copy, FileSpreadsheet, MailPlus, Send, Sparkles, Upload, UserPlus, Users, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { ADVISORS, AgentButton, AiBadge, COUNTRIES, COUNTRY_NAME, FilterBar, SEGMENTS, SearchBox, flag, plural } from "@/components/admin/shared";
import { readInviteFile } from "@/components/admin/xlsx";
import { PersonaliseInviteButton } from "@/components/ai";
import { Alert, DataTable, Field, Input, Modal, Pill, Select, Stat, StatusPill, Tabs, Textarea, fdate, useTab } from "@/components/ops";
import { BASE } from "@/lib/base";
import { Button, EmptyState, Page, PageHeader, Spinner, callTool, relativeTime, useMe, useTool } from "@/components/ui";

interface InviteRow {
  id: string;
  name: string;
  email: string;
  investorId: string;
  investor?: string;
  clientNumber?: string;
  investorStatus?: string;
  status: "draft" | "sent" | "accepted" | "expired" | "revoked";
  subject: string;
  message: string;
  sentAt?: string;
  acceptedAt?: string;
  expiresAt: string;
  invitedBy: string;
  invitedByName: string;
  batchId?: string;
  personalisedBy?: unknown;
  createdAt: string;
  username?: string;
  remindersSent: number;
  link?: string;
  isMemberInvite: boolean;
}
type Status = "all" | InviteRow["status"];

interface ParsedRow {
  row: number;
  name: string;
  email: string;
  type: "person" | "organization";
  organizationName?: string;
  country?: string;
  segment?: string;
  advisor?: string;
  note?: string;
  status: "new" | "duplicate_investor" | "duplicate_invite" | "duplicate_in_list" | "invalid";
  issues: string[];
  existingInvestorId?: string;
  existingInvestor?: string;
}
interface ParseResult {
  format: string;
  rows: ParsedRow[];
  skipped: { row: number; text: string; reason: string }[];
  summary: { total: number; new: number; duplicates: number; invalid: number };
}

function InvitesPage() {
  const router = useRouter();
  const sp = useSearchParams();
  const [tab, setTab] = useTab<Status>("all");
  const [q, setQ] = useState("");
  const [batch, setBatch] = useState(sp.get("batch") ?? "");
  const { data, refresh } = useTool<InviteRow[]>("list_invites", {}, { interval: 10000 });
  const [one, setOne] = useState(sp.get("new") === "1");
  const [bulk, setBulk] = useState(sp.get("bulk") === "1");
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ tone: "green" | "amber" | "red"; text: string } | null>(null);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: data?.length ?? 0 };
    for (const r of data ?? []) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [data]);
  const rows = (data ?? []).filter((r) => (tab === "all" || r.status === tab) && (!batch || r.batchId === batch) && (!q || `${r.name} ${r.email} ${r.investor ?? ""}`.toLowerCase().includes(q.toLowerCase())));
  const drafts = rows.filter((r) => r.status === "draft");
  const acceptance = (counts.accepted ?? 0) / Math.max(1, (counts.accepted ?? 0) + (counts.sent ?? 0) + (counts.expired ?? 0));

  const act = async (key: string, tool: string, input: Record<string, unknown>, ok: string) => {
    setBusy(key);
    setFlash(null);
    const r = await callTool<{ pendingApproval?: boolean; message?: string; sent?: number; skipped?: unknown[] }>(tool, input);
    setBusy(null);
    if (!r.ok) return setFlash({ tone: "red", text: r.error });
    setFlash(r.data.pendingApproval ? { tone: "amber", text: r.data.message ?? "Waiting for approval under Approvals." } : { tone: "green", text: ok });
    setSelected([]);
    refresh();
  };

  return (
    <Page wide>
      <PageHeader
        title="Invites"
        subtitle="Invite prospects to the investor portal. Each invite creates a prospect profile; accepting it creates their login and starts onboarding."
        actions={
          <>
            <Button onClick={() => setBulk(true)}>
              <FileSpreadsheet size={15} /> Bulk invite
            </Button>
            <Button variant="primary" onClick={() => setOne(true)}>
              <UserPlus size={15} /> Invite investor
            </Button>
          </>
        }
      />

      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Drafts to send" value={counts.draft ?? 0} sub="Created but not yet emailed" />
        <Stat label="Waiting for acceptance" value={counts.sent ?? 0} sub={`${(data ?? []).filter((r) => r.status === "sent" && r.remindersSent > 0).length} reminded at least once`} />
        <Stat label="Accepted" value={counts.accepted ?? 0} sub={data ? `${Math.round(acceptance * 100)}% acceptance rate` : undefined} tone="accent" />
        <Stat label="Expired" value={counts.expired ?? 0} sub="Re-send to issue a new link" tone={counts.expired ? "danger" : undefined} />
      </div>

      <Tabs
        value={tab}
        onChange={(t) => (setTab(t), setSelected([]))}
        tabs={(["all", "draft", "sent", "accepted", "expired", "revoked"] as Status[]).map((k) => ({ key: k, label: k === "all" ? "All" : k === "sent" ? "Sent" : k[0].toUpperCase() + k.slice(1), count: counts[k] ?? 0 }))}
      />

      <FilterBar active={Boolean(q || batch)} onClear={() => (setQ(""), setBatch(""))}>
        <SearchBox value={q} onChange={setQ} placeholder="Search name, email or profile" className="w-72" />
        {batch && (
          <Pill tone="blue">
            Batch {batch}
            <button onClick={() => setBatch("")} className="ml-1" aria-label="Clear batch filter">
              <X size={11} />
            </button>
          </Pill>
        )}
        <span className="ml-auto flex items-center gap-2">
          {selected.length > 0 && (
            <>
              <span className="text-[13px] text-muted">{plural(selected.length, "draft")} selected</span>
              <Button size="sm" variant="primary" busy={busy === "bulk-send"} onClick={() => act("bulk-send", "send_invites", { inviteIds: selected }, `Sent ${plural(selected.length, "invitation")}. The emails are in the Outbox.`)}>
                <Send size={13} /> Send selected
              </Button>
            </>
          )}
          {selected.length === 0 && drafts.length > 0 && (
            <Button size="sm" onClick={() => setSelected(drafts.map((d) => d.id))}>
              Select {plural(drafts.length, "draft")}
            </Button>
          )}
        </span>
      </FilterBar>

      {flash && (
        <Alert tone={flash.tone} className="mt-3">
          {flash.text}
        </Alert>
      )}

      <DataTable
        className="mt-4"
        rows={data ? rows : undefined}
        rowKey={(r) => r.id}
        empty={
          <EmptyState icon={MailPlus} title={tab === "all" ? "No invites yet" : `No ${tab} invites`}>
            Invite one investor, or paste a list from a spreadsheet with Bulk invite.
          </EmptyState>
        }
        columns={[
          {
            key: "sel",
            header: "",
            sortable: false,
            cell: (r) =>
              r.status === "draft" ? (
                <input type="checkbox" aria-label={`Select ${r.name}`} checked={selected.includes(r.id)} onChange={(e) => setSelected((s) => (e.target.checked ? [...s, r.id] : s.filter((x) => x !== r.id)))} onClick={(e) => e.stopPropagation()} />
              ) : null,
          },
          {
            key: "n",
            header: "Invitee",
            sortValue: (r) => r.name,
            cell: (r) => (
              <span>
                <span className="flex items-center gap-1.5 font-medium text-ink">
                  {r.name}
                  {Boolean(r.personalisedBy) && <AiBadge title="Message personalised by AI" />}
                </span>
                <span className="text-[12px] text-muted">{r.email}</span>
              </span>
            ),
          },
          {
            key: "p",
            header: "Profile",
            cell: (r) => (
              <Link href={`/admin/investors/${r.investorId}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>
                <span className="block text-ink-soft">{r.investor}</span>
                <span className="text-[12px] text-muted">
                  {r.clientNumber} · {r.isMemberInvite ? "member invite" : r.investorStatus}
                </span>
              </Link>
            ),
          },
          { key: "s", header: "Status", cell: (r) => <StatusPill status={r.status} /> },
          {
            key: "d",
            header: "Sent / accepted",
            sortValue: (r) => r.acceptedAt ?? r.sentAt ?? r.createdAt,
            cell: (r) => (
              <span className="text-[12px] text-muted">
                {r.acceptedAt ? `Accepted ${fdate(r.acceptedAt)}${r.username ? ` as ${r.username}` : ""}` : r.sentAt ? `Sent ${relativeTime(r.sentAt)}` : `Created ${relativeTime(r.createdAt)}`}
                {r.status === "sent" && <span className="block">expires {fdate(r.expiresAt)}{r.remindersSent ? ` · ${plural(r.remindersSent, "reminder")}` : ""}</span>}
              </span>
            ),
          },
          { key: "b", header: "Invited by", cell: (r) => <span className="text-[12px] text-ink-soft">{r.invitedByName}</span> },
          {
            key: "a",
            header: "",
            sortable: false,
            align: "right",
            cell: (r) => (
              <span className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                {r.status === "draft" && <PersonaliseInviteButton inviteId={r.id} name={r.name} size="xs" variant="ghost" onDone={() => refresh()} />}
                {r.status === "draft" && (
                  <Button size="xs" variant="primary" busy={busy === `send-${r.id}`} onClick={() => act(`send-${r.id}`, "send_invites", { inviteIds: [r.id] }, `Invitation sent to ${r.email}.`)}>
                    Send
                  </Button>
                )}
                {r.status === "expired" && (
                  <Button size="xs" busy={busy === `send-${r.id}`} onClick={() => act(`send-${r.id}`, "send_invites", { inviteIds: [r.id] }, `New invitation link sent to ${r.email}.`)}>
                    Re-send
                  </Button>
                )}
                {r.status === "sent" && (
                  <>
                    <CopyLink link={r.link} />
                    <Button size="xs" busy={busy === `rem-${r.id}`} onClick={() => act(`rem-${r.id}`, "send_invite_reminder", { inviteId: r.id }, `Reminder sent to ${r.email}.`)}>
                      Remind
                    </Button>
                  </>
                )}
                {(r.status === "draft" || r.status === "sent") && (
                  <Button size="xs" variant="ghost" busy={busy === `rev-${r.id}`} onClick={() => confirm(`Revoke the invitation to ${r.name}? The link stops working.`) && act(`rev-${r.id}`, "revoke_invite", { inviteId: r.id }, `Invitation to ${r.email} revoked.`)}>
                    Revoke
                  </Button>
                )}
              </span>
            ),
          },
        ]}
      />

      <InviteOneModal
        open={one}
        onClose={() => (setOne(false), sp.get("new") && router.replace("/admin/invites"))}
        onDone={(msg) => (setFlash({ tone: "green", text: msg }), refresh())}
      />
      <BulkInviteModal
        open={bulk}
        onClose={() => setBulk(false)}
        onCreated={(batchId) => {
          setBatch(batchId);
          setTab("all");
          refresh();
        }}
      />
    </Page>
  );
}

function CopyLink({ link }: { link?: string }) {
  const [copied, setCopied] = useState(false);
  if (!link) return null;
  return (
    <Button
      size="xs"
      variant="ghost"
      title="Copy the invitation link (for testing the accept flow)"
      onClick={async () => {
        const url = `${window.location.origin}${BASE}${link}`;
        try {
          await navigator.clipboard.writeText(url);
        } catch {
          window.prompt("Invitation link", url);
        }
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <Check size={12} /> : <Copy size={12} />} Link
    </Button>
  );
}

// ---------- Invite one investor ----------

function InviteOneModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (msg: string) => void }) {
  const me = useMe();
  const [f, setF] = useState({ name: "", email: "", type: "person", organizationName: "", country: "DK", segment: "Private Banking", advisor: "", subject: "", message: "", notes: "" });
  const [busy, setBusy] = useState<"draft" | "send" | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setF({ name: "", email: "", type: "person", organizationName: "", country: "DK", segment: "Private Banking", advisor: me ?? "", subject: "", message: "", notes: "" });
      setError(null);
    }
  }, [open, me]);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const create = async (send: boolean) => {
    setBusy(send ? "send" : "draft");
    setError(null);
    const r = await callTool<{ id: string; investorId: string }>("create_invite", {
      name: f.name,
      email: f.email,
      type: f.type,
      organizationName: f.type === "organization" ? f.organizationName || undefined : undefined,
      country: f.country,
      segment: f.segment,
      advisor: f.advisor || undefined,
      subject: f.subject || undefined,
      message: f.message || undefined,
      notes: f.notes || undefined,
    });
    if (!r.ok) {
      setBusy(null);
      return setError(r.error);
    }
    if (send) {
      const s = await callTool<{ pendingApproval?: boolean; message?: string }>("send_invites", { inviteIds: [r.data.id] });
      setBusy(null);
      if (!s.ok) return setError(`Draft created, but sending failed: ${s.error}`);
      onDone(s.data.pendingApproval ? (s.data.message ?? "Waiting for approval.") : `Invitation sent to ${f.email}. The email is in the Outbox; the prospect profile is under Investors (Invited).`);
    } else {
      setBusy(null);
      onDone(`Draft invite for ${f.name} created. Review it and press Send.`);
    }
    onClose();
  };
  const valid = f.name.trim().length > 1 && /\S+@\S+\.\S+/.test(f.email);
  return (
    <Modal
      open={open}
      onClose={onClose}
      width="max-w-2xl"
      title="Invite an investor"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => create(false)} busy={busy === "draft"} disabled={!valid || Boolean(busy)}>
            Save as draft
          </Button>
          <Button variant="primary" onClick={() => create(true)} busy={busy === "send"} disabled={!valid || Boolean(busy)}>
            <Send size={14} /> Send invite
          </Button>
        </>
      }
    >
      {error && <Alert className="mb-3">{error}</Alert>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={f.type === "organization" ? "Contact person" : "Full name"}>
          <Input value={f.name} onChange={set("name")} placeholder="Anna Holm" autoFocus />
        </Field>
        <Field label="Email">
          <Input type="email" value={f.email} onChange={set("email")} placeholder="anna@example.dk" />
        </Field>
        <Field label="Profile type">
          <Select value={f.type} onChange={set("type")}>
            <option value="person">Person</option>
            <option value="organization">Organization</option>
          </Select>
        </Field>
        {f.type === "organization" ? (
          <Field label="Organization name">
            <Input value={f.organizationName} onChange={set("organizationName")} placeholder="Holm Holding ApS" />
          </Field>
        ) : (
          <Field label="Country">
            <Select value={f.country} onChange={set("country")}>
              {COUNTRIES.map((c) => (
                <option key={c} value={c}>
                  {flag(c)} {COUNTRY_NAME[c]}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {f.type === "organization" && (
          <Field label="Country">
            <Select value={f.country} onChange={set("country")}>
              {COUNTRIES.map((c) => (
                <option key={c} value={c}>
                  {flag(c)} {COUNTRY_NAME[c]}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Segment">
          <Select value={f.segment} onChange={set("segment")}>
            {SEGMENTS.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </Select>
        </Field>
        <Field label="Advisor">
          <Select value={f.advisor} onChange={set("advisor")}>
            {ADVISORS.map((a) => (
              <option key={a.username} value={a.username}>
                {a.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Email subject" hint="Optional — a standard subject is used if empty" className="sm:col-span-2">
          <Input value={f.subject} onChange={set("subject")} placeholder="Your invitation to the investor portal" />
        </Field>
        <Field label="Personal message" hint="Optional — shown in the email and on the welcome page" className="sm:col-span-2">
          <Textarea rows={4} value={f.message} onChange={set("message")} placeholder={`Dear ${f.name.split(" ")[0] || "Anna"}, it was a pleasure meeting you…`} />
        </Field>
        <Field label="Internal notes" hint="Kept on the profile, never shown to the prospect" className="sm:col-span-2">
          <Input value={f.notes} onChange={set("notes")} placeholder="Met at the Aarhus seminar, interested in infrastructure" />
        </Field>
      </div>
    </Modal>
  );
}

// ---------- Bulk invite ----------

const STATUS_LABEL: Record<ParsedRow["status"], { label: string; tone: "green" | "amber" | "red" | "gray" }> = {
  new: { label: "New", tone: "green" },
  duplicate_investor: { label: "Existing investor", tone: "amber" },
  duplicate_invite: { label: "Already invited", tone: "amber" },
  duplicate_in_list: { label: "Duplicate in list", tone: "gray" },
  invalid: { label: "Invalid", tone: "red" },
};

const SAMPLE = `Name,Email,Country,Type,Organization,Notes
Anna Holm,anna.holm@example.dk,DK,person,,Met at the Aarhus seminar
Lars Eriksson,lars.eriksson@example.se,SE,person,,Referred by Nordic Family Office
Holm Holding ApS,cfo@holmholding.dk,DK,organization,Holm Holding ApS,Interested in infrastructure`;

function BulkInviteModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (batchId: string) => void }) {
  const router = useRouter();
  const me = useMe();
  const [step, setStep] = useState<"input" | "review" | "done">("input");
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [country, setCountry] = useState("DK");
  const [segment, setSegment] = useState("Private Banking");
  const [parsed, setParsed] = useState<ParseResult | null>(null);
  const [chosen, setChosen] = useState<number[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ batchId: string; ids: string[]; failed: { name: string; error: string }[] } | null>(null);
  const [sentMsg, setSentMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setStep("input");
      setText("");
      setFileName(null);
      setParsed(null);
      setChosen([]);
      setError(null);
      setCreated(null);
      setSentMsg(null);
    }
  }, [open]);

  const onFile = async (file?: File) => {
    if (!file) return;
    setError(null);
    try {
      setText(await readInviteFile(file));
      setFileName(file.name);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const parse = async () => {
    setBusy("parse");
    setError(null);
    const r = await callTool<ParseResult>("bulk_invite_parse", { text, defaultCountry: country });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setParsed(r.data);
    setChosen(r.data.rows.filter((x) => x.status === "new").map((x) => x.row));
    setStep("review");
  };

  const createDrafts = async () => {
    if (!parsed) return;
    setBusy("create");
    setError(null);
    const batchId = `b${Date.now().toString(36)}`;
    const ids: string[] = [];
    const failed: { name: string; error: string }[] = [];
    for (const row of parsed.rows.filter((x) => chosen.includes(x.row))) {
      const seg = (SEGMENTS as readonly string[]).includes(row.segment ?? "") ? row.segment : segment;
      const r = await callTool<{ id: string }>("create_invite", {
        name: row.name,
        email: row.email,
        type: row.type,
        organizationName: row.type === "organization" ? row.organizationName || row.name : undefined,
        country: row.country && /^[A-Z]{2}$/.test(row.country) ? row.country : country,
        segment: seg,
        advisor: row.advisor || undefined,
        notes: row.note || undefined,
        batchId,
      });
      if (r.ok) ids.push(r.data.id);
      else failed.push({ name: row.name || row.email, error: r.error });
    }
    setBusy(null);
    setCreated({ batchId, ids, failed });
    setStep("done");
    onCreated(batchId);
  };

  const sendAll = async () => {
    if (!created?.ids.length) return;
    setBusy("send");
    const r = await callTool<{ pendingApproval?: boolean; message?: string; sent?: number }>("send_invites", { inviteIds: created.ids });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setSentMsg(r.data.pendingApproval ? (r.data.message ?? "Waiting for approval.") : `Sent ${plural(r.data.sent ?? created.ids.length, "invitation")}. The emails are in the Outbox.`);
    onCreated(created.batchId);
  };

  const footer =
    step === "input" ? (
      <>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" onClick={parse} busy={busy === "parse"} disabled={!text.trim()}>
          Review rows
        </Button>
      </>
    ) : step === "review" ? (
      <>
        <Button variant="ghost" onClick={() => setStep("input")}>
          Back
        </Button>
        <Button variant="primary" onClick={createDrafts} busy={busy === "create"} disabled={!chosen.length}>
          Create {plural(chosen.length, "draft invite")}
        </Button>
      </>
    ) : (
      <>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
        {!sentMsg && created && created.ids.length > 0 && (
          <Button variant="primary" onClick={sendAll} busy={busy === "send"}>
            <Send size={14} /> Send {plural(created.ids.length, "invitation")}
          </Button>
        )}
      </>
    );

  return (
    <Modal open={open} onClose={onClose} width="max-w-5xl" title={step === "input" ? "Bulk invite" : step === "review" ? "Review invites" : "Draft invites created"} footer={footer}>
      {error && <Alert className="mb-3">{error}</Alert>}
      {step === "input" && (
        <div className="space-y-4">
          <p className="text-[13px] text-muted">
            Paste rows from a spreadsheet (with a header row: name or first/last name, email, country, type, organization, segment, notes, advisor), CSV, or free text with one prospect per line — e.g. <span className="font-mono text-[12px]">Anna Holm &lt;anna@holm.dk&gt; met at the Aarhus seminar</span>. Nothing is created until you confirm.
          </p>
          <div
            className="rounded-lg border border-dashed border-line-strong bg-subtle/50 p-4 text-center"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              onFile(e.dataTransfer.files[0]);
            }}
          >
            <input ref={fileRef} type="file" accept=".csv,.tsv,.txt,.xlsx" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
            <Upload size={18} className="mx-auto text-faint" />
            <p className="mt-1 text-[13px] text-ink-soft">
              Drop a CSV or Excel (.xlsx) file here, or{" "}
              <button className="text-accent hover:underline" onClick={() => fileRef.current?.click()}>
                choose a file
              </button>
            </p>
            {fileName && <p className="mt-1 text-[12px] text-muted">Loaded {fileName} — the rows are shown below.</p>}
          </div>
          <Textarea rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder={SAMPLE} className="font-mono text-[12px]" />
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Default country" className="w-48">
              <Select value={country} onChange={(e) => setCountry(e.target.value)}>
                {COUNTRIES.map((c) => (
                  <option key={c} value={c}>
                    {flag(c)} {COUNTRY_NAME[c]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Default segment" className="w-56">
              <Select value={segment} onChange={(e) => setSegment(e.target.value)}>
                {SEGMENTS.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </Select>
            </Field>
            <button className="mb-2 text-[13px] text-accent hover:underline" onClick={() => setText(SAMPLE)}>
              Use sample rows
            </button>
          </div>
        </div>
      )}

      {step === "review" && parsed && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <Pill tone="green">{parsed.summary.new} new</Pill>
            <Pill tone="amber">{parsed.summary.duplicates} duplicates</Pill>
            <Pill tone="red">{parsed.summary.invalid} invalid</Pill>
            <span className="text-muted">· read as {parsed.format}</span>
            <span className="ml-auto text-muted">{plural(chosen.length, "row")} selected</span>
          </div>
          <div className="max-h-[50vh] overflow-y-auto">
            <DataTable
              dense
              rows={parsed.rows}
              rowKey={(r) => String(r.row)}
              rowClassName={(r) => (r.status === "new" ? undefined : "opacity-70")}
              columns={[
                {
                  key: "c",
                  header: "",
                  sortable: false,
                  cell: (r) => <input type="checkbox" aria-label={`Include row ${r.row}`} disabled={r.status === "invalid" || r.status === "duplicate_in_list"} checked={chosen.includes(r.row)} onChange={(e) => setChosen((s) => (e.target.checked ? [...s, r.row] : s.filter((x) => x !== r.row)))} />,
                },
                { key: "r", header: "Row", align: "right", cell: (r) => <span className="text-faint">{r.row}</span> },
                { key: "n", header: "Name", cell: (r) => <span><span className="font-medium text-ink">{r.name || <span className="text-danger">missing</span>}</span>{r.type === "organization" && <Pill className="ml-1.5">org</Pill>}</span> },
                { key: "e", header: "Email", cell: (r) => <span className="text-[12px]">{r.email || <span className="text-danger">missing</span>}</span> },
                { key: "co", header: "Country", cell: (r) => (r.country ? `${flag(r.country)} ${r.country}` : <span className="text-faint">{country}</span>) },
                { key: "no", header: "Notes", cell: (r) => <span className="text-[12px] text-muted">{r.note}</span> },
                {
                  key: "s",
                  header: "Check",
                  cell: (r) => (
                    <span>
                      <Pill tone={STATUS_LABEL[r.status].tone}>{STATUS_LABEL[r.status].label}</Pill>
                      {r.issues.map((x) => (
                        <span key={x} className="mt-0.5 block text-[11px] text-muted">
                          {r.existingInvestorId ? (
                            <Link href={`/admin/investors/${r.existingInvestorId}`} target="_blank" className="hover:underline">
                              {x}
                            </Link>
                          ) : (
                            x
                          )}
                        </span>
                      ))}
                    </span>
                  ),
                },
              ]}
            />
          </div>
          {parsed.skipped.length > 0 && (
            <Alert tone="amber">
              {plural(parsed.skipped.length, "line")} skipped: {parsed.skipped.map((s) => `row ${s.row} (${s.reason})`).join(", ")}
            </Alert>
          )}
          <p className="text-[12px] text-muted">Existing investors are left out by default — tick them to invite another login to their profile instead. Each new row becomes a prospect profile (status Invited) with a draft invite.</p>
        </div>
      )}

      {step === "done" && created && (
        <div className="space-y-4">
          <Alert tone="green">
            {plural(created.ids.length, "draft invite")} created in batch <span className="font-mono">{created.batchId}</span>
            {created.failed.length ? `, ${created.failed.length} failed` : ""}.
          </Alert>
          {created.failed.map((f) => (
            <Alert key={f.name}>
              {f.name}: {f.error}
            </Alert>
          ))}
          {sentMsg ? (
            <Alert tone="green">{sentMsg}</Alert>
          ) : (
            <div className="rounded-lg border border-accent-line bg-accent-soft/30 p-4">
              <p className="flex items-center gap-2 text-[13px] font-medium text-ink">
                <Sparkles size={14} className="text-accent" /> Personalise before sending?
              </p>
              <p className="mt-1 text-[13px] text-muted">The Invite Assistant writes a short personal welcome for each draft from your notes (it never sends). Or send them now with the standard message.</p>
              <div className="mt-3">
                <AgentButton
                  agentId="invite-assistant"
                  label="Personalise with AI"
                  task={`Personalise the welcome message of the draft invites in batch ${created.batchId} (list_invites with batchId ${created.batchId}, status draft). Use each prospect's notes, country and segment; write a warm, short (60–110 words) message from ${me ?? "the advisor"} in English, and save it with update_invite. Do not send the invites.`}
                  onStarted={() => onClose()}
                />
              </div>
            </div>
          )}
          <button className="text-[13px] text-accent hover:underline" onClick={() => (onClose(), router.push(`/admin/invites?batch=${created.batchId}`))}>
            <Users size={13} className="mr-1 inline" />
            Show this batch in the list
          </button>
        </div>
      )}
    </Modal>
  );
}

export default function Page_() {
  return (
    <Suspense fallback={<Spinner />}>
      <InvitesPage />
    </Suspense>
  );
}

