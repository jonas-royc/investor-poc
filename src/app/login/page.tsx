"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Alert, Field, Input } from "@/components/ops";
import { Button } from "@/components/ui";
import { BASE } from "@/lib/base";

function LoginForm() {
  const next = useSearchParams().get("next");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch(`${BASE}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: username.trim().toLowerCase(), password }) });
    setBusy(false);
    const json = (await res.json()) as { error?: string; role?: "admin" | "investor"; redirect?: string };
    if (!res.ok) return setError(json.error ?? "Sign-in failed");
    // Only allow same-site relative redirects, and only into the portal the role may use.
    const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : null;
    const allowed = safeNext && (json.role === "admin" ? safeNext.startsWith("/admin") : !safeNext.startsWith("/admin"));
    window.location.href = `${BASE}${allowed ? safeNext : (json.redirect ?? "/")}`;
  };
  return (
    <form onSubmit={submit} className="w-full max-w-sm rounded-lg border border-gray-300 bg-white p-8 shadow-1">
      <div className="mb-6 flex items-center gap-2.5">
        <span className="inline-flex size-8 items-center justify-center rounded-md bg-gray-900 text-sm font-bold text-white">N</span>
        <span className="text-xl leading-7 font-bold tracking-[-0.28px] text-gray-800">Nordhavn Investor Portal</span>
      </div>
      <div className="space-y-3">
        <Field label="Username">
          <Input name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoFocus value={username} onChange={(e) => setUsername(e.target.value)} />
        </Field>
        <Field label="Password">
          <Input name="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" variant="primary" className="w-full" busy={busy} disabled={!username || !password}>
          Sign in
        </Button>
        <p className="pt-2 text-center text-xs text-gray-500">Powered by ROYC · Investors and advisors sign in here</p>
      </div>
    </form>
  );
}

export default function LoginPage() {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-100 px-4">
      <Suspense>
        <LoginForm />
      </Suspense>
    </div>
  );
}
