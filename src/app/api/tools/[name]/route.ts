import { userActor } from "@/lib/portal/audit";
import { ready } from "@/lib/portal/db";
import { executeTool, getTool } from "@/lib/portal/tools";
import { rememberOrigin } from "@/lib/origin";
import { currentUser, unauthorized } from "@/lib/session";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ name: string }> };

/**
 * The UI calls the same tool registry the agents use over MCP, as the signed-in user.
 * GET  /api/tools/<name>?input=<json>  — read-only tools
 * POST /api/tools/<name>  body: input  — any tool
 * Runs with the signed-in person's access scope (investors only see their own data: errors say "… not found").
 */
async function run(req: Request, name: string, input: unknown) {
  rememberOrigin(req);
  const user = await currentUser();
  if (!user) return unauthorized();
  await ready();
  const r = await executeTool(name, input, userActor(user));
  if (!r.ok && /only available to advisors|not available/i.test(r.error ?? "")) return Response.json({ error: r.error }, { status: 403 });
  if (!r.ok && / not found$/i.test(r.error ?? "")) return Response.json({ error: r.error }, { status: 404 });
  if (!r.ok) return Response.json({ error: r.error }, { status: 400 });
  return Response.json("result" in r ? r.result : r);
}

export async function GET(req: Request, { params }: Ctx) {
  const { name } = await params;
  const t = getTool(name);
  if (!t) return Response.json({ error: `Unknown tool ${name}` }, { status: 404 });
  if (t.effect !== "read") return Response.json({ error: "Use POST for tools that change data" }, { status: 405 });
  let input: unknown = {};
  const raw = new URL(req.url).searchParams.get("input");
  if (raw) {
    try {
      input = JSON.parse(raw);
    } catch {
      return Response.json({ error: "input must be JSON" }, { status: 400 });
    }
  }
  return run(req, name, input);
}

export async function POST(req: Request, { params }: Ctx) {
  const { name } = await params;
  let input: unknown = {};
  try {
    input = await req.json();
  } catch {}
  return run(req, name, input);
}
