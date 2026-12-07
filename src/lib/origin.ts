import "server-only";

/**
 * In-app agents reach the portal MCP server over HTTP on this same server (loopback), exactly like an external
 * client would. The origin (scheme://host:port, without the base path) comes from INVESTOR_PORTAL_URL, otherwise from
 * the last request the server saw, otherwise localhost:$PORT. Set INVESTOR_PORTAL_URL behind a reverse proxy.
 */
const g = globalThis as unknown as { __origin?: string };

export function rememberOrigin(req: Request) {
  if (process.env.INVESTOR_PORTAL_URL) return;
  try {
    const u = new URL(req.url);
    // Always loop back over plain HTTP to localhost on the same port: avoids TLS and proxies.
    g.__origin = `http://127.0.0.1:${u.port || process.env.PORT || 3000}`;
  } catch {}
}

export function appOrigin(): string {
  return process.env.INVESTOR_PORTAL_URL ?? g.__origin ?? `http://127.0.0.1:${process.env.PORT ?? 3000}`;
}
