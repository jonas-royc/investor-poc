"use client";

// Area A — shared pieces of the investor portal pages: tool result types, the investment card
// (feature map portfolio-investment-cards), the document viewer (PDF + AI summary, marks read), small helpers.

import { Download, ExternalLink, FileText, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { usePortalContext } from "@/components/portal";
import { Modal, Pill, StatusPill, fdate, money, mult, pct } from "@/components/ops";
import { Markdown, callTool, cn } from "@/components/ui";
import { BASE } from "@/lib/base";
import { DOCUMENT_CATEGORY_LABELS, TRANSACTION_TYPE_LABELS, type Approval, type BankAccount, type DocumentCategory, type HoldingMetrics, type TransactionType } from "@/lib/portal/types";
import { DocumentSummarySlot } from "./ai-slots";

// ---------- tool result types ----------

export interface HoldingCardData {
  id: string;
  accountId: string;
  account: string;
  opportunityId: string;
  opportunity: string;
  shortName: string;
  manager?: string;
  assetClass: string;
  structure: "closed_end" | "evergreen";
  shareClass?: string;
  currency: string;
  commitment: number;
  paidIn: number;
  unfunded: number;
  distributed: number;
  nav: number;
  units: number;
  navPerUnit: number | null;
  gain: number;
  metrics: HoldingMetrics;
  inceptionDate: string;
  valuationDate: string;
  status: string;
  nextCall: { id: string; amount: number; dueDate: string; status: string } | null;
}

export interface Allocation {
  label: string;
  valueEur: number;
  pct: number;
}

export interface PortfolioSummary {
  investor: { id: string; name: string; advisor: string; riskProfile: string };
  account: { id: string; number: string; name: string } | null;
  asOf: string;
  holdingsCount: number;
  totals: { currency: string; commitment: number; called: number; distributed: number; nav: number; unfunded: number }[];
  totalsEur: { nav: number; commitment: number; paidIn: number; distributed: number; unfunded: number; gain: number };
  approximate: boolean;
  fx: { base: string; rates: Record<string, number>; note: string };
  performance: { tvpi: number | null; dpi: number | null; irr: number | null; distributionsLast12mEur: number; distributionsYtdEur: number; callsPaidYtdEur: number };
  allocation: Record<"byAssetClass" | "byFund" | "byCurrency" | "byAccount" | "byStructure", Allocation[]>;
  valueHistory: { date: string; valueEur: number; paidInEur: number; distributedEur: number }[];
  holdings: HoldingCardData[];
  pendingSubscriptions: { id: string; opportunityId: string; opportunity: string; account: string; amount: number; currency: string; status: string; href: string; updatedAt: string }[];
  upcomingCalls: { id: string; holdingId: string; opportunity: string; account: string; amount: number; currency: string; dueDate: string; status: string; noticeDocId?: string; description: string }[];
}

export interface CashFlowRow {
  id: string;
  holdingId: string;
  accountId: string;
  account: string;
  opportunityId: string;
  opportunity: string;
  type: TransactionType;
  direction: "in" | "out";
  date: string;
  dueDate?: string;
  amount: number;
  signedAmount: number;
  currency: string;
  status: string;
  noticeDocId?: string;
  description: string;
  number?: number;
}

export interface CashFlows {
  investorId: string;
  summary: { currency: string; paidIn: number; received: number; net: number; upcoming: number; overdue: number }[];
  byYear: { year: string; paidInEur: number; receivedEur: number; netEur: number }[];
  counts: { type: Record<string, number>; status: Record<string, number>; opportunity: Record<string, number> };
  total: number;
  rows: CashFlowRow[];
}

export interface DocRow {
  id: string;
  title: string;
  category: DocumentCategory;
  kycType?: string;
  investorId?: string;
  accountId?: string;
  account?: string;
  holdingId?: string;
  opportunityId?: string;
  opportunity?: string;
  subscriptionId?: string;
  date?: string;
  period?: string;
  uploadedAt: string;
  uploadedBy: string;
  uploadedByName?: string;
  fileId: string;
  hasSummary: boolean;
  aiSummary?: { at: string; text: string; runId?: string };
  expiresAt?: string;
  read?: boolean;
  readByMe?: boolean;
}

export interface NextAction {
  kind: string;
  priority: number;
  title: string;
  detail: string;
  href: string;
  dueDate?: string;
  amount?: number;
  currency?: string;
  refId?: string;
}

export interface ProposalView {
  id: string;
  investorId: string;
  accountId?: string;
  title: string;
  rationale: string;
  status: string;
  createdByName: string;
  createdAt: string;
  sentAt?: string;
  viewedAt?: string;
  decidedAt?: string;
  investorComment?: string;
  aiGenerated: boolean;
  items: { opportunityId: string; opportunity: string; shortName?: string; amount: number; currency: string; shareClassId?: string; note?: string; status?: string; structure?: string; assetClass?: string; riskLevel?: number }[];
}

export interface NextActions {
  investorId: string;
  name: string;
  firstName: string;
  advisor: { username: string; name: string };
  items: NextAction[];
  proposals: ProposalView[];
}

export interface AccountRowLite {
  id: string;
  number: string;
  name: string;
  accountType: string;
  entityType?: string;
  workflowKey: string;
  currency: string;
  status: string;
  completedSteps: number;
  totalSteps: number;
  openChangeRequests: number;
  kycExpiresAt?: string;
  prefillStatus?: string;
}

export interface InvestorProfile {
  id: string;
  clientNumber: string;
  name: string;
  type: "person" | "organization";
  email: string;
  phone?: string;
  country: string;
  language: string;
  advisor: string;
  advisorName: string;
  status: string;
  segment: string;
  riskProfile: string;
  investmentObjectives: string;
  liquidityNeeds: string;
  investableAssets: number;
  members: { id: string; name: string; email: string; role: string; status: string; username?: string }[];
  accounts: AccountRowLite[];
  recentActivity: { id: string; at: string; actor: { name: string; type: string }; text: string; onBehalfOfInvestor?: string; href?: string }[];
}

export type { Approval, BankAccount };

// ---------- helpers ----------

/** Tool input carrying the investor the portal shows (+ the account switcher in the user menu when set). */
export function useScope(opts: { withAccount?: boolean } = {}) {
  const { investorId, accountId } = usePortalContext();
  return { investorId, ...(opts.withAccount && accountId ? { accountId } : {}) } as { investorId?: string; accountId?: string };
}

export const eur = (n: number | null | undefined, opts: { compact?: boolean } = {}) => money(n, "EUR", opts);
export const ccy = (n: number | null | undefined, c: string, opts: { compact?: boolean; sign?: boolean } = {}) => money(n, c, opts);

export const docCategory = (c: string) => DOCUMENT_CATEGORY_LABELS[c as DocumentCategory] ?? c;
export const txnType = (t: string) => TRANSACTION_TYPE_LABELS[t as TransactionType] ?? t;

export function TxnTypePill({ type }: { type: string }) {
  const tone = type === "distribution" || type === "redemption" ? "green" : type === "capital_call" ? "blue" : type === "fee" ? "amber" : "gray";
  return <Pill tone={tone}>{txnType(type)}</Pill>;
}

export function GainValue({ value, currency, className }: { value: number; currency: string; className?: string }) {
  return <span className={cn("tabular-nums", value > 0 ? "text-primary-700" : value < 0 ? "text-red-600" : "text-gray-700", className)}>{money(value, currency, { sign: true })}</span>;
}

export function Kpi({ label, value, sub, tone, className }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "accent" | "danger"; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <p className="text-[13px] leading-5 text-gray-600">{label}</p>
      <p className={cn("mt-0.5 truncate text-xl leading-7 font-bold tabular-nums tracking-[-0.28px]", tone === "accent" ? "text-primary-700" : tone === "danger" ? "text-red-600" : "text-gray-800")}>{value}</p>
      {sub && <div className="mt-0.5 text-xs leading-4 text-gray-500">{sub}</div>}
    </div>
  );
}

const ASSET_TONE: Record<string, "green" | "blue" | "amber" | "gray" | "red"> = { "Private Equity": "blue", Infrastructure: "green", "Private Credit": "amber", Secondaries: "gray", "Real Estate": "red", "Venture Capital": "blue", "Growth Equity": "blue" };
export function AssetClassPill({ value }: { value: string }) {
  return <Pill tone={ASSET_TONE[value] ?? "gray"}>{value}</Pill>;
}

/** SRI 1–7 as bars. */
export function RiskDots({ level }: { level: number }) {
  return (
    <span className="mt-0.5 inline-flex items-center gap-0.5" title={`SRI ${level} of 7`}>
      {[1, 2, 3, 4, 5, 6, 7].map((k) => (
        <span key={k} className={cn("h-2.5 w-1.5 rounded-sm", k <= level ? (level >= 6 ? "bg-orange-600" : "bg-primary-600") : "bg-gray-300")} />
      ))}
      <span className="ml-1 font-medium text-gray-800">{level}</span>
    </span>
  );
}

export function StructurePill({ value }: { value: string }) {
  return <Pill tone={value === "evergreen" ? "green" : "gray"}>{value === "evergreen" ? "Evergreen" : "Closed-end"}</Pill>;
}

function CardMetric({ label, value, className }: { label: string; value: ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0 md:flex-[1_1_0] xl:w-36 xl:flex-none", className)}>
      <p className="text-xs leading-4 text-gray-500">{label}</p>
      <p className="truncate text-[15px] leading-6 font-medium tabular-nums text-gray-800">{value}</p>
    </div>
  );
}

/** One holding as a card: closed-end shows Commitment, Paid-in, Uncalled, NAV, Gain/(Loss); evergreen shows Invested, Units, NAV/unit, Total NAV, Gain/(Loss). */
export function InvestmentCard({ h, showAccount = true }: { h: HoldingCardData; showAccount?: boolean }) {
  const evergreen = h.structure === "evergreen";
  return (
    <Link href={`/portfolio/${h.id}`} className="block rounded-lg border border-gray-300 bg-white px-5 py-4 transition-colors hover:border-primary-300 hover:bg-primary-100/30">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[15px] font-bold text-gray-800">{h.opportunity}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
            <AssetClassPill value={h.assetClass} />
            <StructurePill value={h.structure} />
            {h.shareClass && <span>{h.shareClass}</span>}
            {showAccount && <span>· {h.account}</span>}
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-gray-500">
          {h.nextCall && (
            <Pill tone={h.nextCall.status === "overdue" ? "red" : "amber"}>
              Call {money(h.nextCall.amount, h.currency, { compact: true })} · {fdate(h.nextCall.dueDate)}
            </Pill>
          )}
          <span>NAV {fdate(h.valuationDate)}</span>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 md:flex md:gap-4">
        {evergreen ? (
          <>
            <CardMetric label="Invested" value={money(h.paidIn, h.currency)} />
            <CardMetric label="Units" value={h.units.toLocaleString("en-US", { maximumFractionDigits: 0 })} />
            <CardMetric label="NAV / unit" value={h.navPerUnit ? money(h.navPerUnit, h.currency, { cents: true }) : "—"} />
            <CardMetric label="Total NAV" value={money(h.nav, h.currency)} />
          </>
        ) : (
          <>
            <CardMetric label="Commitment" value={money(h.commitment, h.currency)} />
            <CardMetric label="Paid-in" value={money(h.paidIn, h.currency)} />
            <CardMetric label="Uncalled" value={money(h.unfunded, h.currency)} />
            <CardMetric label="NAV" value={money(h.nav, h.currency)} />
          </>
        )}
        <CardMetric label="Gain / (Loss)" value={<GainValue value={h.gain} currency={h.currency} />} />
        <CardMetric label={evergreen ? "Total return" : "TVPI · IRR"} value={evergreen ? pct(h.metrics.totalReturn) : `${mult(h.metrics.tvpi)} · ${pct(h.metrics.irr)}`} />
      </div>
    </Link>
  );
}

export function SubscriptionStatus({ status }: { status: string }) {
  return <StatusPill status={status} />;
}

// ---------- document viewer ----------

export const fileHref = (fileId: string, download = false) => `${BASE}/api/files/${fileId}${download ? "?download=1" : ""}`;

/**
 * Opens a document (inline PDF) with its plain-language AI summary and marks it read for the person viewing it.
 * Admins viewing as an investor do not mark the investor's read state (mark_document_read records who opened it).
 */
export function DocumentViewer({ doc, onClose, onRead }: { doc: DocRow | null; onClose: () => void; onRead?: (id: string) => void }) {
  const { isImpersonating } = usePortalContext();
  const [marked, setMarked] = useState<string | null>(null);
  useEffect(() => {
    if (!doc || marked === doc.id) return;
    setMarked(doc.id);
    if (!doc.readByMe) void callTool("mark_document_read", { documentId: doc.id }).then(() => onRead?.(doc.id));
  }, [doc, marked, onRead]);
  if (!doc) return null;
  return (
    <Modal
      open
      onClose={onClose}
      width="max-w-5xl"
      title={
        <span className="flex min-w-0 items-center gap-2">
          <FileText size={18} className="shrink-0 text-gray-500" />
          <span className="truncate">{doc.title}</span>
        </span>
      }
      footer={
        <>
          <a href={fileHref(doc.fileId)} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-gray-300 px-3 text-sm font-medium text-primary-600 hover:bg-primary-100">
            <ExternalLink size={14} /> Open in new tab
          </a>
          <a href={fileHref(doc.fileId, true)} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-primary-600 bg-primary-600 px-3 text-sm font-medium text-white hover:bg-primary-700">
            <Download size={14} /> Download
          </a>
        </>
      }
    >
      <div className="grid gap-5 lg:grid-cols-[1fr_300px]">
        <iframe src={fileHref(doc.fileId)} title={doc.title} className="h-[62vh] w-full rounded-md border border-gray-300 bg-gray-100" />
        <aside className="space-y-4 text-sm">
          <div className="space-y-1.5 text-[13px]">
            <p className="flex justify-between gap-3"><span className="text-gray-500">Category</span><span className="text-gray-800">{docCategory(doc.category)}</span></p>
            {doc.opportunity && <p className="flex justify-between gap-3"><span className="text-gray-500">Fund</span><span className="truncate text-right text-gray-800">{doc.opportunity}</span></p>}
            {doc.account && <p className="flex justify-between gap-3"><span className="text-gray-500">Account</span><span className="truncate text-right text-gray-800">{doc.account}</span></p>}
            <p className="flex justify-between gap-3"><span className="text-gray-500">Date</span><span className="text-gray-800">{fdate(doc.date ?? doc.uploadedAt)}</span></p>
            {doc.period && <p className="flex justify-between gap-3"><span className="text-gray-500">Period</span><span className="text-gray-800">{doc.period}</span></p>}
            {doc.uploadedByName && <p className="flex justify-between gap-3"><span className="text-gray-500">From</span><span className="text-gray-800">{doc.uploadedByName}</span></p>}
            {isImpersonating && <p className="pt-1 text-xs text-gray-500">{doc.read ? "The investor has opened this document." : "The investor has not opened this document yet."}</p>}
          </div>
          <DocumentSummarySlot documentId={doc.id} title={doc.title} hasSummary={Boolean(doc.aiSummary)} shared={!doc.investorId} />
        </aside>
      </div>
    </Modal>
  );
}

export function FieldRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-t border-gray-200 py-2.5 first:border-t-0 text-[13px]">
      <span className="text-gray-500">{label}</span>
      <span className="min-w-0 text-right text-gray-800">{children}</span>
    </div>
  );
}
