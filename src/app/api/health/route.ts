import { hasApiKey, MODEL_ID } from "@/lib/model";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ ok: true, hasApiKey: hasApiKey(), model: MODEL_ID });
}
