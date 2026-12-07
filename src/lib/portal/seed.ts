import "server-only";
import { existsSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { ensureDemoUsers } from "../users";
import { FILES_DIR } from "./documents/files";
import { db, resetState } from "./db";
import { resealAudit } from "./integrity";
import { seedEngagement } from "./seeds/engagement";
import { seedInvestors } from "./seeds/investors";
import { seedOpportunities } from "./seeds/opportunities";
import { seedPortfolio } from "./seeds/portfolio";
import { resetSeedKit } from "./seeds/kit";

/**
 * The deterministic demo world (SPEC §7). Dates are relative to the moment of seeding. Order:
 *   opportunities (+ data rooms) → investors (+ accounts, onboarding, KYC documents) → portfolio (holdings,
 *   subscriptions, transactions, notices, reports) → engagement (invites, threads, proposals, communications,
 *   notifications, outbox, GP exchanges, notes).
 * The audit log is sorted by time and sealed at the end. Demo logins (users.json) are added if missing.
 * `npm run reset` + restart, or Settings → Demo data → Reset, rebuilds it.
 * Deterministic helpers (rand, sid, ago, actors) live in ./seeds/kit.ts.
 */
export { ADVISOR, ADVISOR2, GP, SEED_ACTOR, SEED_TODAY, ago, agoIso, rand, sid, userAt } from "./seeds/kit";

function clearSeededFiles() {
  if (!existsSync(FILES_DIR)) return;
  for (const f of readdirSync(FILES_DIR)) if (f.startsWith("fil_s")) rmSync(path.join(FILES_DIR, f), { force: true });
}

export async function seedDemoData() {
  resetState();
  resetSeedKit();
  clearSeededFiles();
  ensureDemoUsers();

  await seedOpportunities();
  await seedInvestors();
  await seedPortfolio();
  await seedEngagement();

  const s = db();
  s.audit.sort((a, b) => a.at.localeCompare(b.at));
  resealAudit(s.audit);
  for (const inv of s.investors) inv.activity.sort((a, b) => a.at.localeCompare(b.at));
  for (const a of s.accounts) a.activity.sort((x, y) => x.at.localeCompare(y.at));
  s.notifications.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  s.outbox.sort((a, b) => a.at.localeCompare(b.at));
}
