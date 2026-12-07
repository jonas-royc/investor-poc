import { redirect } from "next/navigation";
import { CopilotLauncher, PortalProvider, type PortalMe } from "@/components/portal";
import { Sidebar } from "@/components/Sidebar";
import { db, ready } from "@/lib/portal/db";
import { currentSession } from "@/lib/session";

export const dynamic = "force-dynamic";

/** The admin portal (advisors). Investors are redirected to the investor portal (src/proxy.ts does it too). */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await ready();
  const s = await currentSession((id) => db().investors.find((i) => i.id === id)?.name);
  if (!s) redirect("/login");
  if (s.role !== "admin") redirect("/");
  const me: PortalMe = { user: s.user, username: s.user, name: s.name, role: s.role, viewAs: s.viewAs };
  return (
    <PortalProvider initial={me} adminPortal>
      <div className="flex min-h-screen">
        <Sidebar />
        <main className="min-w-0 flex-1">
          <CopilotLauncher fullPageHref="/admin/copilot/{chatId}">{children}</CopilotLauncher>
        </main>
      </div>
    </PortalProvider>
  );
}
