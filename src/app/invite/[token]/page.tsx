"use client";

import { CheckCircle2, Clock, ShieldCheck, XCircle } from "lucide-react";
import { use, useEffect, useState } from "react";
import { Alert, Field, Input } from "@/components/ops";
import { Button, Spinner } from "@/components/ui";
import { BASE } from "@/lib/base";

interface InviteInfo {
  status: "draft" | "sent" | "accepted" | "expired" | "revoked";
  name: string;
  email: string;
  subject?: string;
  message?: string;
  expiresAt?: string;
  advisorName: string;
  profileName?: string;
  profileType?: string;
  organisation?: string;
  suggestedUsername?: string;
  acceptedUsername?: string;
  error?: string;
}

function strength(pw: string) {
  let s = 0;
  if (pw.length >= 10) s++;
  if (pw.length >= 14) s++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s++;
  if (/\d/.test(pw)) s++;
  if (/[^a-zA-Z0-9]/.test(pw)) s++;
  return Math.min(4, s);
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-gray-100 px-4 py-10">
      <div className="mx-auto w-full max-w-lg">
        <div className="mb-6 flex items-center justify-center gap-2.5">
          <span className="inline-flex size-8 items-center justify-center rounded-md bg-gray-900 text-sm font-bold text-white">N</span>
          <span className="text-xl leading-7 font-bold tracking-[-0.28px] text-gray-800">Nordhavn Investor Portal</span>
        </div>
        {children}
        <p className="pt-4 text-center text-xs text-gray-500">Powered by ROYC · Your data is protected and only shared with your advisor</p>
      </div>
    </div>
  );
}

export default function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [info, setInfo] = useState<InviteInfo | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    fetch(`${BASE}/api/invite/${encodeURIComponent(token)}`, { cache: "no-store" })
      .then(async (r) => {
        const j = (await r.json()) as InviteInfo;
        if (!r.ok) setInfo({ ...j, status: "revoked", name: "", email: "", advisorName: "" });
        else {
          setInfo(j);
          setUsername(j.suggestedUsername ?? "");
        }
      })
      .catch(() => setInfo({ status: "revoked", name: "", email: "", advisorName: "", error: "Could not load the invitation." }));
  }, [token]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirm) return setError("The two passwords do not match.");
    setBusy(true);
    setError(null);
    const res = await fetch(`${BASE}/api/invite/${encodeURIComponent(token)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: username.trim().toLowerCase(), password, acceptTerms: terms }) });
    const json = (await res.json()) as { error?: string; redirect?: string };
    if (!res.ok) {
      setBusy(false);
      return setError(json.error ?? "Could not accept the invitation.");
    }
    setDone(true);
    window.location.href = `${BASE}${json.redirect ?? "/"}`;
  };

  if (!info)
    return (
      <Shell>
        <div className="rounded-lg border border-gray-300 bg-white p-10 shadow-1">
          <Spinner />
        </div>
      </Shell>
    );

  if (info.status !== "sent") {
    const accepted = info.status === "accepted";
    const expired = info.status === "expired";
    const Icon = accepted ? CheckCircle2 : expired ? Clock : XCircle;
    return (
      <Shell>
        <div className="rounded-lg border border-gray-300 bg-white p-8 text-center shadow-1">
          <Icon size={28} className={accepted ? "mx-auto text-accent" : "mx-auto text-faint"} />
          <h1 className="mt-3 text-lg font-semibold text-gray-800">{accepted ? "Invitation already accepted" : expired ? "This invitation has expired" : "This invitation is not valid"}</h1>
          <p className="mt-2 text-sm text-gray-600">
            {accepted
              ? `The login ${info.acceptedUsername ? `"${info.acceptedUsername}" ` : ""}has been created. Sign in to continue.`
              : expired
                ? `Ask ${info.advisorName || "your advisor"} to send you a new invitation.`
                : (info.error ?? "The link may have been revoked or replaced by a newer invitation. Please contact your advisor.")}
          </p>
          <a href={`${BASE}/login`} className="mt-5 inline-block text-sm font-medium text-accent hover:underline">
            Go to sign in →
          </a>
        </div>
      </Shell>
    );
  }

  const st = strength(password);
  return (
    <Shell>
      <div className="overflow-hidden rounded-lg border border-gray-300 bg-white shadow-1">
        <div className="border-b border-line bg-subtle/60 px-8 py-6">
          <p className="text-[12px] font-medium tracking-wide text-muted uppercase">Invitation from {info.advisorName}</p>
          <h1 className="mt-1 text-xl font-semibold text-gray-800">Welcome, {info.name.split(" ")[0]}</h1>
          {info.organisation && <p className="mt-0.5 text-sm text-gray-600">on behalf of {info.organisation}</p>}
          {info.message && <p className="mt-3 text-sm leading-relaxed whitespace-pre-line text-gray-700">{info.message}</p>}
        </div>
        <form onSubmit={submit} className="space-y-3 px-8 py-6">
          <p className="text-sm text-gray-600">Create your login. Next, we will guide you through opening your investment account (it takes about 10 minutes, and you can save and continue later).</p>
          <Field label="Email">
            <Input value={info.email} disabled />
          </Field>
          <Field label="Username" hint="Lowercase letters, digits or dashes">
            <Input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value.toLowerCase())} />
          </Field>
          <Field label="Password" hint="At least 10 characters, with letters and a digit">
            <Input name="password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
          </Field>
          {password && (
            <div className="flex items-center gap-2">
              <div className="flex flex-1 gap-1">
                {[0, 1, 2, 3].map((k) => (
                  <span key={k} className={`h-1 flex-1 rounded ${k < st ? (st >= 3 ? "bg-accent" : st === 2 ? "bg-yellow-500" : "bg-danger") : "bg-gray-200"}`} />
                ))}
              </div>
              <span className="text-[11px] text-muted">{["Too weak", "Weak", "OK", "Good", "Strong"][st]}</span>
            </div>
          )}
          <Field label="Repeat password">
            <Input name="confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </Field>
          <label className="flex items-start gap-2 pt-1 text-[13px] text-gray-700">
            <input type="checkbox" className="mt-0.5" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
            <span>I accept the portal terms of use and the privacy notice, and agree to receive notices electronically.</span>
          </label>
          {error && <Alert>{error}</Alert>}
          <Button type="submit" variant="primary" className="w-full" busy={busy || done} disabled={!username || !password || !confirm || !terms}>
            Create login and continue
          </Button>
          <p className="flex items-center justify-center gap-1.5 pt-1 text-[12px] text-gray-500">
            <ShieldCheck size={13} /> Invitation valid until {info.expiresAt ? new Date(info.expiresAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "—"}
          </p>
        </form>
      </div>
    </Shell>
  );
}
