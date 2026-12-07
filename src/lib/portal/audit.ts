import "server-only";
import { displayName } from "../users";
import { scopeFor } from "./access";
import { db, newId, nowIso } from "./db";
import { sealAuditEvent } from "./integrity";
import { ADVISOR_SIDE_ACTIONS, type Actor, type AuditEvent } from "./types";
import type { Ctx, Scope } from "./util";

type AuditCtx = Ctx | { actor: Actor; approvedBy?: Actor; scope?: Scope };

/**
 * Append a hash-chained event to the audit trail. Events are never edited or deleted.
 *
 * Pass `investorId` whenever the event concerns an investor: the event is then also
 *  - marked `onBehalfOfInvestor` when an admin-scoped actor (an advisor, or an agent working for one) did it, and
 *  - added to that investor's activity feed, which renders "Mette Kjær (your advisor) … on your behalf".
 * Use `opts.feed: false` for internal events the investor should not see in their feed (e.g. admin notes).
 */
export function audit(
  ctx: AuditCtx,
  action: string,
  entity: string,
  entityId: string | undefined,
  investorId: string | undefined,
  summary: string,
  changes?: AuditEvent["changes"],
  opts: { feed?: boolean; href?: string; at?: string; onBehalf?: boolean } = {},
) {
  const scope = ctx.scope ?? scopeFor(ctx.actor);
  // "On behalf of" only when the advisor acts AS the investor (onboarding, subscribing, redeeming, uploading, profile).
  // Advisor-side work that merely concerns the investor (messages, proposals, reminders, invites, notes, triage, GP
  // events) keeps investorId for feeds but is not "on your behalf".
  const actsAsInvestor = opts.onBehalf ?? !ADVISOR_SIDE_ACTIONS.test(action);
  const onBehalf = investorId && actsAsInvestor && scope.kind === "admin" && ctx.actor.type !== "system" ? investorId : undefined;
  const event: AuditEvent = {
    id: newId("aud"),
    at: opts.at ?? nowIso(),
    actor: ctx.actor,
    action,
    entity,
    entityId,
    investorId,
    onBehalfOfInvestor: onBehalf,
    summary,
    approvedBy: ctx.approvedBy,
    changes: changes?.length ? changes : undefined,
  };
  const log = db().audit;
  sealAuditEvent(log, event);
  log.push(event);
  if (investorId && opts.feed !== false) {
    const inv = db().investors.find((i) => i.id === investorId);
    if (inv) {
      inv.activity ??= [];
      inv.activity.push({ id: newId("act"), at: event.at, actor: ctx.actor, kind: action, text: summary, onBehalfOfInvestor: onBehalf, href: opts.href });
      if (inv.activity.length > 300) inv.activity.splice(0, inv.activity.length - 300);
    }
  }
  return event;
}

/** Field-level diff between a record and the changes about to be applied (only fields that actually change). */
export function diffFields(before: Record<string, unknown>, changes: Record<string, unknown>): NonNullable<AuditEvent["changes"]> {
  return Object.entries(changes)
    .filter(([k, v]) => v !== undefined && JSON.stringify(before[k]) !== JSON.stringify(v))
    .map(([field, to]) => ({ field, from: before[field] ?? null, to }));
}

/** A person actor with their display name from users.json. */
export const userActor = (username: string): Actor => ({ type: "user", id: username, name: displayName(username) });
