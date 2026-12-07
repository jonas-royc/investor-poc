import { redirect } from "next/navigation";
import { canSeeDocument, scopeFor } from "@/lib/portal/access";
import { userActor } from "@/lib/portal/audit";
import { db, ready } from "@/lib/portal/db";
import { currentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * /open/<id> — agent output links bare entity ids here (components/remark-app-links.ts). Redirects to the entity's
 * page in the viewer's portal: admins to /admin/…, investors to the investor portal (only for their own records;
 * anything else lands on the home page).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser();
  if (!user) redirect("/login");
  await ready();
  const s = db();
  const scope = scopeFor(userActor(user));
  const admin = scope.kind === "admin";
  const mine = (investorId?: string) => admin || (scope.kind === "investor" && !!investorId && scope.investorId === investorId);
  const prefix = id.split("_")[0];
  let to: string | undefined;
  switch (prefix) {
    case "inv":
      to = admin ? `/admin/investors/${id}` : "/settings";
      break;
    case "acc": {
      const a = s.accounts.find((x) => x.id === id);
      if (a && mine(a.investorId)) to = admin ? `/admin/accounts/${id}` : a.status === "approved" ? `/settings/accounts/${id}` : `/accounts/${id}/onboarding/${a.onboarding.sequence[a.onboarding.completedStepIds.length] ?? a.onboarding.sequence[0] ?? "account-type"}`;
      break;
    }
    case "opp":
      to = admin ? `/admin/opportunities/${id}` : `/opportunities/${id}`;
      break;
    case "sub": {
      const x = s.subscriptions.find((y) => y.id === id);
      if (x && mine(x.investorId)) to = admin ? `/admin/subscriptions/${id}` : `/opportunities/${x.opportunityId}/invest?subscription=${id}`;
      break;
    }
    case "hld": {
      const h = s.holdings.find((y) => y.id === id);
      if (h && mine(h.investorId)) to = admin ? `/admin/holdings?holding=${id}` : `/portfolio/${id}`;
      break;
    }
    case "txn": {
      const t = s.transactions.find((y) => y.id === id);
      if (t && mine(t.investorId)) to = admin ? `/admin/capital-activity?transaction=${id}` : `/portfolio/${t.holdingId}`;
      break;
    }
    case "doc": {
      const d = s.documents.find((y) => y.id === id);
      if (d && canSeeDocument({ scope }, d)) to = admin ? (d.investorId ? `/admin/investors/${d.investorId}?tab=documents&doc=${id}` : `/admin/opportunities/${d.opportunityId}`) : `/documents?doc=${id}`;
      break;
    }
    case "ivt":
      if (admin) to = `/admin/invites?invite=${id}`;
      break;
    case "prp": {
      const p = s.proposals.find((y) => y.id === id);
      if (p && mine(p.investorId)) to = admin ? `/admin/proposals/${id}` : `/opportunities?proposal=${id}`;
      break;
    }
    case "thr": {
      const t = s.threads.find((y) => y.id === id);
      if (t && mine(t.investorId)) to = admin ? `/admin/messages?thread=${id}` : `/messages?thread=${id}`;
      break;
    }
    case "com":
      if (admin) to = `/admin/communications?communication=${id}`;
      break;
    case "red": {
      const r = s.redemptions.find((y) => y.id === id);
      if (r && mine(r.investorId)) to = admin ? `/admin/holdings?holding=${r.holdingId}` : `/portfolio/${r.holdingId}`;
      break;
    }
    case "apr":
      to = admin ? "/admin/approvals" : "/confirmations";
      break;
    case "run":
      if (admin) to = `/admin/runs/${id}`;
      break;
    case "note": {
      const n = s.notes.find((y) => y.id === id);
      if (n && admin) to = `/admin/investors/${n.investorId}?tab=notes`;
      break;
    }
  }
  redirect(to ?? (admin ? "/admin" : "/"));
}
