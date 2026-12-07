import { scopeFor } from "@/lib/portal/access";
import { userActor } from "@/lib/portal/audit";
import { portfolioTotals, upcomingCalls } from "@/lib/portal/common";
import { db, ready } from "@/lib/portal/db";
import { approvalVisible } from "@/lib/portal/tools";
import { listRuns } from "@/lib/runner";
import { currentUser, unauthorized } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * Small counts for the shells (badges in the admin sidebar, investor header). Role-aware:
 * admins get queue counts across all investors; investors get their own numbers.
 * `?investorId=` lets an admin who is viewing as an investor get that investor's numbers.
 */
export async function GET(req: Request) {
  const user = await currentUser();
  if (!user) return unauthorized();
  await ready();
  const s = db();
  const scope = scopeFor(userActor(user));
  const asInvestor = scope.kind === "investor" ? scope.investorId : new URL(req.url).searchParams.get("investorId");
  if (asInvestor || scope.kind === "investor") {
    const id = asInvestor ?? "";
    const holdings = s.holdings.filter((h) => h.investorId === id && h.status === "active");
    return Response.json({
      role: scope.kind,
      investorId: id || null,
      accounts: s.accounts.filter((a) => a.investorId === id).map((a) => ({ id: a.id, number: a.number, name: a.name, status: a.status, accountType: a.accountType })),
      holdings: holdings.length,
      totals: portfolioTotals(holdings),
      upcomingCalls: upcomingCalls(30, id).length,
      unreadNotifications: s.notifications.filter((n) => n.audience === "investor" && n.investorId === id && !n.readBy.includes(user)).length,
      unreadMessages: s.threads.filter((t) => t.investorId === id && t.unreadBy.some((u) => u !== "advisors")).length,
      pendingConfirmations: s.approvals.filter((a) => a.status === "pending" && a.investorConfirmable && a.investorId === id).length,
      openSubscriptions: s.subscriptions.filter((x) => x.investorId === id && ["draft", "awaiting_signature", "signed"].includes(x.status)).length,
      openProposals: s.proposals.filter((p) => p.investorId === id && (p.status === "sent" || p.status === "viewed")).length,
    });
  }
  const running = (await listRuns({ status: "running", limit: 20 })).map((r) => ({ id: r.id, agentId: r.agentId, agentName: r.agentName }));
  return Response.json({
    role: "admin",
    running,
    investors: s.investors.length,
    accounts: s.accounts.length,
    onboarding: s.accounts.filter((a) => ["draft", "onboarding"].includes(a.status)).length,
    submitted: s.accounts.filter((a) => a.status === "submitted").length,
    changesRequested: s.accounts.filter((a) => a.status === "changes_requested").length,
    invitesOpen: s.invites.filter((i) => i.status === "sent").length,
    subscriptionsOpen: s.subscriptions.filter((x) => ["draft", "awaiting_signature", "signed", "submitted_to_gp"].includes(x.status)).length,
    upcomingCalls: upcomingCalls(30).length,
    overdueCalls: s.transactions.filter((t) => t.status === "overdue").length,
    unreadThreads: s.threads.filter((t) => t.unreadBy.includes("advisors")).length,
    pendingApprovals: s.approvals.filter((a) => a.status === "pending" && approvalVisible(scope, a)).length,
    unreadNotifications: s.notifications.filter((n) => n.audience === "admin" && !n.readBy.includes(user)).length,
    outbox: s.outbox.length,
  });
}
