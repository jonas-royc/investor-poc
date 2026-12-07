import { investorRunView } from "@/lib/ai-runs";
import { getRun } from "@/lib/runner";
import { currentSession, notFound, unauthorized } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await currentSession();
  if (!session) return unauthorized();
  const run = await getRun((await params).id);
  // Investors may follow runs started for them (e.g. their onboarding prefill); admins see every run.
  // An investor may follow runs started for their profile, and runs they started themselves.
  if (!run || (session.role === "investor" && run.owner !== session.user && (!session.investorId || run.investorId !== session.investorId))) return notFound("Run not found");
  // Area D: investors get the result view only (status + final message of runs in their own scope); logs stay admin-only.
  return Response.json(session.role === "investor" ? investorRunView(run, session.user) : run);
}
