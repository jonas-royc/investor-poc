// Client-side shapes of the onboarding tools' results (get_onboarding, get_prefill, list_onboarding_pipeline).
import type { ChangeRequest, CitationVerification, CitedTextSpan, DocumentProcessing, KycDocType, KycSummary, PrecheckBrief, PrefillSuggestion, WorkflowKey } from "@/lib/portal/types";
import type { OnboardingEvaluation, RequirementLevel } from "@/lib/portal/workflows/index";

export interface KycDocRow {
  id: string;
  title: string;
  kycType?: KycDocType;
  typeLabel: string;
  fileId: string;
  mediaType: string;
  date?: string;
  uploadedAt: string;
  uploadedBy: string;
  expiresAt?: string;
  expired: boolean;
  expiring: boolean;
  outdated: boolean;
  /** Proof of address / bank statement without a readable issue date. */
  undated?: boolean;
  processing?: { step: string; mode?: string; error?: string; errorCode?: string; fieldsRead: number };
}

export type RequirementStatus = "missing" | "provided" | "expired" | "expiring" | "outdated" | "not_needed";

export interface RequirementRow {
  kind: string;
  label: string;
  description: string;
  level: RequirementLevel;
  needed: boolean;
  reason: string;
  accepts: KycDocType[];
  defaultType: KycDocType;
  status: RequirementStatus;
  note?: string;
  documents: KycDocRow[];
}

export interface OnboardingView {
  account: {
    id: string;
    number: string;
    name: string;
    investorId: string;
    investor: string;
    accountType: "individual" | "joint" | "entity";
    entityType?: string;
    workflowKey: WorkflowKey;
    workflow: { name: string; gp: string; description: string };
    currency: string;
    status: string;
    kycExpiresAt?: string;
    riskRating?: "low" | "medium" | "high";
    createdAt: string;
  };
  onboarding: { startedAt?: string; updatedAt?: string; submittedAt?: string; decidedAt?: string; gpReference?: string; daysSinceUpdate: number | null };
  evaluation: OnboardingEvaluation;
  stepData: Record<string, Record<string, unknown>>;
  changeRequests: ChangeRequest[];
  openChangeRequests: number;
  documents: { requirements: RequirementRow[]; other: KycDocRow[]; missingCount: number; missing: { kind: string; label: string; status: string }[] };
  prefill: { jobId: string; status: string; documentIds: string[]; at: string; error?: string; runId?: string; suggestions: Record<string, PrefillSuggestion>; pending: number } | null;
  kycSummary: KycSummary;
  gp: { id: string; status: string; sentAt: string; respondedAt?: string; response?: string; gpReference?: string } | null;
  precheck?: PrecheckBrief | null;
  canEdit: boolean;
  canSubmit: boolean;
  submitBlockers: string[];
  submitWarnings: string[];
  links: { investor: string; admin: string; prefill: string };
}

export interface SuggestionRow {
  key: string;
  stepId: string;
  step: string;
  field: string;
  label: string;
  value: unknown;
  display: string;
  current: unknown;
  currentDisplay: string | null;
  conflict: boolean;
  quote: string;
  sourceText?: string | null;
  spans: CitedTextSpan[];
  verification?: CitationVerification;
  status: "suggested" | "applied" | "dismissed";
  suggestedBy: "reader" | "agent";
  sourceDocId: string;
  sourceDoc: { id: string; title: string; fileId: string; kycType?: KycDocType; mediaType: string; pages: number | null } | null;
  onPath: boolean;
}

export interface PrefillDocRow {
  id: string;
  title: string;
  kycType?: KycDocType;
  typeLabel: string;
  fileId: string;
  mediaType: string;
  pages: number | null;
  expiresAt?: string;
  date?: string;
  processing?: DocumentProcessing;
  read: { mode: string; documentType: string | null; readable: boolean; values: number; persons: number } | null;
  error: string | null;
}

export interface PrefillView {
  account: { id: string; number: string; name: string; accountType: string; entityType?: string; workflowKey: WorkflowKey; status: string };
  canEdit: boolean;
  status: "queued" | "reading" | "ready" | "failed" | "applied" | null;
  jobId: string | null;
  runId: string | null;
  error: string | null;
  at: string | null;
  documents: PrefillDocRow[];
  suggestions: SuggestionRow[];
  counts: { total: number; pending: number; conflicts: number; applied: number; dismissed: number; steps: number };
}

export interface PipelineRow {
  id: string;
  number: string;
  name: string;
  investorId: string;
  investor: string;
  accountType: string;
  entityType?: string;
  workflowKey: WorkflowKey;
  status: string;
  column: "not_started" | "in_progress" | "changes_requested" | "with_gp" | "approved" | "closed";
  completed: number;
  total: number;
  /** Percent, 0..100. */
  completion: number;
  nextStepId: string;
  nextStep?: string;
  daysStalled: number;
  updatedAt: string;
  submittedAt?: string;
  openChangeRequests: number;
  missingDocuments: number;
  prefill: { status: string; pending: number } | null;
  precheck: { at: string; attention: number; consistent: number; screeningHits: number } | null;
  gpStatus?: string;
  kycExpiresAt?: string;
  riskRating?: string;
}

/** Where the wizard lives: the investor portal or the admin console (same component, different links). */
export interface WizardLinks {
  step: (stepId: string) => string;
  prefill: string;
  account: string;
}

export const investorLinks = (accountId: string): WizardLinks => ({ step: (s) => `/accounts/${accountId}/onboarding/${s}`, prefill: `/accounts/${accountId}/prefill`, account: `/settings/accounts/${accountId}` });
export const adminLinks = (accountId: string): WizardLinks => ({ step: (s) => `/admin/accounts/${accountId}/onboarding/${s}`, prefill: `/admin/accounts/${accountId}?tab=prefill`, account: `/admin/accounts/${accountId}` });
