import { redirect } from "next/navigation";
import { InvestorShell } from "@/components/InvestorShell";
import { ProfileMissing } from "@/components/investor/ProfileMissing";
import { PortalProvider, type PortalMe } from "@/components/portal";
import { db, ready } from "@/lib/portal/db";
import { currentSession } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * The investor portal (Area A owns the pages; Area B the onboarding routes). Investors see their own data.
 * Admins only get here while "viewing as" an investor (POST /api/view-as); otherwise they go to /admin.
 */
export default async function InvestorLayout({ children }: { children: React.ReactNode }) {
  await ready();
  const s = await currentSession((id) => db().investors.find((i) => i.id === id)?.name);
  if (!s) redirect("/login");
  if (s.role === "admin" && !s.viewAs) redirect("/admin");
  const investorName = s.investorId ? db().investors.find((i) => i.id === s.investorId)?.name : undefined;
  // A login whose investor profile is gone (created by an invite, then the demo was reset): say so instead of spinning.
  if (s.role === "investor" && !investorName) return <ProfileMissing name={s.name} />;
  const me: PortalMe = { user: s.user, username: s.user, name: s.name, role: s.role, investorId: s.investorId, investorName, viewAs: s.viewAs };
  return (
    <PortalProvider initial={me}>
      <InvestorShell>{children}</InvestorShell>
    </PortalProvider>
  );
}
