import "server-only";
import { startAutomation } from "../automations";
import { db, settings } from "./db";
import type { Ctx } from "./util";

/**
 * AREA D — the event triggers that hand work to AI agents (SPEC §8.2). Other areas call these from their tools'
 * `after` hooks so the agent ids, task wording, settings switch and scope live in one place:
 *
 *   after: (ctx, i, r) => triggerPrefill(ctx, acc.id, docIds)           // B: start_prefill
 *   after: (ctx, i, r) => triggerPrecheck(ctx, acc.id)                  // B: submit_onboarding
 *   after: (ctx, i, r) => triggerDocumentExplainer(ctx, [doc.id, …])     // A/C: upload / publish notices & reports
 *   after: (ctx, i, r) => triggerInboxTriage(ctx, thread.id)            // A: send_message from an investor
 *   after: (ctx, i, r) => triggerInviteAccepted(ctx, invite.id)         // C: /api/invite/<token> accept
 *
 * Every function is fire-and-forget safe: it returns the run id or null (switched off, agent disabled, or the actor is
 * an agent — agents never trigger automations, which prevents loops). Errors are swallowed.
 *
 * Scope: advisor-side work (pre-check, triage, explaining GP documents, invite follow-up) runs as "system" (admin
 * scope) and is linked to the investor; prefill runs as the person who uploaded (an investor ⇒ investor-scoped run,
 * which can only touch that investor's account).
 */

async function safe(p: () => Promise<string | null>): Promise<string | null> {
  try {
    return await p();
  } catch {
    return null;
  }
}

/** prefill_documents_uploaded → Onboarding Prefill (runs as the uploader). */
export function triggerPrefill(ctx: Pick<Ctx, "actor">, accountId: string, documentIds: string[] = []) {
  return safe(async () => {
    const acc = db().accounts.find((a) => a.id === accountId);
    if (!acc) return null;
    return startAutomation({
      setting: "prefillOnUpload",
      agentId: "onboarding-prefill",
      task: `Prefill the onboarding of account ${acc.id} (${acc.number}, ${acc.name}, ${acc.accountType}${acc.entityType ? ` ${acc.entityType}` : ""}, workflow ${acc.workflowKey}) from the KYC documents just uploaded${documentIds.length ? `: ${documentIds.join(", ")}` : ""}. Suggest values only for empty fields, each with its source quote.`,
      actor: ctx.actor,
      trigger: { kind: "prefill_documents_uploaded", refId: acc.id, label: acc.number },
      investorId: acc.investorId,
    });
  });
}

/** onboarding_submitted → KYC Pre-check (advisor-side: admin scope). */
export function triggerPrecheck(ctx: Pick<Ctx, "actor">, accountId: string) {
  return safe(async () => {
    const acc = db().accounts.find((a) => a.id === accountId);
    if (!acc) return null;
    return startAutomation({
      setting: "precheckOnSubmit",
      agentId: "kyc-precheck",
      task: `Run the KYC pre-check for account ${acc.id} (${acc.number}, ${acc.name}), just submitted to the GP. Write the pre-check brief onto the account.`,
      actor: ctx.actor,
      trigger: { kind: "onboarding_submitted", refId: acc.id, label: acc.number },
      runAs: "system",
      investorId: acc.investorId,
    });
  });
}

/**
 * document_published → Document Explainer. Pass the new documents (one investor's or many). Investor-specific
 * documents are grouped into one run per investor (at most 12 documents per run), so each run is linked to its
 * investor and the summaries appear on their documents.
 */
export function triggerDocumentExplainer(ctx: Pick<Ctx, "actor">, documentIds: string[]) {
  return safe(async () => {
    const s = db();
    const docs = documentIds.map((id) => s.documents.find((d) => d.id === id)).filter((d) => d && d.category !== "kyc" && d.category !== "brief" && d.category !== "data_room");
    const byInvestor = new Map<string, string[]>();
    for (const d of docs) {
      const inv = d!.investorId ?? s.accounts.find((a) => a.id === d!.accountId)?.investorId ?? s.holdings.find((h) => h.id === d!.holdingId)?.investorId ?? "";
      byInvestor.set(inv, [...(byInvestor.get(inv) ?? []), d!.id]);
    }
    let first: string | null = null;
    for (const [investorId, ids] of byInvestor) {
      for (let k = 0; k < ids.length; k += 12) {
        const chunk = ids.slice(k, k + 12);
        const name = s.investors.find((i) => i.id === investorId)?.name;
        const id = await startAutomation({
          setting: "explainNewDocuments",
          agentId: "document-explainer",
          task: `Write plain-language summaries for ${chunk.length === 1 ? "the newly published document" : `these ${chunk.length} newly published documents`}${name ? ` for ${name} (${investorId})` : ""}: ${chunk.join(", ")}.`,
          actor: ctx.actor,
          trigger: { kind: "document_published", refId: chunk[0], label: chunk.length === 1 ? (s.documents.find((d) => d.id === chunk[0])?.title ?? chunk[0]) : `${chunk.length} documents` },
          runAs: "system",
          investorId: investorId || undefined,
        });
        first ??= id;
      }
    }
    return first;
  });
}

/** message_received → Inbox Triage (advisor-side: admin scope; never for messages written by advisors). */
export function triggerInboxTriage(ctx: Pick<Ctx, "actor">, threadId: string) {
  return safe(async () => {
    const t = db().threads.find((x) => x.id === threadId);
    if (!t) return null;
    const last = t.messages.filter((m) => !m.draft).at(-1);
    if (last && last.fromRole !== "investor") return null;
    return startAutomation({
      setting: "triageInbox",
      agentId: "inbox-triage",
      task: `Triage the new investor message in thread ${t.id} ("${t.subject}") and draft a reply for the advisor.`,
      actor: ctx.actor,
      trigger: { kind: "message_received", refId: t.id, label: t.subject },
      runAs: "system",
      investorId: t.investorId,
    });
  });
}

/**
 * invite_accepted → Invite Assistant (welcome follow-up: advisor note + welcome message draft). There is no settings
 * switch for it in the foundation's Settings.automations, so it is on unless `inviteFollowUp` is explicitly false.
 */
export function triggerInviteAccepted(ctx: Pick<Ctx, "actor">, inviteId: string) {
  return safe(async () => {
    if (ctx.actor.type === "agent") return null;
    if ((settings().automations as unknown as Record<string, boolean | undefined>).inviteFollowUp === false) return null;
    const s = db();
    const ivt = s.invites.find((x) => x.id === inviteId);
    if (!ivt) return null;
    const agent = s.agents.find((a) => a.id === "invite-assistant" && a.enabled);
    if (!agent) return null;
    const { startAgentRun } = await import("../runner");
    return startAgentRun(
      agent,
      `Invite accepted: ${ivt.name} <${ivt.email}> (investor ${ivt.investorId}, invite ${ivt.id}) just set their password. Do the welcome follow-up.`,
      "automation",
      "system",
      { kind: "invite_accepted", refId: ivt.id, label: ivt.name },
      { investorId: ivt.investorId },
    ).run.id;
  });
}
