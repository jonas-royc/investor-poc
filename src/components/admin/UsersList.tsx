"use client";

import Link from "next/link";
import { useState } from "react";
import { SearchBox } from "@/components/admin/shared";
import { DataTable, Pill, Segmented, fdate } from "@/components/ops";
import { relativeTime, useTool } from "@/components/ui";

interface UserRow {
  username: string;
  name: string;
  role: "admin" | "investor";
  investorId?: string;
  investor?: string;
  clientNumber?: string;
  email?: string;
  createdAt?: string;
  lastLoginAt?: string;
  clients?: number;
}

/** Settings → Users: portal logins (advisors and investors). Logins are created by accepting an invitation. */
export function UsersList() {
  const [role, setRole] = useState<"all" | "admin" | "investor">("all");
  const [q, setQ] = useState("");
  const { data } = useTool<UserRow[]>("list_portal_users", {}, { interval: 15000 });
  const rows = (data ?? []).filter((u) => (role === "all" || u.role === role) && (!q || `${u.username} ${u.name} ${u.investor ?? ""} ${u.email ?? ""}`.toLowerCase().includes(q.toLowerCase())));
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-muted">Everyone who can sign in. Advisors see all clients; investor logins see only their own profile. New investor logins are created when an invitation is accepted (Invites).</p>
        <div className="flex items-center gap-2">
          <SearchBox value={q} onChange={setQ} placeholder="Search users" className="w-56" />
          <Segmented
            options={[
              { value: "all", label: `All (${data?.length ?? 0})` },
              { value: "admin", label: "Advisors" },
              { value: "investor", label: "Investors" },
            ]}
            value={role}
            onChange={setRole}
          />
        </div>
      </div>
      <DataTable
        rows={data ? rows : undefined}
        rowKey={(r) => r.username}
        empty="No users match."
        columns={[
          { key: "u", header: "User", sortValue: (r) => r.name, cell: (r) => <span><span className="block font-medium text-ink">{r.name}</span><span className="font-mono text-[12px] text-muted">{r.username}</span></span> },
          { key: "r", header: "Role", cell: (r) => (r.role === "admin" ? <Pill tone="blue">advisor</Pill> : <Pill>investor</Pill>) },
          {
            key: "i",
            header: "Investor profile / clients",
            cell: (r) =>
              r.investorId ? (
                <Link href={`/admin/investors/${r.investorId}`} className="hover:underline">
                  {r.investor} <span className="text-[12px] text-muted">{r.clientNumber}</span>
                </Link>
              ) : r.role === "admin" ? (
                <span className="text-[12px] text-muted">{r.clients ?? 0} clients</span>
              ) : (
                <span className="text-faint">—</span>
              ),
          },
          { key: "e", header: "Email", cell: (r) => <span className="text-[12px] text-ink-soft">{r.email ?? "—"}</span> },
          { key: "c", header: "Created", sortValue: (r) => r.createdAt, cell: (r) => <span className="text-[12px] text-muted">{r.createdAt ? fdate(r.createdAt) : "seed"}</span> },
          { key: "l", header: "Last sign-in", sortValue: (r) => r.lastLoginAt, cell: (r) => <span className="text-[12px] text-muted">{r.lastLoginAt ? relativeTime(r.lastLoginAt) : "never"}</span> },
        ]}
      />
    </div>
  );
}
