import "server-only";
import { canSeeDocument, isAdmin } from "./access";
import { triggerPrefill } from "./ai-triggers";
import { audit } from "./audit";
import { notifyAdmins, notifyInvestor } from "./common";
import { db, newId, nowIso, persist } from "./db";
import { loadDocument } from "./documents/files";
import { enqueueDocumentJob, isActive, queued, resumeOnce } from "./documents/jobs";
import { classifyKycDocument, readKycDocument, type KycPerson, type KycRead, type KycReadKey } from "./documents/kyc-read";
import { derivedCitation, ownChoice } from "./documents/pdf-text-layer";
import { actorUsername, attachKycDocuments, canEdit, ensureOnboardingSpecs, evaluation, refreshDerived } from "./onboarding";
import type { Actor, CitedReadValue, DocumentJob, InvestmentAccount, KycDocType, PortalDocument, PrefillSuggestion } from "./types";
import { PortalError, type Ctx } from "./util";
import { KYC_TYPE_LABELS, countryName, displayValue, isEmpty, resolveSequence, stepSpec, validateStepValues, type FieldSpec, type Values } from "./workflows/index";

/**
 * AREA B — AI prefill of the onboarding from KYC documents (ROYC account-setup-prefill / ai-kyc on the portal's cited
 * reads). start_prefill attaches the uploaded files as KYC documents and queues one cited read per document
 * (documents/kyc-read.ts, job key "pre:<docId>"); when every read is done the facts are mapped onto step fields as
 * suggestions ("stepId.field" → value + quote + highlighted spans + verification), the investor/advisor is notified and
 * the prefill_documents_uploaded automation hands over to the Onboarding Prefill agent (Area D) for a follow-up.
 */

interface PrefillJobResult {
  reads: Record<string, KycRead>;
  errors: Record<string, string>;
  /** Documents whose type was classified automatically (the read's own classification may correct it). */
  autoTyped: string[];
}

const jobResult = (j: DocumentJob): PrefillJobResult => {
  const r = (j.result ?? {}) as Partial<PrefillJobResult>;
  j.result = { reads: r.reads ?? {}, errors: r.errors ?? {}, autoTyped: r.autoTyped ?? [] };
  return j.result as PrefillJobResult;
};

// =====================================================================
// Classification of uploaded files (before "Start reading")
// =====================================================================

export function classifyFiles(ctx: Ctx, fileIds: string[]) {
  const me = actorUsername(ctx);
  return fileIds.map((fid) => {
    const f = db().files.find((x) => x.id === fid);
    if (!f || (!isAdmin(ctx) && f.uploadedBy !== me && f.uploadedBy !== ctx.actor.id)) throw new PortalError(`File ${fid} not found`);
    const t = classifyKycDocument(f.name, f.text ?? "");
    return { fileId: f.id, name: f.name, pages: f.pages ?? null, textSource: f.textSource, kycType: t ?? "other", label: KYC_TYPE_LABELS[t ?? "other"], confident: !!t, scanned: f.textSource === "none" };
  });
}

// =====================================================================
// Start a prefill
// =====================================================================

export function startPrefill(ctx: Ctx, a: InvestmentAccount, i: { fileIds?: string[]; types?: Record<string, KycDocType>; documentIds?: string[] }) {
  if (!canEdit(ctx, a)) throw new PortalError(`${a.number} is ${a.status.replace(/_/g, " ")} — the onboarding cannot be prefilled now`);
  const s = db();
  const autoTyped: string[] = [];
  const types: Record<string, KycDocType> = { ...(i.types ?? {}) };
  for (const fid of i.fileIds ?? []) {
    if (types[fid]) continue;
    const f = s.files.find((x) => x.id === fid);
    const t = f ? classifyKycDocument(f.name, f.text ?? "") : null;
    types[fid] = t ?? "other";
  }
  const attached = i.fileIds?.length ? attachKycDocuments(ctx, a, { fileIds: i.fileIds, types, purpose: "prefill" }) : [];
  for (const d of attached) if (!i.types?.[d.fileId]) autoTyped.push(d.id);
  const existing = (i.documentIds ?? []).map((id) => {
    const d = s.documents.find((x) => x.id === id && (x.accountId === a.id || a.documents.includes(x.id)) && canSeeDocument(ctx, x));
    if (!d) throw new PortalError(`Document ${id} not found on ${a.number}`);
    return d;
  });
  const docs = [...attached, ...existing.filter((d) => !attached.some((x) => x.id === d.id))];
  if (!docs.length) throw new PortalError("Upload at least one document to read");
  if (docs.length > 12) throw new PortalError("Read at most 12 documents at a time");
  const by = actorUsername(ctx);
  const job: DocumentJob = {
    id: newId("job"),
    kind: "prefill",
    accountId: a.id,
    investorId: a.investorId,
    documentIds: docs.map((d) => d.id),
    status: "queued",
    processing: queued(by),
    result: { reads: {}, errors: {}, autoTyped } satisfies PrefillJobResult,
    createdBy: ctx.actor,
    createdAt: nowIso(),
  };
  s.jobs.push(job);
  const prev = a.onboarding.prefill;
  a.onboarding.prefill = { jobId: job.id, status: "queued", documentIds: [...new Set([...(prev?.documentIds ?? []), ...job.documentIds])], suggestions: prev?.suggestions ?? {}, at: nowIso() };
  a.onboarding.updatedAt = nowIso();
  for (const d of docs) d.processing = queued(by, d.processing);
  audit(ctx, "onboarding.prefill_started", "account", a.id, a.investorId, `Started reading ${docs.length} document${docs.length === 1 ? "" : "s"} to prefill the onboarding of ${a.number}`, undefined, { feed: isAdmin(ctx), href: `/accounts/${a.id}/prefill` });
  persist();
  for (const d of docs) enqueueRead(job.id, d.id);
  return { jobId: job.id, account: a.number, accountId: a.id, documents: docs.map((d) => ({ id: d.id, title: d.title, kycType: d.kycType })), status: "queued" as const };
}

function enqueueRead(jobId: string, docId: string) {
  enqueueDocumentJob(
    `pre:${docId}`,
    () => db().documents.find((d) => d.id === docId),
    async (run) => {
      try {
        const job = db().jobs.find((j) => j.id === jobId);
        const acc = job && db().accounts.find((x) => x.id === job.accountId);
        if (job && job.status === "queued") {
          job.status = "running";
          job.processing = { ...job.processing!, step: "READING", startedAt: nowIso() };
        }
        if (acc?.onboarding.prefill?.jobId === jobId && acc.onboarding.prefill.status === "queued") acc.onboarding.prefill.status = "reading";
        const doc = run.target();
        const loaded = await run.loadDocument(doc.fileId);
        const fields: string[] = [];
        const read = await readKycDocument(loaded, (e) => {
          if (e.type === "text-layer") run.patch({ textLayer: { pages: e.pages, items: e.items }, mode: loaded.pdf ? "cited" : "text" });
          else if (e.type === "extracting") run.advance("EXTRACTING");
          else if (e.type === "field") {
            fields.push(e.key);
            run.patch({ fieldsRead: [...fields] });
          }
        });
        run.advance("MATCHING", { mode: read.mode });
        const j = db().jobs.find((x) => x.id === jobId);
        if (!j) return;
        const r = jobResult(j);
        r.reads[docId] = read;
        // The read's own classification corrects an automatic one; ID expiry and document date fill in.
        const d = run.target();
        if (read.documentType && read.documentType !== "other" && (r.autoTyped.includes(docId) || !d.kycType || d.kycType === "other") && d.kycType !== read.documentType) {
          const old = d.kycType;
          d.kycType = read.documentType;
          if (old && d.title.startsWith(`${KYC_TYPE_LABELS[old]} — `)) d.title = d.title.replace(`${KYC_TYPE_LABELS[old]} — `, `${KYC_TYPE_LABELS[read.documentType]} — `);
        }
        // An automatic title ("Passport — passport-scan-01") becomes "Passport — Erik Johan Lindqvist".
        const f = db().files.find((x) => x.id === d.fileId);
        const stem = f?.name.replace(/\.[a-z0-9]+$/i, "");
        const who = read.values.entityName?.value ?? ([read.values.givenNames?.value, read.values.surname?.value].filter(Boolean).join(" ") || read.values.holderName?.value);
        if (stem && who && d.kycType && d.title.endsWith(` — ${stem}`)) d.title = `${KYC_TYPE_LABELS[d.kycType]} — ${titleCase(who)}`;
        const exp = read.values.expiryDate?.value;
        if (exp && /^\d{4}-\d{2}-\d{2}$/.test(exp) && ["passport", "national_id", "drivers_license"].includes(d.kycType ?? "")) d.expiresAt ??= exp;
        const date = read.values.documentDate?.value;
        if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) d.date = date;
        run.finish("READY");
      } catch (err) {
        const j = db().jobs.find((x) => x.id === jobId);
        if (j) jobResult(j).errors[docId] = err instanceof Error ? err.message : String(err);
        throw err;
      } finally {
        setTimeout(() => finishIfDone(jobId), 0);
      }
    },
  );
}

function finishIfDone(jobId: string) {
  const s = db();
  const job = s.jobs.find((j) => j.id === jobId);
  if (!job || job.status === "done" || job.status === "failed") return;
  const r = jobResult(job);
  const pending = job.documentIds.filter((id) => !r.reads[id] && !r.errors[id] && s.documents.some((d) => d.id === id));
  if (pending.length) return;
  const acc = s.accounts.find((a) => a.id === job.accountId);
  const ok = Object.keys(r.reads).length;
  job.status = ok ? "done" : "failed";
  job.finishedAt = nowIso();
  job.processing = { ...job.processing!, step: ok ? "READY" : "FAILED", finishedAt: job.finishedAt };
  if (!acc) return persist();
  const docs = job.documentIds.map((id) => s.documents.find((d) => d.id === id)).filter((d): d is PortalDocument => !!d);
  const fresh = mapReadsToSuggestions(acc, docs.filter((d) => r.reads[d.id]).map((d) => ({ doc: d, read: r.reads[d.id] })));
  const p = acc.onboarding.prefill;
  if (p?.jobId === jobId) {
    for (const [k, v] of Object.entries(fresh)) {
      const old = p.suggestions[k];
      if (old && old.status && old.status !== "suggested" && JSON.stringify(old.value) === JSON.stringify(v.value)) continue;
      p.suggestions[k] = v;
    }
    const failed = Object.keys(r.errors).length;
    p.status = ok ? "ready" : "failed";
    p.error = failed ? `${failed} document${failed === 1 ? "" : "s"} could not be read: ${Object.values(r.errors)[0].slice(0, 160)}` : undefined;
    p.at = nowIso();
  }
  const n = Object.keys(fresh).length;
  const steps = new Set(Object.keys(fresh).map((k) => k.split(".")[0])).size;
  const starter = job.createdBy;
  const ctx = { actor: starter };
  const owner = s.investors.find((i) => i.id === acc.investorId)?.username;
  const investorStarted = !!owner && (starter.type === "user" ? starter.id : starter.onBehalfOf) === owner;
  const title = ok ? `Prefill ready: ${n} suggestion${n === 1 ? "" : "s"} across ${steps} step${steps === 1 ? "" : "s"} (${acc.number})` : `Prefill failed for ${acc.number}`;
  if (investorStarted) notifyInvestor(acc.investorId, "PREFILL_READY", title, `/accounts/${acc.id}/prefill`);
  else notifyAdmins("PREFILL_READY", title, `/admin/accounts/${acc.id}?tab=prefill`, { investorId: acc.investorId });
  audit(ctx, "onboarding.prefill_ready", "account", acc.id, acc.investorId, ok ? `Read ${ok} document${ok === 1 ? "" : "s"} for ${acc.number}: ${n} suggested answer${n === 1 ? "" : "s"} across ${steps} step${steps === 1 ? "" : "s"}` : `Could not read the documents for ${acc.number}`, undefined, { feed: false, href: `/accounts/${acc.id}/prefill` });
  persist();
  if (ok)
    void triggerPrefill(ctx, acc.id, job.documentIds).then((runId) => {
      const a = db().accounts.find((x) => x.id === acc.id);
      if (runId && a?.onboarding.prefill?.jobId === jobId) {
        a.onboarding.prefill.runId = runId;
        job.runId = runId;
        persist();
      }
    });
}

/** Re-queue prefill reads a server restart interrupted. */
export function resumePrefillJobs() {
  resumeOnce("prefill", () => {
    const s = db();
    for (const job of s.jobs.filter((j) => j.kind === "prefill" && (j.status === "queued" || j.status === "running"))) {
      const r = jobResult(job);
      for (const id of job.documentIds) {
        const d = s.documents.find((x) => x.id === id);
        if (!d || r.reads[id] || r.errors[id]) continue;
        if (!d.processing || isActive(d.processing)) {
          d.processing = queued(d.processing?.by ?? "system", d.processing);
          enqueueRead(job.id, id);
        }
      }
      setTimeout(() => finishIfDone(job.id), 0);
    }
  });
}

// =====================================================================
// Reads → step fields
// =====================================================================

const IDENTITY: KycDocType[] = ["passport", "national_id", "drivers_license"];
const ENTITY_DETAILS = ["legal-entity-entity-details", "legal-entity-intermediary-details", "legal-entity-details"];
const RANK: Record<string, number> = { verified: 0, derived: 1, ambiguous: 2, unverified: 3, "order-differs": 4, "not-at-location": 5, "value-differs": 6, unparsed: 7, "not-in-pdf": 8, "not-stated": 9 };

const titleCase = (s: string) => (s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_m, p: string, c: string) => p + c.toUpperCase()) : s);
const tokens = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
export function sameName(a?: string, b?: string): boolean {
  if (!a || !b) return false;
  const A = tokens(a);
  const B = tokens(b);
  if (!A.length || !B.length) return false;
  if (A[0] === B[0] && A[A.length - 1] === B[B.length - 1]) return true;
  const [short, long] = A.length <= B.length ? [A, B] : [B, A];
  return short.length >= 2 && short.every((t) => long.includes(t));
}

interface Cand {
  key: string;
  value: unknown;
  doc: PortalDocument;
  cite: CitedReadValue;
}

/**
 * Map the documents' cited facts onto the account's step fields. Only steps on the current path; a fact for a field
 * that is already answered differently becomes a conflict (existingValue). Earlier documents win unless a later one
 * cites the value better.
 */
export function mapReadsToSuggestions(a: InvestmentAccount, reads: { doc: PortalDocument; read: KycRead }[]): Record<string, PrefillSuggestion> {
  const d = a.onboarding.stepData;
  const seq = resolveSequence({ workflowKey: a.workflowKey, accountType: a.accountType, entityType: a.entityType, stepData: d });
  const onPath = (step: string) => seq.includes(step);
  const cands: Cand[] = [];
  const field = (step: string, key: string): FieldSpec | undefined => stepSpec(a.workflowKey, step)?.fields.find((f) => f.key === key);
  const put = (step: string, key: string, value: unknown, doc: PortalDocument, cite: CitedReadValue | undefined) => {
    if (!cite || value === null || value === undefined || value === "" || !onPath(step)) return;
    const f = field(step, key);
    if (!f) return;
    if (f.options && !Array.isArray(value) && !f.options.some((o) => o.value === value)) return;
    if (f.options && Array.isArray(value) && f.type === "checkboxes") {
      value = value.filter((v) => f.options!.some((o) => o.value === v));
      if (!(value as unknown[]).length) return;
    }
    cands.push({ key: `${step}.${key}`, value, doc, cite });
  };
  const v = (r: KycRead, k: KycReadKey) => (r.values[k]?.value ? r.values[k] : undefined);
  const val = (r: KycRead, k: KycReadKey) => v(r, k)?.value ?? undefined;

  // order: identity & register documents first (they are the primary source), then the rest
  const order = (t?: KycDocType | null) => (t && (IDENTITY.includes(t) || t === "register_extract" || t === "certificate_of_incorporation") ? 0 : t === "shareholder_register" || t === "trust_deed" || t === "foundation_charter" ? 1 : 2);
  const sorted = [...reads].sort((x, y) => order(x.read.documentType ?? x.doc.kycType) - order(y.read.documentType ?? y.doc.kycType));

  if (a.accountType !== "entity") {
    const H = "individual-account-holder-details";
    const h = d[H] ?? {};
    const primaryName = [h.firstName, h.lastName].filter(Boolean).join(" ");
    const jointName = typeof h.jointHolderName === "string" ? h.jointHolderName : "";
    let primaryTaken = false;
    for (const { doc, read: r } of sorted) {
      const t = r.documentType ?? doc.kycType ?? "other";
      const given = val(r, "givenNames");
      const surname = val(r, "surname");
      const full = [given, surname].filter(Boolean).join(" ") || val(r, "holderName") || "";
      const isJoint = a.accountType === "joint" && (sameName(full, jointName) || (!sameName(full, primaryName) && (primaryTaken || (!!primaryName && !jointName))));
      if (IDENTITY.includes(t)) {
        if (isJoint) {
          const c = derivedCitation([v(r, "givenNames"), v(r, "surname")].filter((x): x is CitedReadValue => !!x), full);
          put(H, "jointHolderName", titleCase(full), doc, { ...c, value: full });
          put(H, "jointHolderDateOfBirth", val(r, "dateOfBirth"), doc, v(r, "dateOfBirth"));
          put(H, "jointHolderNationality", val(r, "nationality"), doc, v(r, "nationality"));
          put(H, "jointHolderIdNumber", val(r, "documentNumber"), doc, v(r, "documentNumber"));
          put(H, "jointHolderIdExpiry", val(r, "expiryDate"), doc, v(r, "expiryDate"));
        } else {
          primaryTaken = true;
          put(H, "firstName", given && titleCase(given), doc, v(r, "givenNames"));
          put(H, "lastName", surname && titleCase(surname), doc, v(r, "surname"));
          put(H, "dateOfBirth", val(r, "dateOfBirth"), doc, v(r, "dateOfBirth"));
          put(H, "placeOfBirth", val(r, "placeOfBirth") && titleCase(val(r, "placeOfBirth")!), doc, v(r, "placeOfBirth"));
          put(H, "nationality", val(r, "nationality"), doc, v(r, "nationality"));
          put(H, "idType", t, doc, { ...ownChoice(t), sourceText: `${KYC_TYPE_LABELS[t]} (document type)` });
          put(H, "idNumber", val(r, "documentNumber"), doc, v(r, "documentNumber"));
          put(H, "idExpiry", val(r, "expiryDate"), doc, v(r, "expiryDate"));
        }
        continue;
      }
      const forPrimary = !full || !isJoint;
      if ((t === "proof_of_address" || t === "bank_statement" || t === "tax_residency_certificate") && forPrimary) {
        put(H, "address", val(r, "address"), doc, v(r, "address"));
        put(H, "residenceCountry", val(r, "addressCountry"), doc, v(r, "addressCountry"));
      }
      if (t === "bank_statement") {
        const R = "individual-fund-remittance";
        put(R, "bankName", val(r, "bankName"), doc, v(r, "bankName"));
        put(R, "iban", val(r, "iban"), doc, v(r, "iban"));
        put(R, "bic", val(r, "bic"), doc, v(r, "bic"));
        put(R, "accountHolder", val(r, "holderName"), doc, v(r, "holderName"));
        put(R, "currency", val(r, "accountCurrency"), doc, v(r, "accountCurrency"));
      }
      if (t === "w8ben" || t === "w9") {
        const U = "individual-us-tax-status";
        const us = val(r, "usPerson") ?? (t === "w8ben" ? "no" : "yes");
        put(U, "usPerson", us === "yes", doc, v(r, "usPerson") ?? { ...ownChoice(us), sourceText: `Form ${KYC_TYPE_LABELS[t]}` });
        if (us === "yes") put(U, "usTin", val(r, "usTin"), doc, v(r, "usTin"));
        if (forPrimary) put(H, "dateOfBirth", val(r, "dateOfBirth"), doc, v(r, "dateOfBirth"));
      }
      if ((t === "w8ben" || t === "tax_residency_certificate") && val(r, "taxResidenceCountry")) taxResidency("individual-tax-residency", r, doc);
      if (t === "source_of_wealth_evidence") sourceOfWealth("individual-source-of-wealth", r, doc);
    }
  } else {
    const D = ENTITY_DETAILS.find(onPath);
    for (const { doc, read: r } of sorted) {
      const t = r.documentType ?? doc.kycType ?? "other";
      const entityDoc = ["register_extract", "certificate_of_incorporation", "articles_of_association", "trust_deed", "foundation_charter", "shareholder_register", "authorised_signatory_list", "w8bene"].includes(t);
      if (D && entityDoc) {
        put(D, "legalName", val(r, "entityName"), doc, v(r, "entityName"));
        if (t !== "trust_deed" && t !== "foundation_charter") put(D, "registrationNumber", val(r, "registrationNumber"), doc, v(r, "registrationNumber"));
        put(D, "incorporationCountry", val(r, "incorporationCountry"), doc, v(r, "incorporationCountry"));
        put(D, "registrationAuthority", val(r, "registrationAuthority"), doc, v(r, "registrationAuthority"));
        put(D, "dateOfIncorporation", val(r, "dateOfIncorporation"), doc, v(r, "dateOfIncorporation"));
        if (t !== "shareholder_register") put(D, "registeredAddress", val(r, "address"), doc, v(r, "address"));
        put(D, "businessActivity", val(r, "businessActivity"), doc, v(r, "businessActivity"));
      }
      const people = r.persons;
      const byRole = (...roles: string[]) => people.filter((p) => p.role && roles.includes(p.role));
      const directors = byRole("director", "chair", "managing_director", "board_member");
      if (directors.length) {
        list("legal-entity-company-directors", "directors", directors, doc, (p) => ({ name: titleCase(p.name.value!), role: roleLabel(p.role), nationality: p.nationality.value ?? undefined, dateOfBirth: p.dateOfBirth.value ?? undefined }));
      }
      const signatories = byRole("signatory");
      if (signatories.length) list("legal-entity-authorised-signatories", "signatories", signatories, doc, (p) => ({ name: titleCase(p.name.value!), title: "Authorised signatory" }));
      const owners = people.filter((p) => p.ownershipPct.value && Number(p.ownershipPct.value) >= 25);
      if (owners.length) {
        const B = "legal-entity-beneficial-owners";
        put(B, "hasBeneficialOwners", true, doc, derivedCitation(owners.map((p) => p.ownershipPct), owners.map((p) => `${p.name.value} ${p.ownershipPct.value}%`).join(", ")) as CitedReadValue);
        list(B, "owners", owners, doc, (p) => ({ name: titleCase(p.name.value!), pct: Number(p.ownershipPct.value), nationality: p.nationality.value ?? undefined, country: p.nationality.value ?? undefined, dateOfBirth: p.dateOfBirth.value ?? undefined }), true);
      }
      // CRS controlling persons (royc), from owners and trust parties
      const CP = "legal-entity-controlling-persons";
      const trustParties = byRole("settlor", "trustee", "protector", "beneficiary");
      const cps = [...owners.map((p) => ({ p, role: "controlByOwnership" })), ...trustParties.map((p) => ({ p, role: p.role! }))];
      if (cps.length && onPath(CP)) {
        const c = derivedCitation(cps.map((x) => x.p.name), cps.map((x) => x.p.name.value).join(", "));
        put(CP, "persons", cps.map(({ p, role }) => ({ name: titleCase(p.name.value!), role, dateOfBirth: p.dateOfBirth.value ?? undefined, country: p.nationality.value ?? undefined })), doc, { ...c, value: null });
      }
      if (t === "trust_deed" || t === "foundation_charter") {
        put("legal-entity-aml", "settlorName", val(r, "settlor"), doc, v(r, "settlor"));
        put("legal-entity-aml", "purposeOfTrust", val(r, "trustPurpose"), doc, v(r, "trustPurpose"));
        put("legal-entity-trust-other-beneficiaries", "beneficiaryClass", val(r, "beneficiaryClass"), doc, v(r, "beneficiaryClass"));
        const bens = byRole("beneficiary");
        if (bens.length) list("legal-entity-trust-other-beneficiaries", "beneficiaries", bens, doc, (p) => ({ name: titleCase(p.name.value!), dateOfBirth: p.dateOfBirth.value ?? undefined, nationality: p.nationality.value ?? undefined }));
        const trustee = byRole("trustee")[0];
        if (trustee && onPath("legal-entity-trust-individual-trustee-details")) {
          const parts = titleCase(trustee.name.value!).split(" ");
          put("legal-entity-trust-individual-trustee-details", "firstName", parts.slice(0, -1).join(" "), doc, trustee.name);
          put("legal-entity-trust-individual-trustee-details", "lastName", parts[parts.length - 1], doc, trustee.name);
        }
      }
      if (t === "w8bene" || t === "w9") {
        const U = "legal-entity-us-tax-status";
        const us = val(r, "usPerson") ?? (t === "w8bene" ? "no" : "yes");
        put(U, "usPerson", us === "yes", doc, v(r, "usPerson") ?? { ...ownChoice(us), sourceText: `Form ${KYC_TYPE_LABELS[t]}` });
        if (us === "yes") put(U, "usTin", val(r, "usTin"), doc, v(r, "usTin"));
        put(U, "fatcaStatus", val(r, "fatcaStatus"), doc, v(r, "fatcaStatus"));
        put(U, "giin", val(r, "giin"), doc, v(r, "giin"));
      }
      if ((t === "w8bene" || t === "tax_residency_certificate") && val(r, "taxResidenceCountry")) taxResidency("legal-entity-tax-residency", r, doc);
      if (t === "bank_statement") {
        const R = "legal-entity-fund-remittance";
        put(R, "bankName", val(r, "bankName"), doc, v(r, "bankName"));
        put(R, "iban", val(r, "iban"), doc, v(r, "iban"));
        put(R, "bic", val(r, "bic"), doc, v(r, "bic"));
        put(R, "accountHolder", val(r, "holderName"), doc, v(r, "holderName"));
        put(R, "currency", val(r, "accountCurrency"), doc, v(r, "accountCurrency"));
      }
      if (t === "source_of_wealth_evidence") {
        if (onPath("legal-entity-source-of-wealth")) sourceOfWealth("legal-entity-source-of-wealth", r, doc);
        else put("legal-entity-aml", "sourceOfFunds", val(r, "sourceOfWealth"), doc, v(r, "sourceOfWealth"));
      }
    }
  }

  function taxResidency(step: string, r: KycRead, doc: PortalDocument) {
    const country = val(r, "taxResidenceCountry")!;
    const tin = val(r, "foreignTin");
    const parts = [v(r, "taxResidenceCountry"), v(r, "foreignTin")].filter((x): x is CitedReadValue => !!x);
    const c = derivedCitation(parts, [r.values.taxResidenceCountry?.sourceText, tin].filter(Boolean).join(" · "));
    put(step, "residencies", [{ country, ...(tin ? { tin } : {}) }], doc, { ...c, value: null });
  }
  function sourceOfWealth(step: string, r: KycRead, doc: PortalDocument) {
    const text = val(r, "sourceOfWealth");
    if (text && text.length >= 20) put(step, "description", text, doc, v(r, "sourceOfWealth"));
    const cat = val(r, "sourceOfWealthCategory");
    if (cat) put(step, "sources", [cat], doc, v(r, "sourceOfWealthCategory"));
  }
  function list(step: string, key: string, people: KycPerson[], doc: PortalDocument, row: (p: KycPerson) => Values, withPct = false) {
    const c = derivedCitation(
      people.flatMap((p) => (withPct ? [p.name, p.ownershipPct] : [p.name])),
      people.map((p) => (withPct ? `${p.name.value} ${p.ownershipPct.sourceText ?? p.ownershipPct.value}` : p.name.value)).join(", "),
    );
    const seen = new Set<string>();
    const rows = people.map(row).filter((x) => {
      const n = String(x.name).toLowerCase();
      if (seen.has(n)) return false;
      seen.add(n);
      return true;
    });
    put(step, key, rows.map((x) => Object.fromEntries(Object.entries(x).filter(([, y]) => y !== undefined && y !== null))), doc, { ...c, value: null });
  }

  const out: Record<string, PrefillSuggestion> = {};
  const rankOf = (c: Cand) => RANK[c.cite.verification] ?? 9;
  const chosen = new Map<string, Cand>();
  for (const c of cands) {
    const prev = chosen.get(c.key);
    if (!prev || rankOf(c) < rankOf(prev)) chosen.set(c.key, c);
  }
  for (const [key, c] of chosen) {
    const [step, f] = splitKey(key);
    const existing = d[step]?.[f];
    if (!isEmpty(existing) && sameValue(existing, c.value)) continue;
    out[key] = {
      value: c.value,
      sourceDocId: c.doc.id,
      quote: c.cite.sourceText ?? String(displayOf(a, key, c.value)),
      sourceText: c.cite.sourceText,
      spans: c.cite.spans,
      verification: c.cite.verification,
      status: "suggested",
      suggestedBy: "reader",
      existingValue: isEmpty(existing) ? undefined : existing,
    };
  }
  return out;
}

const roleLabel = (r?: string | null) => (r ? ({ chair: "Chair", managing_director: "Managing director", board_member: "Board member", director: "Director" } as Record<string, string>)[r] ?? r : "Director");
export const splitKey = (key: string): [string, string] => {
  const i = key.indexOf(".");
  return [key.slice(0, i), key.slice(i + 1)];
};
function norm(v: unknown): unknown {
  if (typeof v === "string") return v.replace(/\s+/g, " ").trim().toLowerCase();
  if (Array.isArray(v)) return v.map(norm);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).sort().map(([k, x]) => [k, norm(x)]));
  return v;
}
const squash = (s: string) => tokens(s).join(" ");
/** Equal, or the same text with more detail (an address without the country, a name without the middle name). */
const sameValue = (a: unknown, b: unknown) => {
  if (JSON.stringify(norm(a)) === JSON.stringify(norm(b))) return true;
  if (typeof a === "string" && typeof b === "string" && !/^\d{4}-\d{2}-\d{2}$/.test(a)) {
    const [x, y] = [squash(a), squash(b)];
    if (x && y && (x.includes(y) || y.includes(x))) return true;
    return sameName(a, b) && Math.min(tokens(a).length, tokens(b).length) >= 1 && (tokens(a).every((t) => tokens(b).includes(t)) || tokens(b).every((t) => tokens(a).includes(t)));
  }
  return false;
};

function displayOf(a: InvestmentAccount, key: string, value: unknown): string {
  const [step, f] = splitKey(key);
  const spec = stepSpec(a.workflowKey, step)?.fields.find((x) => x.key === f);
  return spec ? displayValue(spec, value) : String(value);
}

// =====================================================================
// Views and actions
// =====================================================================

export function prefillView(ctx: Ctx, a: InvestmentAccount) {
  const s = db();
  const p = a.onboarding.prefill;
  const job = p ? s.jobs.find((j) => j.id === p.jobId) : undefined;
  const r = job ? jobResult(job) : undefined;
  const docs = (p?.documentIds ?? []).map((id) => s.documents.find((d) => d.id === id)).filter((d): d is PortalDocument => !!d && canSeeDocument(ctx, d));
  const suggestions = Object.entries(p?.suggestions ?? {}).map(([key, sg]) => {
    const [step, field] = splitKey(key);
    const spec = stepSpec(a.workflowKey, step);
    const f = spec?.fields.find((x) => x.key === field);
    const doc = s.documents.find((d) => d.id === sg.sourceDocId);
    const current = a.onboarding.stepData[step]?.[field];
    return {
      key,
      stepId: step,
      step: spec?.title ?? step,
      field,
      label: f?.label ?? field,
      value: sg.value,
      display: f ? displayValue(f, sg.value) : String(sg.value),
      current: isEmpty(current) ? null : current,
      currentDisplay: isEmpty(current) ? null : f ? displayValue(f, current) : String(current),
      conflict: !isEmpty(current) && !sameValue(current, sg.value),
      quote: sg.quote,
      sourceText: sg.sourceText,
      spans: sg.spans ?? [],
      verification: sg.verification,
      status: sg.status ?? "suggested",
      suggestedBy: sg.suggestedBy ?? "agent",
      sourceDocId: sg.sourceDocId,
      sourceDoc: doc ? { id: doc.id, title: doc.title, fileId: doc.fileId, kycType: doc.kycType, mediaType: s.files.find((f) => f.id === doc.fileId)?.mediaType ?? "application/pdf", pages: s.files.find((f) => f.id === doc.fileId)?.pages ?? null } : null,
      onPath: a.onboarding.sequence.includes(step),
    };
  });
  const seq = a.onboarding.sequence;
  suggestions.sort((x, y) => seq.indexOf(x.stepId) - seq.indexOf(y.stepId));
  return {
    account: { id: a.id, number: a.number, name: a.name, accountType: a.accountType, entityType: a.entityType, workflowKey: a.workflowKey, status: a.status },
    canEdit: canEdit(ctx, a),
    status: p?.status ?? null,
    jobId: p?.jobId ?? null,
    runId: p?.runId ?? null,
    error: p?.error ?? null,
    at: p?.at ?? null,
    documents: docs.map((d) => ({
      id: d.id,
      title: d.title,
      kycType: d.kycType,
      typeLabel: d.kycType ? KYC_TYPE_LABELS[d.kycType] : "Document",
      fileId: d.fileId,
      mediaType: s.files.find((f) => f.id === d.fileId)?.mediaType ?? "application/pdf",
      pages: s.files.find((f) => f.id === d.fileId)?.pages ?? null,
      expiresAt: d.expiresAt,
      date: d.date,
      processing: d.processing,
      read: (() => {
        const rd = r?.reads[d.id] ?? cachedRead(d.id, d.fileId);
        return rd ? { mode: rd.mode, documentType: rd.documentType, readable: rd.readable, values: Object.values(rd.values).filter((x) => x && (x as { value?: unknown }).value != null).length, persons: rd.persons.length } : null;
      })(),
      error: r?.errors[d.id] ?? null,
    })),
    suggestions,
    counts: {
      total: suggestions.length,
      pending: suggestions.filter((x) => x.status === "suggested").length,
      conflicts: suggestions.filter((x) => x.status === "suggested" && x.conflict).length,
      applied: suggestions.filter((x) => x.status === "applied").length,
      dismissed: suggestions.filter((x) => x.status === "dismissed").length,
      steps: new Set(suggestions.map((x) => x.stepId)).size,
    },
  };
}

/**
 * Apply suggestions to the answers: the given keys (conflicts included when named), or every pending suggestion for
 * an empty field. A person applying them also completes the steps that now validate; an agent only fills them in.
 */
export function applySuggestions(ctx: Ctx, a: InvestmentAccount, keys?: string[], opts: { overwrite?: boolean } = {}) {
  if (!canEdit(ctx, a)) throw new PortalError(`${a.number} is ${a.status.replace(/_/g, " ")} — the onboarding cannot be changed now`);
  const p = a.onboarding.prefill;
  if (!p) throw new PortalError(`${a.number} has no prefill suggestions — upload documents first`);
  const o = a.onboarding;
  const targets = keys?.length ? keys : Object.keys(p.suggestions).filter((k) => !p.suggestions[k].status || p.suggestions[k].status === "suggested");
  const applied: string[] = [];
  const skipped: { key: string; reason: string }[] = [];
  const steps = new Set<string>();
  for (const key of targets) {
    const sg = p.suggestions[key];
    if (!sg) {
      skipped.push({ key, reason: "no such suggestion" });
      continue;
    }
    const [step, f] = splitKey(key);
    const spec = stepSpec(a.workflowKey, step);
    if (!spec || !o.sequence.includes(step)) {
      skipped.push({ key, reason: "step not on this account's path" });
      continue;
    }
    const current = o.stepData[step]?.[f];
    if (!isEmpty(current) && !sameValue(current, sg.value) && !keys?.length && !opts.overwrite) {
      skipped.push({ key, reason: "field already answered (conflict) — name it explicitly to overwrite" });
      continue;
    }
    const prev = o.stepData[step] ?? {};
    const { _seeded: _s, ...rest } = prev;
    o.stepData[step] = { ...rest, [f]: sg.value };
    sg.status = "applied";
    applied.push(key);
    steps.add(step);
  }
  const human = ctx.actor.type === "user";
  const completed: string[] = [];
  const toReview: { stepId: string; reason: string }[] = [];
  const ctxStep = { workflowKey: a.workflowKey, accountType: a.accountType, entityType: a.entityType };
  for (const step of steps) {
    const spec = stepSpec(a.workflowKey, step)!;
    const v = validateStepValues(spec, o.stepData[step], ctxStep);
    const valid = !v.issues.length && !v.missing.length;
    // A step that was complete stays complete when the applied values still validate (the check used to run after removing it).
    const wasComplete = o.completedStepIds.includes(step);
    o.completedStepIds = o.completedStepIds.filter((x) => x !== step);
    if (valid && (human || wasComplete)) {
      o.completedStepIds.push(step);
      completed.push(step);
    } else if (valid) {
      toReview.push({ stepId: step, reason: "Filled in from documents: the investor or advisor reviews the suggested values and saves the step" });
    } else {
      const other = v.issues.filter((x) => !v.missing.includes(x.field)).map((x) => `${x.field}: ${x.message}`);
      toReview.push({ stepId: step, reason: [...(v.missing.length ? [`Still missing: ${v.missing.join(", ")}`] : []), ...other].join("; ") || "Needs review" });
    }
  }
  if (Object.values(p.suggestions).every((s) => s.status && s.status !== "suggested")) p.status = "applied";
  if (applied.length) {
    o.updatedAt = nowIso();
    o.startedAt ??= o.updatedAt;
    if (a.status === "draft") a.status = "onboarding";
    refreshDerived(a);
    audit(ctx, "onboarding.prefill_applied", "account", a.id, a.investorId, `Applied ${applied.length} suggested answer${applied.length === 1 ? "" : "s"} from documents to ${a.number}`, applied.slice(0, 12).map((k) => ({ field: k, from: null as never, to: p.suggestions[k].value as never })), { feed: isAdmin(ctx), href: `/accounts/${a.id}/prefill` });
  }
  const ev = evaluation(a);
  return { applied, skipped, stepsUpdated: [...steps], stepsCompleted: completed, stepsToReview: toReview, nextStepId: ev.nextStepId, completed: ev.completed, total: ev.total };
}

export function dismissSuggestions(ctx: Ctx, a: InvestmentAccount, keys: string[]) {
  const p = a.onboarding.prefill;
  if (!p) throw new PortalError(`${a.number} has no prefill suggestions`);
  const done: string[] = [];
  for (const k of keys) {
    const sg = p.suggestions[k];
    if (!sg) throw new PortalError(`No suggestion for ${k}`);
    sg.status = "dismissed";
    done.push(k);
  }
  if (Object.values(p.suggestions).every((s) => s.status && s.status !== "suggested")) p.status = "applied";
  a.onboarding.updatedAt = nowIso();
  audit(ctx, "onboarding.prefill_dismissed", "account", a.id, a.investorId, `Dismissed ${done.length} suggested answer${done.length === 1 ? "" : "s"} on ${a.number}`, undefined, { feed: false });
  return { dismissed: done };
}

/** Verify an agent's quote against the document text: verified when the quote is printed in the document. */
function verifyQuote(doc: PortalDocument, quote: string): PrefillSuggestion["verification"] {
  const f = db().files.find((x) => x.id === doc.fileId);
  const squash = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
  if (!f?.text) return "unverified";
  return squash(f.text).includes(squash(quote)) ? "verified" : "not-in-pdf";
}

export function saveAgentSuggestions(ctx: Ctx, a: InvestmentAccount, list: { field: string; value: unknown; sourceDocId: string; quote: string }[]) {
  if (!canEdit(ctx, a)) throw new PortalError(`${a.number} is ${a.status.replace(/_/g, " ")} — suggestions cannot be added now`);
  const s = db();
  const o = a.onboarding;
  o.prefill ??= { jobId: "", status: "ready", documentIds: [], suggestions: {}, at: nowIso() };
  const p = o.prefill;
  const saved: string[] = [];
  const rejected: { field: string; reason: string }[] = [];
  for (const item of list) {
    const [step, f] = splitKey(item.field);
    const spec = stepSpec(a.workflowKey, step);
    const fs = spec?.fields.find((x) => x.key === f);
    if (!spec || !fs || !f) {
      rejected.push({ field: item.field, reason: "unknown field — use get_onboarding_step_schema for the field names" });
      continue;
    }
    if (!o.sequence.includes(step)) {
      rejected.push({ field: item.field, reason: "step is not on this account's path" });
      continue;
    }
    const doc = s.documents.find((d) => d.id === item.sourceDocId && (d.accountId === a.id || a.documents.includes(d.id)) && canSeeDocument(ctx, d));
    if (!doc) {
      rejected.push({ field: item.field, reason: `document ${item.sourceDocId} not found on this account` });
      continue;
    }
    const old = p.suggestions[item.field];
    if (old && old.status === "applied") {
      rejected.push({ field: item.field, reason: "a suggestion for this field was already applied" });
      continue;
    }
    if (old && old.suggestedBy === "reader" && old.verification === "verified" && (!old.status || old.status === "suggested") && sameValue(old.value, item.value)) continue;
    const current = o.stepData[step]?.[f];
    p.suggestions[item.field] = {
      value: item.value,
      sourceDocId: doc.id,
      quote: item.quote,
      sourceText: item.quote,
      verification: verifyQuote(doc, item.quote),
      status: "suggested",
      suggestedBy: "agent",
      existingValue: isEmpty(current) ? undefined : current,
    };
    if (!p.documentIds.includes(doc.id)) p.documentIds.push(doc.id);
    saved.push(item.field);
  }
  if (saved.length) {
    if (p.status === "applied" || p.status === "failed") p.status = "ready";
    p.at = nowIso();
    if (ctx.actor.runId) p.runId = ctx.actor.runId;
    audit(ctx, "onboarding.prefill_suggested", "account", a.id, a.investorId, `${ctx.actor.name} suggested ${saved.length} answer${saved.length === 1 ? "" : "s"} from documents for ${a.number}`, undefined, { feed: false });
  }
  return { saved, rejected, pending: Object.values(p.suggestions).filter((x) => !x.status || x.status === "suggested").length };
}

// =====================================================================
// extract_kyc_fields: one document's cited facts (cached)
// =====================================================================

export function cachedRead(docId: string, fileId: string): KycRead | undefined {
  for (const j of [...db().jobs].reverse()) {
    const r = (j.result as Partial<PrefillJobResult> | undefined)?.reads?.[docId];
    if (r && r.fileId === fileId) return r;
  }
  return undefined;
}

export async function extractKycFields(ctx: Ctx, doc: PortalDocument): Promise<KycRead> {
  const hit = cachedRead(doc.id, doc.fileId);
  if (hit) return hit;
  const loaded = await loadDocument(doc.fileId);
  if (loaded.passwordProtected) throw new PortalError("The document is password protected");
  const read = await readKycDocument(loaded);
  const acc = db().accounts.find((a) => a.id === doc.accountId || a.documents.includes(doc.id));
  db().jobs.push({ id: newId("job"), kind: "other", accountId: acc?.id, investorId: doc.investorId ?? acc?.investorId, documentIds: [doc.id], status: "done", result: { reads: { [doc.id]: read }, errors: {}, autoTyped: [] }, createdBy: ctx.actor, createdAt: nowIso(), finishedAt: nowIso() });
  if (read.documentType && (!doc.kycType || doc.kycType === "other") && read.documentType !== "other") doc.kycType = read.documentType;
  persist();
  return read;
}

/** A compact, agent-friendly view of a read: value, quote, page and verification per fact. */
export function compactRead(doc: PortalDocument, r: KycRead) {
  const page = (c: CitedReadValue) => (c.spans[0] ? c.spans[0].pageIndex + 1 : null);
  return {
    documentId: doc.id,
    title: doc.title,
    documentType: r.documentType,
    mode: r.mode,
    readable: r.readable,
    readAt: r.readAt,
    facts: Object.fromEntries(Object.entries(r.values).map(([k, c]) => [k, { value: c!.value, quote: c!.sourceText, page: page(c!), verification: c!.verification }])),
    persons: r.persons.map((p) => ({ name: p.name.value, role: p.role, ownershipPct: p.ownershipPct.value ? Number(p.ownershipPct.value) : null, nationality: p.nationality.value, dateOfBirth: p.dateOfBirth.value, quote: p.name.sourceText, verification: p.name.verification })),
    note: r.mode === "scan" ? "Scanned document: values are unverified (no text layer to check them against)." : undefined,
  };
}

export { ensureOnboardingSpecs, countryName };
export type { Actor };
