"use client";

import { FileSignature, Pencil, Plus, Send, Sparkles, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, use, useEffect, useState } from "react";
import { AgentButton, AiBadge, InvestorLink, MultiMoney, RISK_LABEL } from "@/components/admin/shared";
import { useCopilotContext } from "@/components/portal";
import { ActorChip, Alert, Field, Input, KV, Modal, Pill, Select, StatusPill, Textarea, fdate, money, useInvestors, type OpportunityLite } from "@/components/ops";
import { Button, Card, EmptyState, Markdown, Page, SectionTitle, Spinner, callTool, useTool } from "@/components/ui";
import type { Actor, ShareClass } from "@/lib/portal/types";

interface ProposalView {
  pendingApproval?: { approvalId: string; requestedBy: string; requestedAt: string };
  id: string;
  investorId: string;
  investor: string;
  accountId?: string;
  account?: string;
  title: string;
  items: { opportunityId: string; opportunity: string; shortName?: string; amount: number; currency: string; shareClassId?: string; shareClass?: string; note?: string; minimumInvestment?: number; riskLevel?: number; status?: string; assetClass?: string; structure?: string }[];
  totals: { currency: string; amount: number }[];
  rationale: string;
  status: "draft" | "sent" | "viewed" | "accepted" | "declined";
  createdBy: Actor;
  createdAt: string;
  sentAt?: string;
  viewedAt?: string;
  decidedAt?: string;
  investorComment?: string;
  aiGenerated: boolean;
  runId?: string;
}
interface Item {
  opportunityId: string;
  shareClassId: string;
  amount: string;
  note: string;
}
interface InvestorDetail {
  id: string;
  name: string;
  riskProfile: string;
  liquidityNeeds: string;
  investableAssets: number;
  investmentObjectives: string;
  accounts: { id: string; number: string; name: string; status: string; currency: string }[];
}

function ProposalPage({ id }: { id: string }) {
  const isNew = id === "new";
  const sp = useSearchParams();
  const { data: p, error, refresh } = useTool<ProposalView>(isNew ? null : "get_proposal", { proposalId: id }, { interval: 15000 });
  const [editing, setEditing] = useState(isNew);
  const [sending, setSending] = useState(false);
  useCopilotContext(p ? { investorId: p.investorId, label: `Proposal: ${p.title} for ${p.investor} (${p.id}, ${p.status})` } : null);

  if (isNew) return <ProposalForm initialInvestorId={sp.get("investorId") ?? ""} />;
  if (error && !p) return <Page><EmptyState icon={FileSignature} title="Proposal not found">{error}</EmptyState></Page>;
  if (!p) return <Spinner />;
  if (editing) return <ProposalForm proposal={p} onDone={() => (setEditing(false), refresh())} />;

  return (
    <Page>
      <Link href="/admin/proposals" className="text-[13px] text-muted hover:text-ink">
        ← Proposals
      </Link>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-gray-800">{p.title}</h1>
            <StatusPill status={p.status} />
            {p.pendingApproval && <StatusPill status="pending" label="Awaiting approval" />}
            {p.aiGenerated && <AiBadge title="Drafted by an AI agent — review before sending" />}
          </div>
          <p className="mt-1 text-sm text-gray-600">
            for <InvestorLink id={p.investorId} name={p.investor} />
            {p.account ? ` · ${p.account}` : ""} · prepared by <ActorChip actor={p.createdBy} /> {fdate(p.createdAt)}
          </p>
        </div>
        {p.status === "draft" && !p.pendingApproval && (
          <div className="flex gap-2">
            <Button onClick={() => setEditing(true)}>
              <Pencil size={14} /> Edit
            </Button>
            <Button variant="primary" onClick={() => setSending(true)}>
              <Send size={14} /> Send to investor
            </Button>
          </div>
        )}
      </div>

      {p.pendingApproval && (
        <Alert tone="green" className="mt-4">
          Sending is waiting for a second approver (four-eyes) — requested by {p.pendingApproval.requestedBy} {fdate(p.pendingApproval.requestedAt)}. Another advisor approves it under{" "}
          <Link href="/admin/approvals" className="underline">Approvals</Link>; the proposal goes to the investor then.
        </Alert>
      )}
      {p.status === "draft" && p.aiGenerated && !p.pendingApproval && (
        <Alert tone="amber" className="mt-4">
          An AI agent drafted this proposal{p.runId ? (
            <>
              {" "}(<Link href={`/admin/runs/${p.runId}`} className="underline">see the run</Link>)
            </>
          ) : null}. Check the amounts and the rationale before you send it — the investor sees exactly what is below.
        </Alert>
      )}
      {p.investorComment && (
        <Alert tone={p.status === "accepted" ? "green" : "amber"} className="mt-4">
          {p.investor} {p.status === "accepted" ? "accepted" : p.status === "declined" ? "declined" : "commented"}
          {p.decidedAt ? ` on ${fdate(p.decidedAt)}` : ""}: &ldquo;{p.investorComment}&rdquo;
        </Alert>
      )}

      <div className="mt-6 grid gap-5 md:grid-cols-3">
        <div className="space-y-5 md:col-span-2">
          <Card className="p-5">
            <SectionTitle actions={<MultiMoney items={p.totals} compact={false} className="text-[13px] font-medium" />}>Proposed investments</SectionTitle>
            <ul className="divide-y divide-line">
              {p.items.map((it) => (
                <li key={it.opportunityId} className="py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <Link href={`/admin/opportunities/${it.opportunityId}`} className="font-medium text-ink hover:underline">
                        {it.opportunity}
                      </Link>
                      <p className="text-[12px] text-muted">
                        {it.assetClass} · {it.structure === "evergreen" ? "Evergreen" : "Closed-end"}
                        {it.shareClass ? ` · ${it.shareClass}` : ""} · SRI {it.riskLevel} · min {money(it.minimumInvestment ?? 0, it.currency, { compact: true })}
                      </p>
                    </div>
                    <span className="text-right font-medium tabular-nums text-ink">{money(it.amount, it.currency)}</span>
                  </div>
                  {it.note && <p className="mt-1.5 text-[13px] text-ink-soft">{it.note}</p>}
                </li>
              ))}
            </ul>
          </Card>
          <Card className="p-5">
            <SectionTitle>Rationale</SectionTitle>
            <Markdown className="text-[13px]">{p.rationale}</Markdown>
          </Card>
        </div>
        <div className="space-y-5">
          <Card className="p-5">
            <SectionTitle>Timeline</SectionTitle>
            <KV
              items={[
                ["Created", fdate(p.createdAt)],
                ["Sent", p.sentAt ? fdate(p.sentAt) : "—"],
                ["Opened by investor", p.viewedAt ? fdate(p.viewedAt) : "—"],
                ["Decided", p.decidedAt ? fdate(p.decidedAt) : "—"],
              ]}
            />
          </Card>
          <Card className="p-5">
            <SectionTitle>What the investor sees</SectionTitle>
            <p className="text-[13px] text-muted">
              {p.status === "draft"
                ? "Nothing yet — drafts are hidden from the investor. Sending puts it in their portal under Opportunities, with a notification and an email."
                : "The proposal is in their portal under Opportunities. They can accept it (which starts a pre-filled subscription) or decline with a comment."}
            </p>
          </Card>
        </div>
      </div>
      <SendModal open={sending} onClose={() => setSending(false)} p={p} onSent={() => refresh()} />
    </Page>
  );
}

function SendModal({ open, onClose, p, onSent }: { open: boolean; onClose: () => void; p: ProposalView; onSent: (queued: boolean) => void }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    const r = await callTool<{ pendingApproval?: boolean; message?: string }>("send_proposal", { proposalId: p.id, message: message || undefined });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    onSent(Boolean(r.data.pendingApproval));
    onClose();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Send "${p.title}" to ${p.investor}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={go} busy={busy}>
            <Send size={14} /> Send proposal
          </Button>
        </>
      }
    >
      {error && <Alert className="mb-3">{error}</Alert>}
      <p className="mb-3 text-[13px] text-muted">
        {p.investor} gets a notification and an email, and the proposal appears in their portal. Total <MultiMoney items={p.totals} compact={false} />.
      </p>
      <Field label="Cover note (optional, in the email)">
        <Textarea rows={3} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={`Dear ${p.investor.split(" ")[0]}, following our conversation…`} />
      </Field>
    </Modal>
  );
}

// ---------- Create / edit form ----------

function ProposalForm({ proposal, initialInvestorId = "", onDone }: { proposal?: ProposalView; initialInvestorId?: string; onDone?: () => void }) {
  const router = useRouter();
  const investors = useInvestors();
  const { data: opps } = useTool<OpportunityLite[]>("list_opportunities", {}, { interval: 0 });
  const [investorId, setInvestorId] = useState(proposal?.investorId ?? initialInvestorId);
  const { data: inv } = useTool<InvestorDetail>(investorId ? "get_investor" : null, { investorId }, { interval: 0 });
  const [accountId, setAccountId] = useState(proposal?.accountId ?? "");
  const [title, setTitle] = useState(proposal?.title ?? "");
  const [items, setItems] = useState<Item[]>(proposal?.items.map((i) => ({ opportunityId: i.opportunityId, shareClassId: i.shareClassId ?? "", amount: String(i.amount), note: i.note ?? "" })) ?? [{ opportunityId: "", shareClassId: "", amount: "", note: "" }]);
  const [rationale, setRationale] = useState(proposal?.rationale ?? "");
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!proposal && !title && inv) setTitle(`Private markets proposal for ${inv.name}`);
  }, [inv, proposal, title]);

  const openOpps = (opps ?? []).filter((o) => o.status !== "closed");
  const setItem = (k: number, patch: Partial<Item>) => setItems((xs) => xs.map((x, n) => (n === k ? { ...x, ...patch } : x)));
  const valid = investorId && title.trim().length >= 3 && rationale.trim().length >= 10 && items.length > 0 && items.every((i) => i.opportunityId && Number(i.amount) > 0);

  const save = async () => {
    setBusy(true);
    setError(null);
    const payload = {
      title,
      rationale,
      items: items.map((i) => ({ opportunityId: i.opportunityId, amount: Number(i.amount), shareClassId: i.shareClassId || undefined, note: i.note || undefined })),
    };
    const r = proposal
      ? await callTool<ProposalView>("update_proposal", { proposalId: proposal.id, ...payload, accountId: accountId || null })
      : await callTool<ProposalView>("create_proposal", { investorId, accountId: accountId || undefined, ...payload });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    if (proposal) onDone?.();
    else router.replace(`/admin/proposals/${r.data.id}`);
  };

  return (
    <Page>
      <Link href={proposal ? `/admin/proposals/${proposal.id}` : "/admin/proposals"} className="text-[13px] text-muted hover:text-ink" onClick={(e) => (proposal ? (e.preventDefault(), onDone?.()) : undefined)}>
        ← {proposal ? "Back to proposal" : "Proposals"}
      </Link>
      <h1 className="mt-3 text-gray-800">{proposal ? "Edit proposal" : "New proposal"}</h1>
      <p className="mt-1 text-sm text-gray-600">Saved as a draft — the investor sees nothing until you send it.</p>
      {error && <Alert className="mt-4">{error}</Alert>}

      <div className="mt-6 grid gap-5 md:grid-cols-3">
        <div className="space-y-5 md:col-span-2">
          <Card className="space-y-3 p-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Investor">
                <Select value={investorId} onChange={(e) => (setInvestorId(e.target.value), setAccountId(""))} disabled={Boolean(proposal)}>
                  <option value="">Choose an investor…</option>
                  {(investors ?? []).map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name} ({i.clientNumber})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Account" hint="Optional">
                <Select value={accountId} onChange={(e) => setAccountId(e.target.value)} disabled={!inv}>
                  <option value="">Any / decide later</option>
                  {(inv?.accounts ?? []).map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.number} · {a.name} ({a.status})
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label="Title">
              <Input value={title} onChange={(e) => setTitle(e.target.value)} />
            </Field>
          </Card>

          <Card className="p-5">
            <SectionTitle
              actions={
                <Button size="xs" onClick={() => setItems((xs) => [...xs, { opportunityId: "", shareClassId: "", amount: "", note: "" }])} disabled={items.length >= 8}>
                  <Plus size={12} /> Add opportunity
                </Button>
              }
            >
              Opportunities
            </SectionTitle>
            <div className="space-y-4">
              {items.map((it, k) => (
                <ItemEditor key={k} item={it} opps={openOpps} onChange={(patch) => setItem(k, patch)} onRemove={items.length > 1 ? () => setItems((xs) => xs.filter((_, n) => n !== k)) : undefined} />
              ))}
            </div>
          </Card>

          <Card className="p-5">
            <SectionTitle
              actions={
                <button className="text-[13px] text-accent hover:underline" onClick={() => setPreview((v) => !v)}>
                  {preview ? "Edit" : "Preview"}
                </button>
              }
            >
              Rationale
            </SectionTitle>
            {preview ? (
              <Markdown className="min-h-[120px] text-[13px]">{rationale || "_Nothing yet_"}</Markdown>
            ) : (
              <Textarea rows={12} value={rationale} onChange={(e) => setRationale(e.target.value)} placeholder={"## Why this fits\n- …\n\n## Risks\n- …"} className="font-mono text-[12px]" />
            )}
            <p className="mt-1 text-[12px] text-muted">Markdown. Explain the fit with objectives, risk profile and liquidity, and the main risks.</p>
          </Card>

          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => (proposal ? onDone?.() : router.push("/admin/proposals"))}>
              Cancel
            </Button>
            <Button variant="primary" onClick={save} busy={busy} disabled={!valid}>
              {proposal ? "Save changes" : "Create draft"}
            </Button>
          </div>
        </div>

        <div className="space-y-5">
          {inv ? (
            <Card className="p-5">
              <SectionTitle>Suitability</SectionTitle>
              <KV
                items={[
                  ["Risk profile", <Pill key="r">{RISK_LABEL[inv.riskProfile] ?? inv.riskProfile}</Pill>],
                  ["Liquidity needs", inv.liquidityNeeds],
                  ["Investable assets", money(inv.investableAssets, "EUR", { compact: true })],
                ]}
              />
              <p className="mt-3 text-[13px] text-ink-soft">{inv.investmentObjectives}</p>
            </Card>
          ) : (
            <Card className="p-5">
              <p className="text-[13px] text-muted">Choose an investor to see their risk profile and objectives here.</p>
            </Card>
          )}
          {inv && !proposal && (
            <Card className="border-accent-line bg-accent-soft/30 p-5">
              <p className="flex items-center gap-2 text-[13px] font-medium text-ink">
                <Sparkles size={14} className="text-accent" /> Let AI draft it
              </p>
              <p className="mt-1 text-[13px] text-muted">The Opportunity Matcher picks suitable funds, sizes them against the investor&apos;s profile and writes the rationale as a draft for you to review.</p>
              <div className="mt-3">
                <AgentButton agentId="opportunity-matcher" investorId={inv.id} label="Draft with AI" variant="primary" task={`Match the open opportunities to ${inv.name} (${inv.id}) and create a proposal draft (create_proposal) with suggested amounts and a rationale for the best fit. Do not send it.`} />
              </div>
            </Card>
          )}
        </div>
      </div>
    </Page>
  );
}

function ItemEditor({ item, opps, onChange, onRemove }: { item: Item; opps: OpportunityLite[]; onChange: (p: Partial<Item>) => void; onRemove?: () => void }) {
  const { data: full } = useTool<{ shareClasses: ShareClass[]; currency: string; minimumInvestment: number }>(item.opportunityId ? "get_opportunity" : null, { opportunityId: item.opportunityId }, { interval: 0 });
  const sc = full?.shareClasses.find((c) => c.id === item.shareClassId);
  const min = sc?.min ?? full?.minimumInvestment;
  const ccy = sc?.currency ?? full?.currency ?? "EUR";
  const below = min !== undefined && Number(item.amount) > 0 && Number(item.amount) < min;
  return (
    <div className="rounded-lg border border-line p-3">
      <div className="grid gap-3 sm:grid-cols-[2fr_1.3fr_1fr_auto]">
        <Field label="Opportunity">
          <Select value={item.opportunityId} onChange={(e) => onChange({ opportunityId: e.target.value, shareClassId: "" })}>
            <option value="">Choose…</option>
            {opps.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
                {o.status === "upcoming" ? " (upcoming)" : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Share class">
          <Select value={item.shareClassId} onChange={(e) => onChange({ shareClassId: e.target.value })} disabled={!full}>
            <option value="">Default</option>
            {(full?.shareClasses ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {c.currency}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={`Amount (${ccy})`} hint={min !== undefined ? `min ${money(min, ccy, { compact: true })}` : undefined}>
          <Input type="number" min={0} step={1000} value={item.amount} onChange={(e) => onChange({ amount: e.target.value })} />
        </Field>
        <div className="flex items-end pb-1">
          {onRemove && (
            <button onClick={onRemove} className="rounded p-1.5 text-faint hover:bg-subtle hover:text-danger" aria-label="Remove">
              <Trash2 size={14} />
            </button>
          )}
        </div>
      </div>
      {below && <p className="mt-1 text-[12px] text-warn">Below the minimum investment of {money(min!, ccy)}.</p>}
      <Input className="mt-2" value={item.note} onChange={(e) => onChange({ note: e.target.value })} placeholder="Why this fund and this size (one or two sentences)" />
    </div>
  );
}

export default function Page_({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Suspense fallback={<Spinner />}>
      <ProposalPage id={id} />
    </Suspense>
  );
}
