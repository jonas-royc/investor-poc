import "server-only";
import { getUserRecord, userRole } from "../users";
import { db } from "./db";
import type { Actor, Holding, InvestmentAccount, Investor, MessageThread, PortalDocument, Proposal, RedemptionRequest, Subscription } from "./types";
import { PortalError, type Ctx, type Scope } from "./util";

/**
 * Data access scoping (SPEC §5) — resolved in ONE place.
 *
 *   scopeFor(actor) → { kind: "admin" } | { kind: "investor", investorId }
 *
 * - People: their users.json role (missing role ⇒ admin). Investors carry their investorId.
 * - Agents, the copilots and API clients resolve through `onBehalfOf` (the username they act for). An agent run that
 *   an investor started (or an automation started for an investor) is therefore investor-scoped.
 * - System actors (seed, GP simulator, automations without an owner) are admin-scoped.
 *
 * Every tool handler that reads or writes investor data MUST go through these helpers. Errors never reveal whether
 * another investor's record exists ("… not found").
 */

export function scopeFor(actor: Actor): Scope {
  if (actor.type === "system") return { kind: "admin" };
  const username = actor.type === "user" ? actor.id : actor.onBehalfOf;
  if (!username || username === "system") return { kind: "admin" };
  if (userRole(username) === "admin") return { kind: "admin" };
  return { kind: "investor", investorId: getUserRecord(username)?.investorId ?? null };
}

export const isAdmin = (ctx: Pick<Ctx, "scope">) => ctx.scope.kind === "admin";

/** Throw unless the actor is admin-scoped (use in "user"-audience tools that only admins may call). */
export function requireAdmin(ctx: Pick<Ctx, "scope">, what = "This action") {
  if (ctx.scope.kind !== "admin") throw new PortalError(`${what} is only available to advisors`);
}

/** The investor id an investor-scoped actor is bound to; null for admins (and for an investor login without a profile). */
export const scopeInvestorId = (ctx: Pick<Ctx, "scope">): string | null => (ctx.scope.kind === "investor" ? ctx.scope.investorId : null);

/** Investor ids the actor may see: null = all (admin). */
export function visibleInvestorIds(ctx: Pick<Ctx, "scope">): string[] | null {
  if (ctx.scope.kind === "admin") return null;
  return ctx.scope.investorId ? [ctx.scope.investorId] : [];
}

export function canSeeInvestor(ctx: Pick<Ctx, "scope">, investorId: string | undefined | null): boolean {
  if (ctx.scope.kind === "admin") return true;
  return Boolean(investorId) && ctx.scope.investorId === investorId;
}

/** Keep the items the actor may see (items carry `investorId`). */
export function filterByScope<T extends { investorId?: string }>(ctx: Pick<Ctx, "scope">, items: T[]): T[] {
  if (ctx.scope.kind === "admin") return items;
  const id = ctx.scope.investorId;
  return id ? items.filter((x) => x.investorId === id) : [];
}

/**
 * Resolve an investor id for a tool input: investors default to (and are pinned to) their own id; admins must pass one
 * when `required`. Throws when an investor names someone else.
 */
export function resolveInvestorId(ctx: Pick<Ctx, "scope">, investorId?: string | null, required = true): string | undefined {
  if (ctx.scope.kind === "investor") {
    if (!ctx.scope.investorId) throw new PortalError("This login is not linked to an investor profile");
    if (investorId && investorId !== ctx.scope.investorId) throw new PortalError(`Investor ${investorId} not found`);
    return ctx.scope.investorId;
  }
  if (!investorId && required) throw new PortalError("investorId is required");
  return investorId ?? undefined;
}

export function assertInvestorAccess(ctx: Pick<Ctx, "scope">, investorId: string): Investor {
  const inv = db().investors.find((i) => i.id === investorId);
  if (!inv || !canSeeInvestor(ctx, inv.id)) throw new PortalError(`Investor ${investorId} not found`);
  return inv;
}

/** Accepts the account id (acc_…) or its display number (NH-1042-01). */
export function assertAccountAccess(ctx: Pick<Ctx, "scope">, accountId: string): InvestmentAccount {
  const a = db().accounts.find((x) => x.id === accountId || x.number.toLowerCase() === accountId.toLowerCase());
  if (!a || !canSeeInvestor(ctx, a.investorId)) throw new PortalError(`Account ${accountId} not found`);
  return a;
}

export function assertHoldingAccess(ctx: Pick<Ctx, "scope">, holdingId: string): Holding {
  const h = db().holdings.find((x) => x.id === holdingId);
  if (!h || !canSeeInvestor(ctx, h.investorId)) throw new PortalError(`Holding ${holdingId} not found`);
  return h;
}

export function assertSubscriptionAccess(ctx: Pick<Ctx, "scope">, subscriptionId: string): Subscription {
  const s = db().subscriptions.find((x) => x.id === subscriptionId);
  if (!s || !canSeeInvestor(ctx, s.investorId)) throw new PortalError(`Subscription ${subscriptionId} not found`);
  return s;
}

export function assertRedemptionAccess(ctx: Pick<Ctx, "scope">, redemptionId: string): RedemptionRequest {
  const r = db().redemptions.find((x) => x.id === redemptionId);
  if (!r || !canSeeInvestor(ctx, r.investorId)) throw new PortalError(`Redemption request ${redemptionId} not found`);
  return r;
}

export function assertProposalAccess(ctx: Pick<Ctx, "scope">, proposalId: string): Proposal {
  const p = db().proposals.find((x) => x.id === proposalId);
  // Investors never see draft proposals.
  if (!p || !canSeeInvestor(ctx, p.investorId) || (ctx.scope.kind === "investor" && p.status === "draft")) throw new PortalError(`Proposal ${proposalId} not found`);
  return p;
}

export function assertThreadAccess(ctx: Pick<Ctx, "scope">, threadId: string): MessageThread {
  const t = db().threads.find((x) => x.id === threadId);
  if (!t || !canSeeInvestor(ctx, t.investorId)) throw new PortalError(`Message thread ${threadId} not found`);
  return t;
}

/**
 * A document is visible to admins always; to an investor when it belongs to them (investorId, or its account /
 * holding is theirs) and is marked visibleToInvestor, or when it is a data-room document of an opportunity.
 */
export function canSeeDocument(ctx: Pick<Ctx, "scope">, d: PortalDocument): boolean {
  if (ctx.scope.kind === "admin") return true;
  if (!d.visibleToInvestor) return false;
  if (d.category === "data_room" && !d.investorId && !d.accountId) return true;
  const s = db();
  const owner = d.investorId ?? (d.accountId ? s.accounts.find((a) => a.id === d.accountId)?.investorId : undefined) ?? (d.holdingId ? s.holdings.find((h) => h.id === d.holdingId)?.investorId : undefined);
  return canSeeInvestor(ctx, owner);
}

export function assertDocumentAccess(ctx: Pick<Ctx, "scope">, documentId: string): PortalDocument {
  const d = db().documents.find((x) => x.id === documentId);
  if (!d || !canSeeDocument(ctx, d)) throw new PortalError(`Document ${documentId} not found`);
  return d;
}

/** For audit/activity: the investor an admin-scoped actor is acting for (undefined when the investor acts themselves). */
export function onBehalfOfInvestor(ctx: Pick<Ctx, "scope">, investorId: string | undefined): string | undefined {
  return investorId && ctx.scope.kind === "admin" ? investorId : undefined;
}
