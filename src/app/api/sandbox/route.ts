import { SANDBOX_IMAGE, sandboxStatus } from "@/lib/sandbox";
import { adminGuard } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  const g = await adminGuard();
  if (g instanceof Response) return g;
  return Response.json({ ...(await sandboxStatus()), image: SANDBOX_IMAGE });
}
