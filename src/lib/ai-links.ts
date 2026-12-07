import "server-only";
import { randomBytes } from "node:crypto";

/**
 * Short-lived download links for documents (get_document_link, like vault-repo royc-mcp): the token itself is the
 * authorisation, so MCP clients that authenticate with an API key can hand a link to their user. Tokens live in memory
 * (one Node process) and expire after 15 minutes. The access check happened when the token was minted.
 */
const TTL_MS = 15 * 60 * 1000;
const g = globalThis as unknown as { __ipDownloadTokens?: Map<string, { fileId: string; by: string; expires: number }> };
const tokens = (g.__ipDownloadTokens ??= new Map());

export function mintDownloadToken(fileId: string, by: string): string {
  const now = Date.now();
  for (const [k, v] of tokens) if (v.expires < now) tokens.delete(k);
  const token = randomBytes(24).toString("base64url");
  tokens.set(token, { fileId, by, expires: now + TTL_MS });
  return token;
}

export function resolveDownloadToken(token: string): { fileId: string; by: string } | null {
  const t = tokens.get(token);
  if (!t) return null;
  if (t.expires < Date.now()) {
    tokens.delete(token);
    return null;
  }
  return { fileId: t.fileId, by: t.by };
}
