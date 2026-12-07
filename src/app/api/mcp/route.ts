import { authenticateMcp } from "@/lib/mcp-auth";
import { handleMcpPost } from "@/lib/mcp-server";
import { rememberOrigin } from "@/lib/origin";

export const dynamic = "force-dynamic";

/**
 * The Nordhavn Investor Portal MCP server (Streamable HTTP, stateless JSON responses).
 * Auth: `Authorization: Bearer <API key from Settings → MCP access>` (or a run token / Basic auth).
 */
export async function POST(req: Request) {
  rememberOrigin(req);
  const principal = await authenticateMcp(req.headers.get("authorization"));
  if (!principal) {
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Unauthorized: send Authorization: Bearer <API key>" } },
      { status: 401, headers: { "www-authenticate": 'Bearer realm="investor-portal-mcp"' } },
    );
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  }
  return handleMcpPost(principal, body);
}

// No server-initiated SSE stream and no sessions: clients fall back to request/response.
export function GET() {
  return new Response("This MCP server does not offer an SSE stream. POST JSON-RPC messages to this URL.", { status: 405, headers: { allow: "POST" } });
}

export function DELETE() {
  return new Response(null, { status: 405, headers: { allow: "POST" } });
}
