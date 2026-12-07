import "server-only";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../users";
import type {
  ApiKey,
  Approval,
  AuditEvent,
  Communication,
  DocumentJob,
  GpExchange,
  Holding,
  InvestmentAccount,
  Investor,
  InvestorNote,
  Invite,
  MessageThread,
  Opportunity,
  OutboxMessage,
  PortalDocument,
  PortalNotification,
  Proposal,
  RedemptionRequest,
  Settings,
  StoredFile,
  Subscription,
  Transaction,
} from "./types";
import type { AgentDefinition } from "../types";

/**
 * The "database": one JSON file per collection in data/db/ (INVESTOR_PORTAL_DATA_DIR overrides ./data). The dataset
 * is small, so it is loaded into memory once and every mutation is written back atomically (temp file + rename) for
 * the collections that changed. Services mutate the in-memory state synchronously and then call persist(), so there
 * are no interleaving writes inside one Node process.
 *
 * Adding state: add the entity type to types.ts, a field here in DbState AND its name in COLLECTIONS.
 */
export interface DbState {
  investors: Investor[];
  accounts: InvestmentAccount[];
  opportunities: Opportunity[];
  subscriptions: Subscription[];
  holdings: Holding[];
  transactions: Transaction[];
  redemptions: RedemptionRequest[];
  documents: PortalDocument[];
  invites: Invite[];
  proposals: Proposal[];
  threads: MessageThread[];
  communications: Communication[];
  outbox: OutboxMessage[];
  gpExchanges: GpExchange[];
  notes: InvestorNote[];
  jobs: DocumentJob[];
  files: StoredFile[];
  notifications: PortalNotification[];
  approvals: Approval[];
  audit: AuditEvent[];
  apiKeys: ApiKey[];
  agents: AgentDefinition[];
}

export type CollectionName = keyof DbState;

export const COLLECTIONS: CollectionName[] = [
  "investors", "accounts", "opportunities", "subscriptions", "holdings", "transactions", "redemptions", "documents",
  "invites", "proposals", "threads", "communications", "outbox", "gpExchanges", "notes", "jobs", "files",
  "notifications", "approvals", "audit", "apiKeys", "agents",
];

export const DB_DIR = path.join(DATA_DIR, "db");
const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");

interface Store {
  state: DbState;
  settings: Settings;
  /** Snapshot of each collection's serialized form at last write, to detect changes cheaply. */
  written: Map<string, string>;
  seeded: boolean;
}

const g = globalThis as unknown as { __ipStore?: Store; __ipSeeding?: Promise<void>; __ipAgentsSynced?: boolean };

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw err;
  }
}

function writeJsonAtomic(file: string, text: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, text, "utf8");
  renameSync(tmp, file);
}

export const DEFAULT_SETTINGS: Settings = {
  approvalPolicy: {},
  // Four-eyes for people on bulk communications out of the box, so maker-checker between two advisors is demonstrable.
  fourEyesForPeople: { send_communication: true },
  automations: { prefillOnUpload: true, precheckOnSubmit: true, explainNewDocuments: true, triageInbox: true },
  gpSimulator: { autoAcknowledge: true, reviewerName: "ROYC Investor Services" },
};

function load(): Store {
  const state = {} as DbState;
  const written = new Map<string, string>();
  for (const name of COLLECTIONS) {
    const file = path.join(DB_DIR, `${name}.json`);
    const data = readJson<unknown[]>(file, []);
    (state as unknown as Record<string, unknown[]>)[name] = data;
    written.set(name, JSON.stringify(data));
  }
  const settings = { ...DEFAULT_SETTINGS, ...readJson<Partial<Settings>>(SETTINGS_FILE, {}) } as Settings;
  settings.automations = { ...DEFAULT_SETTINGS.automations, ...(settings.automations ?? {}) };
  settings.fourEyesForPeople ??= {};
  settings.gpSimulator = { ...DEFAULT_SETTINGS.gpSimulator, ...(settings.gpSimulator ?? {}) };
  return { state, settings, written, seeded: existsSync(path.join(DB_DIR, ".seeded")) };
}

function store(): Store {
  g.__ipStore ??= load();
  return g.__ipStore;
}

/** The live in-memory state. Call `await ready()` once per request before using it. */
export function db(): DbState {
  return store().state;
}

export function settings(): Settings {
  return store().settings;
}

export function saveSettings(next: Settings) {
  store().settings = next;
  writeJsonAtomic(SETTINGS_FILE, JSON.stringify(next, null, 2));
}

/** Write every collection whose content changed since the last write. */
export function persist() {
  const s = store();
  for (const name of COLLECTIONS) {
    const text = JSON.stringify(s.state[name]);
    if (s.written.get(name) !== text) {
      // Pretty-print for humans browsing data/db; the change detection uses the compact form.
      writeJsonAtomic(path.join(DB_DIR, `${name}.json`), JSON.stringify(s.state[name], null, 1));
      s.written.set(name, text);
    }
  }
}

/** Ensure the store is loaded and seeded with demo data on first start. */
export async function ready(): Promise<DbState> {
  const s = store();
  if (!s.seeded) {
    g.__ipSeeding ??= (async () => {
      const { seedDemoData } = await import("./seed");
      await seedDemoData();
      persist();
      writeJsonAtomic(path.join(DB_DIR, ".seeded"), JSON.stringify({ seededAt: new Date().toISOString() }));
      s.seeded = true;
    })();
    g.__ipSeeding.catch(() => (g.__ipSeeding = undefined));
    await g.__ipSeeding;
  }
  if (!g.__ipAgentsSynced) {
    g.__ipAgentsSynced = true;
    const { syncBuiltInAgents } = await import("./agents-sync");
    if (syncBuiltInAgents(s.state)) persist();
  }
  return s.state;
}

/**
 * Rebuild the original demo dataset. Keeps API keys (and, unless told otherwise, agent configurations);
 * user accounts and settings live in separate files and are never touched.
 */
export async function reseedDemo(opts: { keepAgents: boolean }) {
  await ready();
  const s = store();
  const apiKeys = s.state.apiKeys;
  const agents = s.state.agents;
  const { seedDemoData } = await import("./seed");
  await seedDemoData();
  s.state.apiKeys = apiKeys;
  if (opts.keepAgents) s.state.agents = agents;
  // Add built-in agents that are new since the last sync, and update the ones nobody edited.
  const { syncBuiltInAgents } = await import("./agents-sync");
  syncBuiltInAgents(s.state);
  persist();
}

/** Wipe in-memory state (used by the seeder before generating data). */
export function resetState() {
  const s = store();
  for (const name of COLLECTIONS) (s.state as unknown as Record<string, unknown[]>)[name] = [];
}

export function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36).slice(-5)}${randomBytes(3).toString("hex")}`;
}

export const nowIso = () => new Date().toISOString();

/** Deterministic-looking short random token (invite links). */
export const newToken = (bytes = 18) => randomBytes(bytes).toString("base64url");
