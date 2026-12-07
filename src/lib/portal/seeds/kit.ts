import "server-only";
import type { Actor, ISODate } from "../types";
import { addDays } from "../util";

/**
 * Deterministic seed helpers shared by src/lib/portal/seed.ts and the seeds/*.ts modules (kept in their own module so
 * the seed modules never import seed.ts — that would be a circular import).
 */

export const SEED_ACTOR: Actor = { type: "system", id: "seed", name: "Data migration" };
export const GP: Actor = { type: "system", id: "gp", name: "ROYC Fund Operations (GP)" };
export const userAt = (username: string, name: string): Actor => ({ type: "user", id: username, name });
export const ADVISOR: Actor = userAt("advisor", "Mette Kjær");
export const ADVISOR2: Actor = userAt("advisor2", "Jonas Berg");

// ---------- deterministic helpers ----------

let state = 1;
/** Deterministic pseudo-random number in [0, 1) (mulberry32). */
export function rand(): number {
  state |= 0;
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const int = (min: number, max: number) => min + Math.floor(rand() * (max - min + 1));
export const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)];
export const chance = (p: number) => rand() < p;
/** Round to a "nice" investment amount. */
export const nice = (n: number, step = 25_000) => Math.max(step, Math.round(n / step) * step);

const counters = new Map<string, number>();
/** Deterministic id: sid("acc") → acc_s0001. Runtime ids (newId) never collide with this form. */
export function sid(prefix: string): string {
  const n = (counters.get(prefix) ?? 0) + 1;
  counters.set(prefix, n);
  return `${prefix}_s${String(n).padStart(4, "0")}`;
}

export let SEED_TODAY: ISODate = new Date().toISOString().slice(0, 10);
/** Date `days` ago (negative = in the future). */
export const ago = (days: number): ISODate => addDays(SEED_TODAY, -days);
/** Timestamp `days` ago at a working-hours time derived from the day count. */
export const agoIso = (days: number, hour = 9 + (Math.abs(Math.round(days * 7)) % 8)): string => `${ago(Math.floor(days))}T${String(hour).padStart(2, "0")}:${String(Math.abs(Math.round(days * 37)) % 60).padStart(2, "0")}:00.000Z`;

/** Reset the generator, the id counters and "today" (called at the start of every seed). */
export function resetSeedKit(seed = 20261206) {
  state = seed;
  counters.clear();
  SEED_TODAY = new Date().toISOString().slice(0, 10);
}
