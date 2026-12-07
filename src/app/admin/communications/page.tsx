"use client";

import { Megaphone, Plus, Send, Sparkles, Trash2, Users } from "lucide-react";
import { Suspense, useEffect, useMemo, useState } from "react";
import { ADVISORS, AgentButton, AiBadge, COUNTRY_NAME, RISKS, RISK_LABEL, SEGMENTS, flag, plural } from "@/components/admin/shared";
import { ActorChip, Alert, DataTable, Field, Input, Pill, Select, Tabs, Textarea, fdate, useParam, useTab, useInvestors, type OpportunityLite } from "@/components/ops";
import { Button, Card, EmptyState, Markdown, Page, PageHeader, SectionTitle, Spinner, callTool, cn, relativeTime, useTool } from "@/components/ui";
import type { Actor } from "@/lib/portal/types";

interface Comm {
  id: string;
  subject: string;
  body: string;
  recipientInvestorIds: string[];
  recipientFilter?: Record<string, unknown>;
  channels: { platform: boolean; email: boolean };
  status: "draft" | "sent";
  createdBy: Actor;
  createdAt: string;
  updatedAt?: string;
  sentAt?: string;
  sentBy?: Actor;
  aiGenerated?: boolean;
  recipients: number;
  recipientNames: string[];
  audience: string;
}
interface Filter {
  investorIds?: string[];
  status?: string[];
  segment?: string[];
  country?: string[];
  riskProfile?: string[];
  type?: string;
  advisor?: string;
  opportunityIds?: string[];
  accountStatus?: string[];
  tag?: string;
}
interface Preview {
  count: number;
  description: string;
  recipients: { id: string; name: string; clientNumber: string; email: string; country: string; segment: string; status: string }[];
}

const STATUSES = ["active", "onboarding", "invited", "inactive"];
const ACCOUNT_STATUSES = ["draft", "onboarding", "changes_requested", "submitted", "approved"];

function CommunicationsPage() {
  const [tab, setTab] = useTab<"compose" | "drafts" | "sent">("drafts");
  const [openId, setOpenId] = useParam("id", "");
  const { data, refresh } = useTool<Comm[]>("list_communications", {}, { interval: 15000 });
  const drafts = (data ?? []).filter((c) => c.status === "draft");
  const sent = (data ?? []).filter((c) => c.status === "sent");
  const current = openId ? data?.find((c) => c.id === openId) : undefined;

  const openComm = (c?: Comm) => {
    setOpenId(c?.id ?? "");
    setTab("compose");
  };

  return (
    <Page wide>
      <PageHeader
        title="Communications"
        subtitle="Messages from Nordhavn to a group of investors — holders of a fund, everyone in onboarding, a segment or hand-picked clients. Delivered in the portal, optionally also by email."
        actions={
          <Button variant="primary" onClick={() => openComm()}>
            <Plus size={15} /> New communication
          </Button>
        }
      />
      <Tabs
        value={tab}
        onChange={(t) => (t !== "compose" && setOpenId(""), setTab(t))}
        tabs={[
          { key: "drafts", label: "Drafts", count: drafts.length },
          { key: "sent", label: "Sent", count: sent.length },
          { key: "compose", label: current ? (current.status === "sent" ? "View" : "Edit draft") : "Compose" },
        ]}
      />
      <div className="mt-5">
        {tab === "compose" && (openId && !data ? <Spinner /> : <Composer key={openId || "new"} comm={current} onSaved={(c) => (refresh(), setOpenId(c.id))} onSent={() => (refresh(), setOpenId(""), setTab("sent"))} onDiscarded={() => (refresh(), setOpenId(""), setTab("drafts"))} />)}
        {tab !== "compose" && (
          <DataTable
            rows={data ? (tab === "drafts" ? drafts : sent) : undefined}
            rowKey={(r) => r.id}
            onRowClick={(r) => openComm(r)}
            empty={
              <EmptyState icon={Megaphone} title={tab === "drafts" ? "No drafts" : "Nothing sent yet"}>
                Compose a message to a group of investors, or ask the Investor Communications agent to draft one.
              </EmptyState>
            }
            columns={[
              { key: "s", header: "Subject", cell: (r) => <span><span className="flex items-center gap-1.5 font-medium text-ink">{r.subject}{r.aiGenerated && <AiBadge />}</span><span className="block max-w-xl truncate text-[12px] text-muted">{r.body.replace(/[#*_>]/g, "").slice(0, 140)}</span></span> },
              { key: "a", header: "Audience", cell: (r) => <span className="text-[12px] text-ink-soft">{r.audience}</span> },
              { key: "n", header: "Recipients", align: "right", sortValue: (r) => r.recipients, cell: (r) => r.recipients },
              { key: "c", header: "Channels", cell: (r) => <span className="flex gap-1"><Pill>portal</Pill>{r.channels.email && <Pill tone="blue">email</Pill>}</span> },
              { key: "b", header: tab === "sent" ? "Sent by" : "Created by", cell: (r) => <ActorChip actor={r.sentBy ?? r.createdBy} /> },
              { key: "d", header: tab === "sent" ? "Sent" : "Updated", sortValue: (r) => r.sentAt ?? r.updatedAt ?? r.createdAt, cell: (r) => <span className="text-[12px] text-muted">{r.sentAt ? fdate(r.sentAt) : relativeTime(r.updatedAt ?? r.createdAt)}</span> },
            ]}
          />
        )}
      </div>
    </Page>
  );
}

/** Seeded or agent-written filters may hold single values instead of arrays. */
function normalise(f?: Record<string, unknown>): Filter | undefined {
  if (!f) return undefined;
  const arr = (x: unknown) => (Array.isArray(x) ? x.map(String) : x ? [String(x)] : undefined);
  return { investorIds: arr(f.investorIds), status: arr(f.status), segment: arr(f.segment), country: arr(f.country), riskProfile: arr(f.riskProfile), opportunityIds: arr(f.opportunityIds), accountStatus: arr(f.accountStatus), type: f.type ? String(f.type) : undefined, advisor: f.advisor ? String(f.advisor) : undefined, tag: f.tag ? String(f.tag) : undefined };
}

function MultiChips({ options, value, onChange, render }: { options: readonly string[]; value: string[]; onChange: (v: string[]) => void; render?: (v: string) => string }) {
  return (
    <div className="flex flex-wrap gap-1">
      {options.map((o) => {
        const on = value.includes(o);
        return (
          <button key={o} type="button" onClick={() => onChange(on ? value.filter((x) => x !== o) : [...value, o])} className={cn("rounded-full border px-2.5 py-0.5 text-[12px]", on ? "border-primary-600 bg-primary-100 text-primary-700" : "border-line text-muted hover:bg-subtle")}>
            {render ? render(o) : o}
          </button>
        );
      })}
    </div>
  );
}

function Composer({ comm, onSaved, onSent, onDiscarded }: { comm?: Comm; onSaved: (c: Comm) => void; onSent: () => void; onDiscarded: () => void }) {
  const readOnly = comm?.status === "sent";
  const [subject, setSubject] = useState(comm?.subject ?? "");
  const [body, setBody] = useState(comm?.body ?? "");
  const [email, setEmail] = useState(comm?.channels.email ?? false);
  const [filter, setFilter] = useState<Filter>(normalise(comm?.recipientFilter) ?? { status: ["active"] });
  const [preview, setPreview] = useState(false);
  const [aiBrief, setAiBrief] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ tone: "red" | "amber" | "green"; text: string } | null>(null);
  const investors = useInvestors();
  const { data: opps } = useTool<OpportunityLite[]>("list_opportunities", {}, { interval: 0 });
  const cleaned = useMemo(() => Object.fromEntries(Object.entries(filter).filter(([, v]) => (Array.isArray(v) ? v.length : Boolean(v)))) as Filter, [filter]);
  const { data: rec } = useTool<Preview>(readOnly ? null : "preview_recipients", { filter: cleaned }, { interval: 0 });
  const set = <K extends keyof Filter>(k: K, v: Filter[K]) => setFilter((f) => ({ ...f, [k]: v }));
  useEffect(() => setFlash(null), [subject, body]);

  const save = async (): Promise<Comm | null> => {
    setBusy("save");
    setFlash(null);
    const r = await callTool<Comm>("save_communication_draft", { communicationId: comm?.id, subject, body, filter: cleaned, email });
    setBusy(null);
    if (!r.ok) {
      setFlash({ tone: "red", text: r.error });
      return null;
    }
    setFlash({ tone: "green", text: `Draft saved · ${plural(r.data.recipients, "recipient")}` });
    onSaved(r.data);
    return r.data;
  };
  const send = async () => {
    const c = await save();
    if (!c) return;
    if (!confirm(`Send "${c.subject}" to ${plural(c.recipients, "investor")}${email ? " (portal + email)" : ""}?`)) return;
    setBusy("send");
    const r = await callTool<{ pendingApproval?: boolean; message?: string }>("send_communication", { communicationId: c.id });
    setBusy(null);
    if (!r.ok) return setFlash({ tone: "red", text: r.error });
    if (r.data.pendingApproval) return setFlash({ tone: "amber", text: r.data.message ?? "Waiting for approval." });
    onSent();
  };
  const discard = async () => {
    if (!comm || !confirm("Discard this draft?")) return;
    const r = await callTool("delete_communication_draft", { communicationId: comm.id });
    if (!r.ok) return setFlash({ tone: "red", text: r.error });
    onDiscarded();
  };

  if (readOnly && comm)
    return (
      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <p className="text-[12px] text-muted">
            Sent {comm.sentAt ? fdate(comm.sentAt) : ""} by <ActorChip actor={comm.sentBy ?? comm.createdBy} /> · {comm.channels.email ? "portal + email" : "portal"}
          </p>
          <h2 className="mt-2 text-lg font-semibold text-ink">{comm.subject}</h2>
          <Markdown className="mt-3 text-[13px]">{comm.body}</Markdown>
        </Card>
        <Card className="p-5">
          <SectionTitle>Recipients · {comm.recipients}</SectionTitle>
          <p className="mb-2 text-[12px] text-muted">{comm.audience}</p>
          <ul className="space-y-1 text-[13px]">
            {comm.recipientInvestorIds.slice(0, 40).map((id) => (
              <li key={id}>{investors?.find((i) => i.id === id)?.name ?? id}</li>
            ))}
            {comm.recipientInvestorIds.length > 40 && <li className="text-muted">and {comm.recipientInvestorIds.length - 40} more</li>}
          </ul>
        </Card>
      </div>
    );

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
      <div className="space-y-5">
        <Card className="space-y-3 p-5">
          <Field label="Subject">
            <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Q3 reports are available" />
          </Field>
          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="text-[13px] font-medium text-ink-soft">Message</span>
              <button className="text-[12px] text-accent hover:underline" onClick={() => setPreview((v) => !v)}>
                {preview ? "Edit" : "Preview"}
              </button>
            </div>
            {preview ? <Markdown className="min-h-[220px] rounded-md border border-line p-3 text-[13px]">{body || "_Nothing yet_"}</Markdown> : <Textarea rows={11} value={body} onChange={(e) => setBody(e.target.value)} placeholder={"Dear investor,\n\n…\n\nKind regards,\nNordhavn Private Markets"} />}
            <p className="mt-1 text-[12px] text-muted">Markdown. Shown in each recipient&apos;s notifications{email ? " and emailed to them" : ""}.</p>
          </div>
          <label className="flex items-center gap-2 text-[13px] text-ink-soft">
            <input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} /> Also send by email (simulated — appears in the Outbox)
          </label>
          {flash && <Alert tone={flash.tone}>{flash.text}</Alert>}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <div>
              {comm && (
                <Button variant="ghost" size="sm" onClick={discard}>
                  <Trash2 size={13} /> Discard
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button onClick={save} busy={busy === "save"} disabled={subject.trim().length < 3 || body.trim().length < 3}>
                Save draft
              </Button>
              <Button variant="primary" onClick={send} busy={busy === "send"} disabled={subject.trim().length < 3 || body.trim().length < 3 || !rec?.count}>
                <Send size={14} /> Send to {rec ? plural(rec.count, "investor") : "…"}
              </Button>
            </div>
          </div>
        </Card>
        <Card className="border-accent-line bg-accent-soft/30 p-5">
          <p className="flex items-center gap-2 text-[13px] font-medium text-ink">
            <Sparkles size={14} className="text-accent" /> Draft with AI
          </p>
          <p className="mt-1 text-[13px] text-muted">Describe what to say; the Investor Communications agent writes the draft (using portfolio and fund facts) and saves it under Drafts. It never sends.</p>
          <Textarea className="mt-2" rows={2} value={aiBrief} onChange={(e) => setAiBrief(e.target.value)} placeholder="Tell Helix VIII holders that capital call 7 is coming in two weeks and what it is for" />
          <div className="mt-2">
            <AgentButton
              agentId="investor-communications"
              label="Draft communication"
              variant="primary"
              task={`Draft a communication to investors: ${aiBrief || "(see the recipient filter)"}.\nRecipient filter to use: ${JSON.stringify(cleaned)} (${rec?.description ?? ""}, ${rec?.count ?? "?"} recipients). Email channel: ${email ? "on" : "off"}. Save it with save_communication_draft${comm ? ` (communicationId ${comm.id})` : ""}. Do not send it.`}
            />
          </div>
        </Card>
      </div>

      <Card className="h-fit p-5">
        <SectionTitle actions={<span className="flex items-center gap-1 text-[13px] font-medium text-ink"><Users size={13} /> {rec?.count ?? "…"}</span>}>Recipients</SectionTitle>
        <p className="mb-3 text-[12px] text-muted">{rec?.description ?? "All criteria must match."}</p>
        <div className="space-y-3">
          <Field label="Holders of">
            <Select
              value=""
              onChange={(e) => e.target.value && set("opportunityIds", [...(filter.opportunityIds ?? []), e.target.value])}
            >
              <option value="">Add a fund…</option>
              {(opps ?? []).filter((o) => !filter.opportunityIds?.includes(o.id)).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
            {(filter.opportunityIds ?? []).length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {filter.opportunityIds!.map((id) => (
                  <Pill key={id} tone="blue">
                    {opps?.find((o) => o.id === id)?.name ?? id}
                    <button className="ml-1" onClick={() => set("opportunityIds", filter.opportunityIds!.filter((x) => x !== id))} aria-label="Remove">
                      ×
                    </button>
                  </Pill>
                ))}
              </div>
            )}
          </Field>
          <Field label="Investor status">
            <MultiChips options={STATUSES} value={filter.status ?? []} onChange={(v) => set("status", v)} />
          </Field>
          <Field label="Accounts in">
            <MultiChips options={ACCOUNT_STATUSES} value={filter.accountStatus ?? []} onChange={(v) => set("accountStatus", v)} render={(v) => v.replace(/_/g, " ")} />
          </Field>
          <Field label="Segment">
            <MultiChips options={SEGMENTS} value={filter.segment ?? []} onChange={(v) => set("segment", v)} />
          </Field>
          <Field label="Country">
            <MultiChips options={Object.keys(COUNTRY_NAME).slice(0, 6)} value={filter.country ?? []} onChange={(v) => set("country", v)} render={(c) => `${flag(c)} ${c}`} />
          </Field>
          <Field label="Risk profile">
            <MultiChips options={RISKS} value={filter.riskProfile ?? []} onChange={(v) => set("riskProfile", v)} render={(r) => RISK_LABEL[r]} />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Type">
              <Select value={filter.type ?? ""} onChange={(e) => set("type", e.target.value || undefined)}>
                <option value="">Any</option>
                <option value="person">Persons</option>
                <option value="organization">Organizations</option>
              </Select>
            </Field>
            <Field label="Advisor">
              <Select value={filter.advisor ?? ""} onChange={(e) => set("advisor", e.target.value || undefined)}>
                <option value="">Any</option>
                {ADVISORS.map((a) => (
                  <option key={a.username} value={a.username}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Only these investors" hint="Optional — narrows the filter">
            <Select value="" onChange={(e) => e.target.value && set("investorIds", [...(filter.investorIds ?? []), e.target.value])}>
              <option value="">Add an investor…</option>
              {(investors ?? []).filter((i) => !filter.investorIds?.includes(i.id)).map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </Select>
            {(filter.investorIds ?? []).length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {filter.investorIds!.map((id) => (
                  <Pill key={id}>
                    {investors?.find((i) => i.id === id)?.name ?? id}
                    <button className="ml-1" onClick={() => set("investorIds", filter.investorIds!.filter((x) => x !== id))} aria-label="Remove">
                      ×
                    </button>
                  </Pill>
                ))}
              </div>
            )}
          </Field>
          <button className="text-[12px] text-accent hover:underline" onClick={() => setFilter({})}>
            Clear filter (all investors)
          </button>
        </div>
        <div className="mt-4 max-h-64 overflow-y-auto border-t border-line pt-3">
          {rec?.recipients.slice(0, 50).map((r) => (
            <div key={r.id} className="flex items-center justify-between py-1 text-[12px]">
              <span className="truncate text-ink-soft">{r.name}</span>
              <span className="shrink-0 text-faint">
                {flag(r.country)} {r.status}
              </span>
            </div>
          ))}
          {rec && rec.count > 50 && <p className="pt-1 text-[12px] text-muted">and {rec.count - 50} more</p>}
          {rec && rec.count === 0 && <p className="text-[12px] text-muted">No investors match this filter.</p>}
        </div>
      </Card>
    </div>
  );
}

export default function Page_() {
  return (
    <Suspense fallback={<Spinner />}>
      <CommunicationsPage />
    </Suspense>
  );
}
