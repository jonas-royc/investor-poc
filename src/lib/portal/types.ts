// Domain types for the Nordhavn Investor Portal. Client-safe: no server imports.
//
// A deliberately simplified model of the ROYC investor & admin portal for ONE distribution partner (Nordhavn Private
// Bank): flat collections, small embedded sub-objects, amounts in the holding / opportunity currency.
// This file is the COMPLETE data model of SPEC §7 — area agents should rarely need to add types. When you do, add
// optional fields (older data files must still load) and keep the file client-safe.

export type Currency = "EUR" | "USD" | "GBP" | "CHF" | "SEK" | "DKK" | "NOK";
export type ISODate = string; // YYYY-MM-DD
export type ISODateTime = string; // full ISO timestamp

// =====================================================================
// Actors, activity, audit
// =====================================================================

export interface Actor {
  type: "user" | "agent" | "api" | "system";
  /** username, agent id, API key id, or "seed"/"system" */
  id: string;
  /** Display name ("Mette Kjær", "Onboarding Prefill", "Nordhavn API client"). */
  name: string;
  /** The user (username) an agent or API client acts for. Their role decides the access scope (src/lib/portal/access.ts). */
  onBehalfOf?: string;
  runId?: string;
}

/** A timestamped entry in an entity's activity feed (investor, account, subscription …). */
export interface ActivityEntry {
  id: string;
  at: ISODateTime;
  actor: Actor;
  kind: string;
  text: string;
  /** Free text the actor gave (reason, message, note). */
  note?: string;
  /** Set when an admin (or an agent acting for an admin) did this for the investor: "Mette Kjær (your advisor) … on your behalf". */
  onBehalfOfInvestor?: string;
  /** Optional link (in-app path) for the feed. */
  href?: string;
}

export interface AuditEvent {
  id: string;
  at: ISODateTime;
  actor: Actor;
  action: string;
  entity: string;
  entityId?: string;
  /** Investor the event concerns (for filters and the investor activity feed). */
  investorId?: string;
  /** Set when an admin-scoped actor acted for this investor (SPEC §5 "acting on behalf"). */
  onBehalfOfInvestor?: string;
  summary: string;
  approvedBy?: Actor;
  changes?: { field: string; from: unknown; to: unknown }[];
  prevHash?: string;
  hash?: string;
}

// =====================================================================
// Investors (client profiles)
// =====================================================================

export type InvestorProfileType = "person" | "organization";
export type InvestorStatus = "invited" | "onboarding" | "active" | "inactive";
export type RiskProfile = "conservative" | "balanced" | "growth" | "aggressive";
export type Segment = "Private Banking" | "Wealth Management" | "Family Office" | "Institutional";

export interface InvestorMember {
  id: string;
  name: string;
  email: string;
  /** owner: full access · viewer: read-only · signatory: can sign subscriptions. */
  role: "owner" | "viewer" | "signatory";
  /** Linked login (username), if they have one. */
  username?: string;
  status: "active" | "pending";
}

export interface Investor {
  id: string; // inv_…
  /** Client number at Nordhavn, e.g. NH-1042 (account numbers append -01, -02 …). */
  clientNumber: string;
  name: string;
  type: InvestorProfileType;
  email: string;
  phone?: string;
  /** ISO 3166 alpha-2 (DK, SE, NO, DE, CH, GB …). */
  country: string;
  language: "en" | "da" | "sv" | "no" | "de";
  /** Admin username of the relationship manager (every admin can still administer every investor). */
  advisor: string;
  status: InvestorStatus;
  segment: Segment;
  riskProfile: RiskProfile;
  investmentObjectives: string;
  liquidityNeeds: "low" | "medium" | "high";
  /** Approximate investable assets in EUR. */
  investableAssets: number;
  notes?: string;
  tags: string[];
  /** People linked to an organization profile (and co-holders of a person profile). */
  members: InvestorMember[];
  /** Login username of the investor (person profiles), if any. */
  username?: string;
  createdAt: ISODateTime;
  lastLoginAt?: ISODateTime;
  /** Investor-facing activity feed ("Mette Kjær (your advisor) … on your behalf"). Newest last. */
  activity: ActivityEntry[];
  /** Latest AI summary card on the admin investor page ("what changed, what needs attention"). Area D. */
  aiSummary?: { at: ISODateTime; text: string; runId?: string };
}

// =====================================================================
// Investment accounts & onboarding (KYC)
// =====================================================================

export type AccountType = "individual" | "joint" | "entity";
export type EntityType =
  | "company"
  | "trust"
  | "foundation"
  | "partnership"
  | "pension_fund"
  | "government_body"
  | "financial_intermediary"
  | "other";
export type WorkflowKey = "royc" | "isquared-aut";
export type AccountStatus = "draft" | "onboarding" | "submitted" | "changes_requested" | "approved" | "rejected" | "inactive";

export interface ChangeRequest {
  id: string;
  at: ISODateTime;
  /** Display name / username of the requester (GP reviewer or advisor). */
  by: string;
  message: string;
  /** "stepId" or "stepId.field" the request concerns. */
  fields?: string[];
  resolvedAt?: ISODateTime;
  investorNote?: string;
}

export interface PrefillSuggestion {
  value: unknown;
  sourceDocId: string;
  quote: string;
  /** Verification of the cited value against the document text (see documents/verify-cited-value.ts). */
  verification?: CitationVerification;
  /** Set once applied to stepData, or dismissed by the investor/admin. */
  status?: "suggested" | "applied" | "dismissed";
  /** Area B (optional): the value as the document prints it, the highlighted text items, and who suggested it. */
  sourceText?: string | null;
  spans?: CitedTextSpan[];
  suggestedBy?: "reader" | "agent";
  /** Area B (optional): the answer that was already saved when the suggestion was made (a conflict when it differs). */
  existingValue?: unknown;
}

export interface OnboardingPrefill {
  jobId: string;
  status: "queued" | "reading" | "ready" | "failed" | "applied";
  /** Documents (doc_…) read for the prefill. */
  documentIds: string[];
  /** "stepId.field" → suggestion. */
  suggestions: Record<string, PrefillSuggestion>;
  runId?: string;
  error?: string;
  at: ISODateTime;
}

export interface PrecheckFinding {
  id: string;
  /** attention: needs a look · consistent: checked and fine · info. */
  level: "attention" | "consistent" | "info";
  category: "completeness" | "consistency" | "expiry" | "ubo" | "pep" | "sanctions" | "tax" | "other";
  title: string;
  detail: string;
  /** Citations into documents (doc id + quote) or answers ("stepId.field"). */
  citations?: { documentId?: string; field?: string; quote: string }[];
}

/** The KYC pre-check brief the KYC Pre-check agent writes onto an account (Area D, SPEC §8.2.2). */
export interface PrecheckBrief {
  at: ISODateTime;
  by: Actor;
  runId?: string;
  summary: string;
  findings: PrecheckFinding[];
  /** Simulated sanctions / PEP name screening results. */
  screening?: { name: string; result: "clear" | "possible_match" | "match"; list?: string; note?: string }[];
}

export interface Onboarding {
  /** stepId → the step's answers (shape owned by Area B; see onboarding workflows). */
  stepData: Record<string, Record<string, unknown>>;
  completedStepIds: string[];
  /** The current step sequence for this account (computed from workflowKey + answers, stored for convenience). */
  sequence: string[];
  startedAt?: ISODateTime;
  /** Last time anyone changed the onboarding (stalled detection). */
  updatedAt?: ISODateTime;
  submittedAt?: ISODateTime;
  decidedAt?: ISODateTime;
  changeRequests: ChangeRequest[];
  /** Reference the GP gave the KYC package (GpExchange). */
  gpReference?: string;
  prefill?: OnboardingPrefill;
  precheck?: PrecheckBrief;
  /** Area B (optional): version of the step-data shape (legacy seeded answers are upgraded once to the workflow specs). */
  specVersion?: number;
}

export interface UboSummary {
  name: string;
  pct: number;
  country?: string;
  pep?: boolean;
  dateOfBirth?: ISODate;
}

/** Derived KYC facts shown on account pages and used by agents (kept in sync by Area B when stepData changes). */
export interface KycSummary {
  holderNames: string[];
  taxResidencies: { country: string; tin?: string }[];
  pep: boolean;
  pepDetails?: string;
  sourceOfWealth?: string;
  /** e.g. "Professional investor (MiFID II)", "Retail – well-informed", "Semi-professional (AIFMG)". */
  investorCategory?: string;
  professionalStatus?: "retail" | "elective_professional" | "per_se_professional" | "semi_professional" | "well_informed";
  ubos: UboSummary[];
  controllingPersons: { name: string; role: string; country?: string }[];
  bankAccount?: { bankName: string; iban: string; bic?: string; holder: string; currency?: Currency };
  usPerson?: boolean;
  dateOfBirth?: ISODate;
  nationality?: string;
  address?: string;
  /** Entities: registration number and country of incorporation. */
  registrationNumber?: string;
  incorporationCountry?: string;
}

export interface BankAccount {
  id: string;
  bankName: string;
  iban: string;
  bic?: string;
  holder: string;
  currency: Currency;
  primary: boolean;
  verified?: boolean;
}

export interface AccountAccess {
  username?: string;
  email?: string;
  name?: string;
  role: "owner" | "viewer" | "signatory";
  status: "active" | "pending";
  invitedAt?: ISODateTime;
}

export interface InvestmentAccount {
  id: string; // acc_…
  /** Display number, e.g. NH-1042-01. */
  number: string;
  investorId: string;
  /** Account holder name (person, joint holders or entity name). */
  name: string;
  accountType: AccountType;
  entityType?: EntityType;
  workflowKey: WorkflowKey;
  currency: Currency;
  status: AccountStatus;
  onboarding: Onboarding;
  kycSummary: KycSummary;
  riskRating?: "low" | "medium" | "high";
  bankAccounts: BankAccount[];
  /** Document ids (doc_…) attached to the account (KYC documents etc.). */
  documents: string[];
  kycExpiresAt?: ISODate;
  access: AccountAccess[];
  createdAt: ISODateTime;
  createdBy?: Actor;
  activity: ActivityEntry[];
}

// =====================================================================
// Opportunities (GP catalogue)
// =====================================================================

export type AssetClass = "Private Equity" | "Infrastructure" | "Private Credit" | "Secondaries" | "Real Estate" | "Venture Capital" | "Growth Equity";
export type FundStructure = "closed_end" | "evergreen";
export type OpportunityStatus = "open" | "upcoming" | "closed";

export interface ShareClass {
  id: string;
  name: string;
  currency: Currency;
  min: number;
  /** Annual management fee, e.g. 0.015 for 1.5%. */
  managementFee: number;
  subscriptionFee?: number;
  distributionFee?: number;
  /** Who may subscribe: e.g. "Professional investors", "All eligible investors". */
  eligibility?: string;
}

export interface Opportunity {
  id: string; // opp_…
  name: string;
  shortName: string;
  manager: string;
  assetClass: AssetClass;
  structure: FundStructure;
  currency: Currency;
  minimumInvestment: number;
  status: OpportunityStatus;
  /** Subscription workflow at the GP. */
  workflowKey: WorkflowKey;
  tagline: string;
  overview: string; // markdown
  highlights: string[];
  keyTerms: { label: string; value: string }[];
  faq: { q: string; a: string }[];
  fees: string;
  targetReturn: string;
  targetSize: string;
  closingDate?: ISODate;
  vintage?: number;
  shareClasses: ShareClass[];
  /** Evergreen: monthly NAV per unit. */
  navHistory: { date: ISODate; nav: number }[];
  /** Data room document ids (doc_… with category data_room). */
  documents: string[];
  /** SRI 1–7. */
  riskLevel: number;
  liquidity: string;
  suitability: string;
  /** e.g. "professional investors only"; used by the suitability matcher. */
  eligibility: "all" | "professional" | "semi_professional";
  sfdr?: "Article 6" | "Article 8" | "Article 9";
  geography?: string;
  dealingFrequency?: string; // evergreen
  noticePeriodDays?: number; // evergreen redemptions
}

// =====================================================================
// Subscriptions, holdings, transactions, redemptions
// =====================================================================

export type SubscriptionStatus = "draft" | "awaiting_signature" | "signed" | "submitted_to_gp" | "accepted" | "rejected" | "cancelled" | "expired";

export interface SubscriptionSteps {
  investmentDetails?: { amount?: number; shareClassId?: string; currency?: Currency; dealingDate?: ISODate };
  sourceOfFunds?: { source?: string; description?: string; originCountry?: string };
  bankAccount?: { bankAccountId?: string; iban?: string; bankName?: string; holder?: string };
  /** isquared-aut professional screening answers (Area A/B). */
  professionalScreening?: Record<string, unknown>;
  documentsAcknowledged?: { documentId: string; at: ISODateTime }[];
  signatories?: { name: string; email: string; username?: string; signedAt?: ISODateTime }[];
  declarations?: Record<string, boolean>;
  [step: string]: unknown;
}

export interface Subscription {
  id: string; // sub_…
  accountId: string;
  investorId: string;
  opportunityId: string;
  shareClassId: string;
  amount: number;
  currency: Currency;
  status: SubscriptionStatus;
  steps: SubscriptionSteps;
  /** Current wizard step id (Area A). */
  currentStep?: string;
  signedAt?: ISODateTime;
  signedBy?: string;
  submittedAt?: ISODateTime;
  gpStatus?: GpExchangeStatus;
  gpReference?: string;
  /** Who prepared it: the investor, an admin on their behalf, or an agent. */
  createdBy: Actor;
  createdAt: ISODateTime;
  updatedAt?: ISODateTime;
  expiresAt?: ISODate;
  cancelledReason?: string;
  proposalId?: string;
  /** Holding created when the GP accepted it. */
  holdingId?: string;
  activity: ActivityEntry[];
}

export interface HoldingMetrics {
  tvpi: number | null;
  dpi: number | null;
  rvpi: number | null;
  /** Approximate IRR from the cash flows (XIRR). */
  irr: number | null;
  /** Evergreen: total return since inception (NAV + distributions − paid-in) / paid-in. */
  totalReturn: number | null;
  calledPct: number | null;
}

export interface Holding {
  id: string; // hld_…
  accountId: string;
  investorId: string;
  opportunityId: string;
  shareClassId: string;
  commitment: number;
  called: number;
  distributed: number;
  nav: number;
  units: number;
  /** Closed-end: commitment − called (recallable distributions ignored). Evergreen: 0. */
  unfunded: number;
  costBasis: number;
  currency: Currency;
  inceptionDate: ISODate;
  valuationDate: ISODate;
  status: "active" | "redeemed" | "transferred";
  subscriptionId?: string;
  /** Computed when written (see computeHoldingMetrics in common.ts). */
  metrics: HoldingMetrics;
  /** Quarterly NAV history of this holding (closed-end) for charts. */
  navHistory?: { date: ISODate; nav: number }[];
}

export type TransactionType = "capital_call" | "distribution" | "subscription" | "redemption" | "fee" | "equalization";
export type TransactionStatus = "scheduled" | "due" | "paid" | "overdue" | "settled";

export interface Transaction {
  id: string; // txn_…
  holdingId: string;
  accountId: string;
  investorId: string;
  opportunityId: string;
  type: TransactionType;
  date: ISODate;
  dueDate?: ISODate;
  /** Positive amount; the type gives the direction (calls/subscriptions/fees paid in, distributions/redemptions paid out). */
  amount: number;
  currency: Currency;
  status: TransactionStatus;
  noticeDocId?: string;
  description: string;
  /** Call / distribution number within the fund (e.g. 7 for "Capital call 7"). */
  number?: number;
  /** Groups the transactions of one fund-level event (all holders' lines of capital call 7). */
  eventId?: string;
}

export interface RedemptionRequest {
  id: string; // red_…
  holdingId: string;
  accountId: string;
  investorId: string;
  opportunityId: string;
  units?: number;
  amount?: number;
  currency: Currency;
  status: "draft" | "submitted" | "accepted" | "paid" | "cancelled";
  requestedAt: ISODateTime;
  dealingDate: ISODate;
  requestedBy: Actor;
  reason?: string;
  gpReference?: string;
}

// =====================================================================
// Documents & files
// =====================================================================

export type DocumentCategory =
  | "kyc"
  | "subscription"
  | "capital_call_notice"
  | "distribution_notice"
  | "quarterly_report"
  | "annual_report"
  | "account_statement"
  | "tax"
  | "data_room"
  | "side_letter"
  | "proposal"
  | "brief"
  | "other";

export type KycDocType =
  | "passport"
  | "national_id"
  | "drivers_license"
  | "proof_of_address"
  | "certificate_of_incorporation"
  | "register_extract"
  | "shareholder_register"
  | "articles_of_association"
  | "trust_deed"
  | "foundation_charter"
  | "w8ben"
  | "w8bene"
  | "w9"
  | "bank_statement"
  | "source_of_wealth_evidence"
  | "tax_residency_certificate"
  | "authorised_signatory_list"
  | "other";

export interface PortalDocument {
  id: string; // doc_…
  title: string;
  category: DocumentCategory;
  investorId?: string;
  accountId?: string;
  holdingId?: string;
  opportunityId?: string;
  subscriptionId?: string;
  /** Bytes in data/files (see documents/files.ts). */
  fileId: string;
  kycType?: KycDocType;
  /** Username or "system"/"gp" for generated notices. */
  uploadedBy: string;
  uploadedAt: ISODateTime;
  /** Document date (report period end, notice date). */
  date?: ISODate;
  period?: string; // e.g. 2026-Q3
  /** Usernames that opened it. */
  readBy: string[];
  /** Plain-language summary (Document Explainer, Area D). `by` = who caused it (username, "system" for automations). */
  aiSummary?: { at: ISODateTime; text: string; runId?: string; by?: string; byName?: string };
  expiresAt?: ISODate;
  /** Investor-visible (false for internal admin documents such as review briefs). */
  visibleToInvestor: boolean;
  /** Processing state when a read job runs over it (prefill, classification). */
  processing?: DocumentProcessing;
}

/** An uploaded file. The bytes live in data/files/<id>; `text` is what agents and checks read. */
export interface StoredFile {
  id: string;
  name: string;
  mediaType: string;
  size: number;
  pages?: number;
  /** Plain text of the document: the file itself for text/CSV, the PDF's text layer, or an AI transcription of a scanned PDF. */
  text: string;
  textSource: "plain" | "pdf_text" | "pdf_ai" | "none";
  uploadedAt: string;
  uploadedBy: string;
  /** Where the file was uploaded (e.g. "kyc", "prefill", "message"). */
  purpose?: string;
}

/** A document read job (job_…): prefill reads, classification, summaries. Generic; areas put their result in `result`. */
export interface DocumentJob {
  id: string; // job_…
  kind: "prefill" | "classify" | "summary" | "other";
  accountId?: string;
  investorId?: string;
  documentIds: string[];
  status: "queued" | "running" | "done" | "failed";
  processing?: DocumentProcessing;
  result?: unknown;
  error?: string;
  createdBy: Actor;
  createdAt: ISODateTime;
  finishedAt?: ISODateTime;
  runId?: string;
}

// ---------- Document reads: PDF import with citations (ROYC document-citations; platform, copied) ----------

export type CitationVerification = "verified" | "ambiguous" | "unparsed" | "value-differs" | "order-differs" | "not-at-location" | "not-in-pdf" | "not-stated" | "derived" | "unverified";
export interface CitedTextSpan {
  pageIndex: number;
  itemIndex: number;
  text: string;
}
export interface DocumentCitation {
  sourceText: string | null;
  spans: CitedTextSpan[];
  verification: CitationVerification;
}
export interface CitedReadValue extends DocumentCitation {
  value: string | null;
}
export type DocumentReadMode = "cited" | "scan" | "text";
export type UploadStep = "QUEUED" | "READING" | "EXTRACTING" | "MATCHING" | "READY" | "REVIEW" | "FAILED";
export type UploadErrorCode = "UNREADABLE" | "AI_FAILED" | "TOO_LARGE" | "PASSWORD_PROTECTED" | "TOO_MANY_PAGES" | "FILE_MISSING";
export interface DocumentProcessing {
  step: UploadStep;
  mode?: DocumentReadMode;
  errorCode?: UploadErrorCode;
  failedStep?: "READING" | "EXTRACTING" | "MATCHING";
  error?: string;
  attempt: number;
  queuedAt: string;
  startedAt?: string;
  finishedAt?: string;
  textLayer?: { pages: number; items: number };
  fieldsRead?: string[];
  linesRead?: number;
  by?: string;
}

// =====================================================================
// Invites, proposals, messages, communications, outbox, notes
// =====================================================================

export type InviteStatus = "draft" | "sent" | "accepted" | "expired" | "revoked";

export interface Invite {
  id: string; // ivt_…
  email: string;
  name: string;
  /** Investor profile created for the invitee (status invited). */
  investorId: string;
  token: string;
  status: InviteStatus;
  message: string;
  subject?: string;
  sentAt?: ISODateTime;
  acceptedAt?: ISODateTime;
  expiresAt: ISODate;
  invitedBy: string;
  batchId?: string;
  /** Agent that personalised the message (Invite Assistant). */
  personalisedBy?: string;
  createdAt: ISODateTime;
  /** Username created when the invite was accepted. */
  username?: string;
  remindersSent?: number;
}

export type ProposalStatus = "draft" | "sent" | "viewed" | "accepted" | "declined";

export interface Proposal {
  id: string; // prp_…
  investorId: string;
  accountId?: string;
  title: string;
  items: { opportunityId: string; amount: number; currency: Currency; shareClassId?: string; note?: string }[];
  rationale: string; // markdown
  status: ProposalStatus;
  createdBy: Actor;
  createdAt: ISODateTime;
  sentAt?: ISODateTime;
  viewedAt?: ISODateTime;
  decidedAt?: ISODateTime;
  investorComment?: string;
  aiGenerated: boolean;
  runId?: string;
}

export interface Message {
  id: string; // msg_…
  from: string; // username (or "system")
  fromName?: string;
  fromRole: "investor" | "admin" | "agent" | "system";
  body: string;
  at: ISODateTime;
  attachments?: { documentId?: string; fileId?: string; name: string }[];
  /** Admin-only draft prepared by an agent (Inbox Triage) — not visible to the investor until sent. */
  draft?: boolean;
}

export interface MessageThread {
  id: string; // thr_…
  investorId: string;
  accountId?: string;
  subject: string;
  messages: Message[];
  status: "open" | "waiting_on_investor" | "waiting_on_advisor" | "closed";
  /** Usernames (or "advisors" for the admin team) that have unread messages. */
  unreadBy: string[];
  /** Inbox Triage classification (Area D). */
  triage?: { at: ISODateTime; intent: string; priority: "low" | "normal" | "high"; summary: string; suggestedActions?: string[]; runId?: string };
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
  assignedTo?: string;
}

export interface Communication {
  id: string; // com_…
  subject: string;
  body: string; // markdown
  recipientInvestorIds: string[];
  /** Filter used to pick recipients (kept for display). */
  recipientFilter?: Record<string, unknown>;
  channels: { platform: true; email: boolean };
  status: "draft" | "sent";
  createdBy: Actor;
  createdAt: ISODateTime;
  updatedAt?: ISODateTime;
  sentAt?: ISODateTime;
  sentBy?: Actor;
  aiGenerated?: boolean;
}

export type OutboxKind =
  | "invite"
  | "invite_reminder"
  | "onboarding_reminder"
  | "kyc_changes_requested"
  | "kyc_approved"
  | "capital_call_notice"
  | "capital_call_reminder"
  | "distribution_notice"
  | "report_available"
  | "subscription_update"
  | "proposal"
  | "communication"
  | "message_notification"
  | "notification"
  | "other";

/** Simulated email (shown on the admin Outbox page so the demo can show what investors receive). */
export interface OutboxMessage {
  id: string; // out_…
  to: string; // email address
  toName?: string;
  investorId?: string;
  subject: string;
  body: string; // markdown / plain text
  at: ISODateTime;
  kind: OutboxKind;
  sentBy: Actor;
  /** Link included in the email (e.g. /invite/<token>). */
  link?: string;
  refId?: string;
}

/** Notes, reviews and briefs saved on an investor (Client Review, meeting prep, AI notes; Area C/D). Admin-only unless shared. */
export interface InvestorNote {
  id: string; // note_…
  investorId: string;
  accountId?: string;
  kind: "note" | "review" | "meeting_prep" | "ai_summary" | "call_log" | "other";
  title: string;
  content: string; // markdown
  createdBy: Actor;
  createdAt: ISODateTime;
  runId?: string;
  pinned?: boolean;
  sharedWithInvestor?: boolean;
}

// =====================================================================
// GP exchange (simulated integration with the GP operations portal)
// =====================================================================

export type GpExchangeKind = "kyc_package" | "subscription" | "redemption" | "capital_call" | "distribution" | "report";
export type GpExchangeStatus = "sent" | "acknowledged" | "accepted" | "changes_requested" | "rejected";

export interface GpExchange {
  id: string; // gpx_…
  kind: GpExchangeKind;
  /** acc_… / sub_… / red_… / opp_… */
  refId: string;
  investorId?: string;
  opportunityId?: string;
  payloadSummary: string;
  status: GpExchangeStatus;
  sentAt: ISODateTime;
  respondedAt?: ISODateTime;
  response?: string;
  gpReference?: string;
  /** Direction: outbound = we sent it to the GP; inbound = the GP issued it (capital call, distribution, report). */
  direction: "outbound" | "inbound";
}

// =====================================================================
// Platform: notifications, approvals, settings, API keys
// =====================================================================

export type NotificationType =
  | "APPROVAL_REQUESTED"
  | "CONFIRMATION_REQUESTED"
  | "AGENT_FINISHED"
  | "ONBOARDING_SUBMITTED"
  | "ONBOARDING_CHANGES_REQUESTED"
  | "ONBOARDING_APPROVED"
  | "PREFILL_READY"
  | "PRECHECK_READY"
  | "SUBSCRIPTION_UPDATE"
  | "CAPITAL_CALL"
  | "DISTRIBUTION"
  | "DOCUMENT_PUBLISHED"
  | "MESSAGE_RECEIVED"
  | "PROPOSAL_RECEIVED"
  | "PROPOSAL_DECIDED"
  | "INVITE_ACCEPTED"
  | "COMMUNICATION"
  | "REDEMPTION_UPDATE"
  | "GENERAL";

export interface PortalNotification {
  id: string; // ntf_…
  /** admin: the advisor team's bell (all admins) · investor: the investor's bell (scoped by investorId). */
  audience: "admin" | "investor";
  investorId?: string;
  type: NotificationType;
  title: string;
  body?: string;
  href: string;
  createdAt: ISODateTime;
  /** usernames that have read it */
  readBy: string[];
}

export interface Approval {
  id: string; // apr_…
  toolName: string;
  title: string;
  summary: string;
  /** Investor the action concerns (from the tool's describe()). */
  investorId?: string;
  /**
   * True when an investor-scoped actor (the Investor Copilot or an agent run for the investor) requested it: the
   * investor sees it under Confirmations and may confirm it; any admin may too. Advisor-side requests are admin-only.
   */
  investorConfirmable?: boolean;
  input: Record<string, unknown>;
  requestedBy: Actor;
  requestedAt: ISODateTime;
  status: "pending" | "approved" | "rejected" | "failed";
  decidedBy?: Actor;
  decidedAt?: ISODateTime;
  comment?: string;
  result?: unknown;
  error?: string;
}

export type ApprovalPolicy = "auto" | "approval";

export interface Settings {
  approvalPolicy: Record<string, ApprovalPolicy>;
  /** Four-eyes for people too: an admin's own commit actions also wait for a second admin. */
  fourEyesForPeople: Record<string, boolean>;
  automations: {
    /** Onboarding Prefill on `prefill_documents_uploaded`. */
    prefillOnUpload: boolean;
    /** KYC Pre-check on `onboarding_submitted`. */
    precheckOnSubmit: boolean;
    /** Document Explainer on `document_published`. */
    explainNewDocuments: boolean;
    /** Inbox Triage on `message_received`. */
    triageInbox: boolean;
  };
  /** GP simulator (admin Settings → GP simulator). */
  gpSimulator: {
    /** Acknowledge submissions automatically (status sent → acknowledged). */
    autoAcknowledge: boolean;
    /** Default GP reviewer display name for change requests. */
    reviewerName: string;
  };
  appUrl?: string;
}

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  hash: string;
  /** Username of the owner; the key acts with the owner's role and scope. */
  owner: string;
  createdAt: string;
  lastUsedAt?: string;
}

// =====================================================================
// Helpers shared by client and server
// =====================================================================

export function actorLabel(a?: Actor): string {
  if (!a) return "—";
  if (a.type === "agent") return a.onBehalfOf ? `${a.name} (for ${a.onBehalfOf})` : a.name;
  if (a.type === "api") return `${a.name} (API)`;
  return a.name;
}

/**
 * Investor-facing text of an activity entry: "Mette Kjær (your advisor) signed the subscription on your behalf".
 * `viewer` "investor" phrases it for the investor; "admin" keeps the plain summary with the actor name.
 */
/** Audit / activity actions an advisor does toward or about an investor — never "on behalf of" them (see audit()). */
export const ADVISOR_SIDE_ACTIONS =
  /^(communication|invite|reminder|thread|note|review|approval|gp|screening)\.|^(message\.(send|reply)|proposal\.(create|update|send|discard|delete)|investor\.(ai_summary|update|create)|document\.ai_summary|account\.risk_rating|onboarding\.(changes_requested|precheck_saved))$/;

export function activityText(e: Pick<ActivityEntry, "actor" | "text" | "onBehalfOfInvestor"> & { kind?: string }, viewer: "investor" | "admin" = "investor"): string {
  if (viewer === "admin") return `${actorLabel(e.actor)}: ${e.text}`;
  const who = e.actor.type === "agent" ? `${e.actor.name} (AI assistant for your advisor)` : `${e.actor.name} (your advisor)`;
  if (e.onBehalfOfInvestor) return `${who}: ${e.text} — on your behalf`;
  // Advisor → investor (a message, a proposal, a reminder): say who did it, without "on your behalf".
  if (e.kind && e.actor.type !== "system" && ADVISOR_SIDE_ACTIONS.test(e.kind) && !/^Message to your advisor/.test(e.text)) return `${who}: ${e.text}`;
  return e.text;
}

export function quarterOf(date: ISODate): string {
  const [y, m] = date.split("-").map(Number);
  return `${y}-Q${Math.floor((m - 1) / 3) + 1}`;
}

export const ACCOUNT_STATUS_LABELS: Record<AccountStatus, string> = {
  draft: "Draft",
  onboarding: "Onboarding",
  submitted: "Submitted to GP",
  changes_requested: "Changes requested",
  approved: "Approved",
  rejected: "Rejected",
  inactive: "Inactive",
};

export const SUBSCRIPTION_STATUS_LABELS: Record<SubscriptionStatus, string> = {
  draft: "Draft",
  awaiting_signature: "Awaiting signature",
  signed: "Signed",
  submitted_to_gp: "Submitted to GP",
  accepted: "Accepted",
  rejected: "Rejected",
  cancelled: "Cancelled",
  expired: "Expired",
};

export const ENTITY_TYPE_LABELS: Record<EntityType, string> = {
  company: "Company",
  trust: "Trust",
  foundation: "Foundation",
  partnership: "Partnership",
  pension_fund: "Pension fund",
  government_body: "Government body",
  financial_intermediary: "Financial intermediary",
  other: "Other entity",
};

export const DOCUMENT_CATEGORY_LABELS: Record<DocumentCategory, string> = {
  kyc: "KYC",
  subscription: "Subscription",
  capital_call_notice: "Capital call notice",
  distribution_notice: "Distribution notice",
  quarterly_report: "Quarterly report",
  annual_report: "Annual report",
  account_statement: "Account statement",
  tax: "Tax",
  data_room: "Data room",
  side_letter: "Side letter",
  proposal: "Proposal",
  brief: "Brief",
  other: "Other",
};

export const TRANSACTION_TYPE_LABELS: Record<TransactionType, string> = {
  capital_call: "Capital call",
  distribution: "Distribution",
  subscription: "Subscription",
  redemption: "Redemption",
  fee: "Fee",
  equalization: "Equalization",
};

/** Paid-in direction of a transaction type: +1 money from the investor to the fund, −1 from the fund to the investor. */
export const TRANSACTION_DIRECTION: Record<TransactionType, 1 | -1> = {
  capital_call: 1,
  subscription: 1,
  fee: 1,
  equalization: 1,
  distribution: -1,
  redemption: -1,
};
