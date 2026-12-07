import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { db, newId, nowIso, persist, ready } from "./portal/db";
import type { Actor, ApiKey } from "./portal/types";
import { verifyAuthorization } from "./users";

/**
 * Who is calling the portal MCP server (the principal's actor resolves to an access scope via onBehalfOf):
 *  - in-app agent runs and the copilot get a short-lived bearer token minted per run (kept in memory),
 *    scoped to the agent's tool allow-list;
 *  - external MCP clients (Claude Code, Claude Desktop, other agent platforms) use API keys created in Settings;
 *  - Basic auth also works (handy for curl), acting as an API client of that user.
 * All of them are non-human actors, so commit tools go through the approval policy.
 */
export interface McpPrincipal {
  actor: Actor;
  /** Tool allow-list; null = every agent-visible tool. */
  allow: string[] | null;
}

const g = globalThis as unknown as { __mcpTokens?: Map<string, McpPrincipal & { expires: number }> };
const tokens = (g.__mcpTokens ??= new Map());

export function mintRunToken(principal: McpPrincipal, ttlMs = 60 * 60 * 1000): string {
  const token = `ip_run_${randomBytes(24).toString("hex")}`;
  tokens.set(token, { ...principal, expires: Date.now() + ttlMs });
  return token;
}

export function revokeRunToken(token: string) {
  tokens.delete(token);
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export async function createApiKey(owner: string, name: string): Promise<{ key: ApiKey; secret: string }> {
  await ready();
  const secret = `ip_key_${randomBytes(24).toString("hex")}`;
  const key: ApiKey = { id: newId("key"), name: name.trim() || "MCP client", prefix: secret.slice(0, 14), hash: sha(secret), owner, createdAt: nowIso() };
  db().apiKeys.push(key);
  persist();
  return { key, secret };
}

export async function revokeApiKey(id: string) {
  await ready();
  const s = db();
  s.apiKeys = s.apiKeys.filter((k) => k.id !== id);
  persist();
}

export async function authenticateMcp(authorization: string | null): Promise<McpPrincipal | null> {
  if (!authorization) return null;
  if (authorization.startsWith("Bearer ")) {
    const token = authorization.slice(7).trim();
    const run = tokens.get(token);
    if (run) {
      if (run.expires < Date.now()) {
        tokens.delete(token);
        return null;
      }
      return { actor: run.actor, allow: run.allow };
    }
    await ready();
    const h = Buffer.from(sha(token));
    const key = db().apiKeys.find((k) => {
      const kh = Buffer.from(k.hash);
      return kh.length === h.length && timingSafeEqual(kh, h);
    });
    if (!key) return null;
    key.lastUsedAt = nowIso();
    return { actor: { type: "api", id: key.id, name: key.name, onBehalfOf: key.owner }, allow: null };
  }
  const user = await verifyAuthorization(authorization);
  if (user) return { actor: { type: "api", id: `basic:${user}`, name: "MCP client", onBehalfOf: user }, allow: null };
  return null;
}
