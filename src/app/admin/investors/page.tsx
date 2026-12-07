"use client";

import { MailPlus, Plus, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { InvestorFormModal } from "@/components/admin/InvestorForm";
import { ADVISORS, Avatar, COUNTRY_NAME, FilterBar, MultiMoney, RISK_LABEL, SEGMENTS, SearchBox, byCurrency, flag } from "@/components/admin/shared";
import { usePortalContext } from "@/components/portal";
import { DataTable, Pill, Select, StatusPill, Tabs, useParam } from "@/components/ops";
import { Button, EmptyState, LinkButton, Page, PageHeader, Spinner, relativeTime, useTool } from "@/components/ui";

interface InvestorRow {
  id: string;
  clientNumber: string;
  name: string;
  type: "person" | "organization";
  email: string;
  country: string;
  segment: string;
  riskProfile: string;
  status: string;
  advisor: string;
  advisorName: string;
  tags: string[];
  accounts: number;
  holdings: number;
  lastLoginAt?: string;
}
interface HoldingRow {
  investorId: string;
  currency: string;
  nav: number;
  commitment: number;
  unfunded: number;
  status: string;
}
interface AccountRow {
  investorId: string;
  status: string;
}

function InvestorsPage() {
  const router = useRouter();
  const { me } = usePortalContext();
  const [status, setStatus] = useParam("status", "all");
  const [segment, setSegment] = useParam("segment", "");
  const [advisor, setAdvisor] = useParam("advisor", "");
  const [country, setCountry] = useParam("country", "");
  const [risk, setRisk] = useParam("risk", "");
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const { data: investors } = useTool<InvestorRow[]>("list_investors", { limit: 500 }, { interval: 20000 });
  const { data: holdings } = useTool<HoldingRow[]>("list_holdings", { limit: 500 }, { interval: 0 });
  const { data: accounts } = useTool<AccountRow[]>("list_accounts", { limit: 500 }, { interval: 0 });

  const nav = useMemo(() => {
    const m = new Map<string, { currency: string; amount: number }[]>();
    const by = new Map<string, HoldingRow[]>();
    for (const h of (holdings ?? []).filter((x) => x.status === "active")) by.set(h.investorId, [...(by.get(h.investorId) ?? []), h]);
    for (const [id, hs] of by) m.set(id, byCurrency(hs, (h) => h.currency, (h) => h.nav));
    return m;
  }, [holdings]);
  const onboarding = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const a of accounts ?? []) if (["draft", "onboarding", "changes_requested", "submitted"].includes(a.status)) m.set(a.investorId, [...(m.get(a.investorId) ?? []), a.status]);
    return m;
  }, [accounts]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: investors?.length ?? 0 };
    for (const i of investors ?? []) c[i.status] = (c[i.status] ?? 0) + 1;
    return c;
  }, [investors]);

  const rows = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return (investors ?? []).filter(
      (i) =>
        (status === "all" || i.status === status) &&
        (!segment || i.segment === segment) &&
        (!advisor || i.advisor === advisor) &&
        (!country || i.country === country) &&
        (!risk || i.riskProfile === risk) &&
        (!ql || `${i.name} ${i.email} ${i.clientNumber} ${i.tags.join(" ")}`.toLowerCase().includes(ql)),
    );
  }, [investors, status, segment, advisor, country, risk, q]);
  const countries = [...new Set((investors ?? []).map((i) => i.country))].sort();
  const filtered = Boolean(segment || advisor || country || risk || q);

  return (
    <Page wide>
      <PageHeader
        title="Investors"
        subtitle="Every client profile of Nordhavn Private Bank — persons and organizations — with their status, suitability, accounts and portfolio. Open a profile to act on the investor's behalf or enter their portal."
        actions={
          <>
            <LinkButton href="/admin/invites?new=1">
              <MailPlus size={15} /> Invite investor
            </LinkButton>
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus size={15} /> New investor
            </Button>
          </>
        }
      />
      <Tabs
        className="mt-6"
        value={status}
        onChange={setStatus}
        tabs={[
          { key: "all", label: "All", count: counts.all },
          { key: "active", label: "Active", count: counts.active },
          { key: "onboarding", label: "Onboarding", count: counts.onboarding },
          { key: "invited", label: "Invited", count: counts.invited },
          { key: "inactive", label: "Inactive", count: counts.inactive },
        ]}
      />
      <FilterBar
        active={filtered}
        onClear={() => {
          setSegment("");
          setAdvisor("");
          setCountry("");
          setRisk("");
          setQ("");
        }}
      >
        <SearchBox value={q} onChange={setQ} placeholder="Name, email, client no., tag" />
        <Select value={segment} onChange={(e) => setSegment(e.target.value)} className="w-auto">
          <option value="">Segment: all</option>
          {SEGMENTS.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </Select>
        <Select value={risk} onChange={(e) => setRisk(e.target.value)} className="w-auto">
          <option value="">Risk profile: all</option>
          {Object.entries(RISK_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
        <Select value={country} onChange={(e) => setCountry(e.target.value)} className="w-auto">
          <option value="">Country: all</option>
          {countries.map((c) => (
            <option key={c} value={c}>
              {COUNTRY_NAME[c] ?? c}
            </option>
          ))}
        </Select>
        <Select value={advisor} onChange={(e) => setAdvisor(e.target.value)} className="w-auto">
          <option value="">Advisor: all</option>
          {ADVISORS.map((a) => (
            <option key={a.username} value={a.username}>
              {a.name}
            </option>
          ))}
        </Select>
        <span className="ml-auto text-[12px] text-muted">{investors ? `${rows.length} of ${investors.length}` : ""}</span>
      </FilterBar>
      <div className="mt-4">
        {investors && investors.length === 0 ? (
          <EmptyState icon={Users} title="No investors yet">
            Create a profile or invite your first client.
          </EmptyState>
        ) : (
          <DataTable
            rows={investors ? rows : undefined}
            rowKey={(r) => r.id}
            href={(r) => `/admin/investors/${r.id}`}
            empty="No investors match these filters."
            columns={[
              {
                key: "name",
                header: "Investor",
                cell: (r) => (
                  <span className="flex items-center gap-3">
                    <Avatar name={r.name} org={r.type === "organization"} size="sm" />
                    <span className="min-w-0">
                      <span className="block font-medium text-ink">{r.name}</span>
                      <span className="block text-[12px] text-muted">
                        {r.clientNumber} · {r.type === "organization" ? "Organization" : "Person"}
                      </span>
                    </span>
                  </span>
                ),
                sortValue: (r) => r.name,
              },
              { key: "status", header: "Status", cell: (r) => <span className="flex flex-col items-start gap-1"><StatusPill status={r.status} />{onboarding.get(r.id)?.length ? <span className="text-[11px] text-muted">{onboarding.get(r.id)!.length} account(s) in onboarding</span> : null}</span> },
              { key: "segment", header: "Segment", cell: (r) => <span className="whitespace-nowrap text-ink-soft">{r.segment}</span> },
              { key: "risk", header: "Risk", cell: (r) => <Pill tone={r.riskProfile === "aggressive" ? "red" : r.riskProfile === "growth" ? "amber" : r.riskProfile === "balanced" ? "blue" : "green"}>{RISK_LABEL[r.riskProfile]}</Pill> },
              { key: "country", header: "Country", cell: (r) => <span className="whitespace-nowrap text-ink-soft">{flag(r.country)} {r.country}</span> },
              { key: "advisor", header: "Advisor", cell: (r) => <span className="whitespace-nowrap text-ink-soft">{r.advisorName}{r.advisor === me?.user ? <span className="text-faint"> (you)</span> : null}</span> },
              { key: "accounts", header: "Accounts", align: "right", cell: (r) => r.accounts || <span className="text-faint">—</span> },
              { key: "nav", header: "NAV", align: "right", cell: (r) => <MultiMoney items={nav.get(r.id)} />, sortValue: (r) => (nav.get(r.id) ?? []).reduce((a, x) => a + x.amount * (x.currency === "USD" ? 0.92 : 1), 0) },
              { key: "login", header: "Last sign-in", align: "right", cell: (r) => (r.lastLoginAt ? <span className="whitespace-nowrap text-[12px] text-muted">{relativeTime(r.lastLoginAt)}</span> : <span className="text-faint">—</span>), sortValue: (r) => r.lastLoginAt ?? "" },
            ]}
          />
        )}
      </div>
      <InvestorFormModal open={creating} onClose={() => setCreating(false)} defaultAdvisor={me?.user} onSaved={(id) => router.push(`/admin/investors/${id}`)} />
    </Page>
  );
}

export default function Page_() {
  return (
    <Suspense fallback={<Spinner />}>
      <InvestorsPage />
    </Suspense>
  );
}
