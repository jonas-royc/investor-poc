"use client";

import { useEffect, useState } from "react";
import { Alert, Field, Input, Modal, Select, Textarea } from "@/components/ops";
import { Button, callTool } from "@/components/ui";
import { ADVISORS, COUNTRIES, COUNTRY_NAME, RISK_LABEL, RISKS, SEGMENTS } from "./shared";

export interface InvestorProfileFields {
  id?: string;
  name: string;
  type: "person" | "organization";
  email: string;
  phone?: string;
  country: string;
  language?: string;
  advisor: string;
  status?: string;
  segment: string;
  riskProfile: string;
  investmentObjectives: string;
  liquidityNeeds: "low" | "medium" | "high";
  investableAssets: number;
  notes?: string;
  tags: string[];
}

const EMPTY: InvestorProfileFields = { name: "", type: "person", email: "", phone: "", country: "DK", advisor: "advisor", segment: "Private Banking", riskProfile: "balanced", investmentObjectives: "", liquidityNeeds: "medium", investableAssets: 0, tags: [] };

/** Create a new investor profile, or edit an existing one (profile + risk profile + internal notes). */
export function InvestorFormModal({ open, onClose, initial, onSaved, defaultAdvisor }: { open: boolean; onClose: () => void; initial?: InvestorProfileFields; onSaved: (id: string) => void; defaultAdvisor?: string }) {
  const editing = Boolean(initial?.id);
  const [f, setF] = useState<InvestorProfileFields>(initial ?? { ...EMPTY, advisor: defaultAdvisor ?? "advisor" });
  const [tags, setTags] = useState((initial?.tags ?? []).join(", "));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setF(initial ?? { ...EMPTY, advisor: defaultAdvisor ?? "advisor" });
      setTags((initial?.tags ?? []).join(", "));
      setReason("");
      setError(null);
    }
  }, [open, initial, defaultAdvisor]);
  const set = <K extends keyof InvestorProfileFields>(k: K, v: InvestorProfileFields[K]) => setF((x) => ({ ...x, [k]: v }));
  const save = async () => {
    setBusy(true);
    setError(null);
    const body = {
      name: f.name,
      type: f.type,
      email: f.email,
      phone: f.phone || undefined,
      country: f.country,
      advisor: f.advisor,
      segment: f.segment,
      riskProfile: f.riskProfile,
      investmentObjectives: f.investmentObjectives || undefined,
      liquidityNeeds: f.liquidityNeeds,
      investableAssets: Number(f.investableAssets) || 0,
      notes: f.notes || undefined,
      tags: tags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
      ...(editing ? { status: f.status } : {}),
    };
    const r = editing ? await callTool<{ ok: boolean }>("update_investor", { investorId: initial!.id, ...body, reason: reason || undefined }) : await callTool<{ id: string }>("create_investor", body);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    onSaved(editing ? initial!.id! : (r.data as { id: string }).id);
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      width="max-w-2xl"
      title={editing ? `Edit profile — ${initial?.name}` : "New investor profile"}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={save} busy={busy} disabled={!f.name.trim() || !f.email.trim()}>
            {editing ? "Save changes" : "Create profile"}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={f.type === "organization" ? "Organization name" : "Full name"} className="sm:col-span-2">
          <Input value={f.name} onChange={(e) => set("name", e.target.value)} placeholder={f.type === "organization" ? "e.g. Holm Family Office ApS" : "e.g. Anna Holm"} autoFocus />
        </Field>
        <Field label="Profile type">
          <Select value={f.type} onChange={(e) => set("type", e.target.value as "person" | "organization")} disabled={editing}>
            <option value="person">Person</option>
            <option value="organization">Organization</option>
          </Select>
        </Field>
        <Field label="Relationship manager">
          <Select value={f.advisor} onChange={(e) => set("advisor", e.target.value)}>
            {ADVISORS.map((a) => (
              <option key={a.username} value={a.username}>
                {a.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Email">
          <Input type="email" value={f.email} onChange={(e) => set("email", e.target.value)} placeholder="name@example.com" />
        </Field>
        <Field label="Phone">
          <Input value={f.phone ?? ""} onChange={(e) => set("phone", e.target.value)} placeholder="+45 …" />
        </Field>
        <Field label="Country of residence">
          <Select value={f.country} onChange={(e) => set("country", e.target.value)}>
            {[...new Set([...COUNTRIES, f.country])].map((c) => (
              <option key={c} value={c}>
                {COUNTRY_NAME[c] ?? c}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Segment">
          <Select value={f.segment} onChange={(e) => set("segment", e.target.value)}>
            {SEGMENTS.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </Select>
        </Field>
        {editing && (
          <Field label="Status">
            <Select value={f.status} onChange={(e) => set("status", e.target.value)}>
              {["invited", "onboarding", "active", "inactive"].map((s) => (
                <option key={s} value={s}>
                  {s[0].toUpperCase() + s.slice(1)}
                </option>
              ))}
            </Select>
          </Field>
        )}
      </div>
      <p className="mb-3 mt-6 text-[12px] font-medium tracking-[0.4px] text-muted uppercase">Suitability</p>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Risk profile">
          <Select value={f.riskProfile} onChange={(e) => set("riskProfile", e.target.value)}>
            {RISKS.map((r) => (
              <option key={r} value={r}>
                {RISK_LABEL[r]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Liquidity needs">
          <Select value={f.liquidityNeeds} onChange={(e) => set("liquidityNeeds", e.target.value as "low" | "medium" | "high")}>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </Select>
        </Field>
        <Field label="Investable assets (EUR)">
          <Input type="number" min={0} step={50000} value={f.investableAssets || ""} onChange={(e) => set("investableAssets", Number(e.target.value))} placeholder="e.g. 2500000" />
        </Field>
        <Field label="Investment objectives" className="sm:col-span-3">
          <Textarea rows={3} value={f.investmentObjectives} onChange={(e) => set("investmentObjectives", e.target.value)} placeholder="Horizon, target allocation to private markets, income vs. growth, interests…" />
        </Field>
        <Field label="Tags" hint="Comma separated, e.g. key-client, infrastructure-interest" className="sm:col-span-3">
          <Input value={tags} onChange={(e) => setTags(e.target.value)} />
        </Field>
        <Field label="Internal notes" hint="Only advisors see these." className="sm:col-span-3">
          <Textarea rows={2} value={f.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
        </Field>
        {editing && (
          <Field label="Reason for the change (audit log)" className="sm:col-span-3">
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Annual suitability review" />
          </Field>
        )}
      </div>
      {error && <Alert className="mt-4">{error}</Alert>}
    </Modal>
  );
}
