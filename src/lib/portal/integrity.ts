import "server-only";
import { createHash } from "node:crypto";
import type { AuditEvent } from "./types";

/**
 * Tamper evidence for the audit log. Every audit event carries `hash = sha256(prevHash + canonical(event))`, chained
 * in one global sequence. Events are never edited or deleted, so a changed, removed or re-ordered event breaks the
 * chain and is reported by `verifyAudit`. With JSON files this is detection, not prevention.
 */

export const GENESIS = "0".repeat(64);

/** JSON with sorted keys and no undefined values, so the same content always hashes the same. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

function auditPayload(e: AuditEvent) {
  const { hash: _h, prevHash: _p, ...rest } = e;
  return rest;
}

export const hashAudit = (prev: string, e: AuditEvent) => sha256(`${prev}\n${canonical(auditPayload(e))}`);

export function sealAuditEvent(audit: AuditEvent[], e: AuditEvent) {
  const prev = audit.length ? (audit[audit.length - 1].hash ?? GENESIS) : GENESIS;
  e.prevHash = prev;
  e.hash = hashAudit(prev, e);
}

/** Recompute the whole chain. Only for building demo data (events are sorted by time after seeding), never live. */
export function resealAudit(audit: AuditEvent[]) {
  let prev = GENESIS;
  for (const e of audit) {
    e.prevHash = prev;
    e.hash = hashAudit(prev, e);
    prev = e.hash;
  }
}

export function verifyAudit(audit: AuditEvent[]) {
  let prev = GENESIS;
  const broken: number[] = [];
  let unsealed = 0;
  audit.forEach((e, i) => {
    if (!e.hash) unsealed++;
    else if (e.prevHash !== prev || e.hash !== hashAudit(prev, e)) broken.push(i + 1);
    prev = e.hash ?? prev;
  });
  return {
    events: audit.length,
    ok: broken.length === 0 && unsealed === 0,
    detail: broken.length
      ? `Chain breaks at event${broken.length === 1 ? "" : "s"} ${broken.slice(0, 10).join(", ")} (counted from the oldest): an event was changed, removed or re-ordered`
      : unsealed
        ? `${unsealed} events are not sealed`
        : `${audit.length} events verified against their SHA-256 chain`,
    lastHash: audit.length ? audit[audit.length - 1].hash : GENESIS,
  };
}
