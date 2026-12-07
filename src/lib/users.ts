// Basic-auth users. Shared by src/proxy.ts and route handlers, so no "server-only" import here
// (it is still never bundled for the browser). Keep the hashing in sync with scripts/users.mjs.
import { createHash, createHmac, randomBytes, scrypt as scryptCb, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

export const DATA_DIR = process.env.INVESTOR_PORTAL_DATA_DIR ?? path.join(process.cwd(), "data");
export const USERS_FILE = path.join(DATA_DIR, "users.json");

/** Lowercase letters, digits and dashes. No underscores: chat files are named `<user>__<chatId>.json`. */
export const USERNAME_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

export type UserRole = "admin" | "investor";

export interface UserRecord {
  username: string;
  /** Missing ⇒ admin (backwards compatible with fund-operations-poc users.json). */
  role?: UserRole;
  /** For investor logins: the investor profile (inv_…) this login belongs to. */
  investorId?: string;
  /** Display name ("Mette Kjær"); falls back to the username. */
  name?: string;
  /** Optional email (invites accepted through /invite/<token> record it). */
  email?: string;
  /** base64 */
  salt: string;
  /** base64 scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }) */
  hash: string;
  createdAt: string;
}

const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function scrypt(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(password, salt, 64, SCRYPT, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

let cache: { mtimeMs: number; users: UserRecord[] } | null = null;

/** Users from data/users.json, re-read when the file changes (so adding a user needs no restart). */
export function loadUsers(): UserRecord[] {
  let mtimeMs: number;
  try {
    mtimeMs = statSync(USERS_FILE).mtimeMs;
  } catch {
    cache = null;
    return [];
  }
  if (cache?.mtimeMs === mtimeMs) return cache.users;
  try {
    const parsed = JSON.parse(readFileSync(USERS_FILE, "utf8")) as { users?: UserRecord[] };
    const users = (parsed.users ?? []).filter((u) => USERNAME_RE.test(u.username));
    cache = { mtimeMs, users };
    return users;
  } catch {
    return [];
  }
}

export function getUserRecord(username: string | null | undefined): UserRecord | undefined {
  if (!username) return undefined;
  return loadUsers().find((u) => u.username === username);
}

/** Role of a login: "admin" unless the record says investor. Unknown users are treated as investors without an investor (no access). */
export function userRole(username: string | null | undefined): UserRole {
  const u = getUserRecord(username);
  if (!u) return "investor";
  return u.role === "investor" ? "investor" : "admin";
}

export const displayName = (username: string | null | undefined) => getUserRecord(username)?.name ?? username ?? "—";

function writeUsers(users: UserRecord[]) {
  mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${USERS_FILE}.${process.pid}.${randomBytes(3).toString("hex")}.tmp`;
  writeFileSync(tmp, JSON.stringify({ users }, null, 2), { mode: 0o600 });
  renameSync(tmp, USERS_FILE);
  cache = null;
}

/** Create or update a login (used by the seed for demo logins and by invite acceptance). Hashing as in scripts/users.mjs. */
export function upsertUser(rec: Omit<UserRecord, "salt" | "hash" | "createdAt"> & { password?: string }): UserRecord {
  const users = [...loadUsers()];
  let u = users.find((x) => x.username === rec.username);
  const { password, ...meta } = rec;
  if (!u) {
    if (!password) throw new Error("A new user needs a password");
    u = { ...meta, salt: "", hash: "", createdAt: new Date().toISOString() };
    users.push(u);
  } else Object.assign(u, meta);
  if (password) {
    const salt = randomBytes(16);
    u.salt = salt.toString("base64");
    u.hash = scryptSync(password, salt, 64, SCRYPT).toString("base64");
  }
  writeUsers(users);
  return u;
}

/** The demo logins (SPEC §5). Investor ids are the seed's deterministic ids. */
export const DEMO_USERS: { username: string; password: string; role: UserRole; name: string; investorId?: string; email: string }[] = [
  { username: "advisor", password: "advisor-demo-2026", role: "admin", name: "Mette Kjær", email: "mette.kjaer@nordhavn.example" },
  { username: "advisor2", password: "advisor-demo-2026", role: "admin", name: "Jonas Berg", email: "jonas.berg@nordhavn.example" },
  { username: "investor", password: "investor-demo-2026", role: "investor", name: "Erik Lindqvist", investorId: "inv_lindqvist", email: "erik.lindqvist@example.se" },
  { username: "investor2", password: "investor-demo-2026", role: "investor", name: "Sofia Andersen", investorId: "inv_andersen", email: "sofia.andersen@example.dk" },
];

/** Add the demo logins that are missing (never changes an existing login's password). Returns how many were added. */
export function ensureDemoUsers(): number {
  const have = new Set(loadUsers().map((u) => u.username));
  let added = 0;
  for (const d of DEMO_USERS) {
    if (have.has(d.username)) continue;
    upsertUser(d);
    added++;
  }
  return added;
}

/** The account created first; legacy data from before multi-user support is assigned to it. */
export function firstUser(): string | undefined {
  return [...loadUsers()].sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]?.username;
}

// Successful checks are cached so scrypt runs once per credential, not once per request.
// Keyed by a hash of the header plus the users-file version, so password changes take effect.
const g = globalThis as unknown as { __authCache?: Map<string, string> };
const verified: Map<string, string> = (g.__authCache ??= new Map());

/** Returns the username for a valid `Authorization: Basic …` header, otherwise null. */
export async function verifyAuthorization(header: string | null | undefined): Promise<string | null> {
  if (!header?.startsWith("Basic ")) return null;
  const users = loadUsers();
  if (!users.length) return null;
  const key = createHash("sha256").update(`${cache?.mtimeMs}:${header}`).digest("hex");
  const hit = verified.get(key);
  if (hit) return hit;

  let decoded: string;
  try {
    decoded = Buffer.from(header.slice(6).trim(), "base64").toString("utf8");
  } catch {
    return null;
  }
  const sep = decoded.indexOf(":");
  if (sep < 1) return null;
  const username = decoded.slice(0, sep).toLowerCase();
  const password = decoded.slice(sep + 1);
  const user = users.find((u) => u.username === username);
  // Hash even for unknown users so response time doesn't reveal which usernames exist.
  const salt = user ? Buffer.from(user.salt, "base64") : Buffer.alloc(16);
  const expected = user ? Buffer.from(user.hash, "base64") : Buffer.alloc(64);
  const actual = await scrypt(password, salt);
  if (!user || actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;

  if (verified.size > 1000) verified.clear();
  verified.set(key, user.username);
  return user.username;
}

// ---------- Cookie sessions (browser sign-in form; Basic auth still works for curl / scripts) ----------

export const SESSION_COOKIE = "ip_session";
/** Admin impersonation ("Enter investor portal"): the investor id whose portal an admin is viewing. */
export const VIEW_AS_COOKIE = "ip_view_as";
export const SESSION_MAX_AGE = 30 * 24 * 3600; // seconds
const SECRET_FILE = path.join(DATA_DIR, ".session-secret");
let secret: Buffer | null = null;

function sessionSecret(): Buffer {
  if (secret) return secret;
  try {
    secret = Buffer.from(readFileSync(SECRET_FILE, "utf8").trim(), "hex");
    if (secret.length >= 32) return secret;
  } catch {}
  secret = randomBytes(32);
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(SECRET_FILE, secret.toString("hex"), { mode: 0o600 });
  return secret;
}

const sign = (payload: string) => createHmac("sha256", sessionSecret()).update(payload).digest("base64url");

/** A signed session token: base64url(username|expiresAt).signature */
export function createSessionToken(username: string): string {
  const payload = Buffer.from(`${username}|${Date.now() + SESSION_MAX_AGE * 1000}`).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function verifySessionToken(token: string | null | undefined): string | null {
  if (!token) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = Buffer.from(sign(payload));
  const actual = Buffer.from(sig);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  const [username, exp] = Buffer.from(payload, "base64url").toString("utf8").split("|");
  if (!username || !(Number(exp) > Date.now())) return null;
  // The account must still exist (removing a user ends their sessions).
  return loadUsers().some((u) => u.username === username) ? username : null;
}

export function cookieValue(cookieHeader: string | null | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

/** Username from a Basic Authorization header or the session cookie. */
export async function authenticateRequest(headers: { get(name: string): string | null }): Promise<string | null> {
  const fromCookie = verifySessionToken(cookieValue(headers.get("cookie"), SESSION_COOKIE));
  if (fromCookie) return fromCookie;
  return verifyAuthorization(headers.get("authorization"));
}

/** Check a username/password pair (for the sign-in form). */
export async function verifyPassword(username: string, password: string): Promise<string | null> {
  return verifyAuthorization(`Basic ${Buffer.from(`${username.toLowerCase()}:${password}`).toString("base64")}`);
}
