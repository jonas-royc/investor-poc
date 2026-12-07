import { audit, userActor } from "@/lib/portal/audit";
import { persist, ready, saveSettings, settings } from "@/lib/portal/db";
import { getTool } from "@/lib/portal/tools";
import type { Settings } from "@/lib/portal/types";
import { adminGuard } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  const g = await adminGuard();
  if (g instanceof Response) return g;
  await ready();
  return Response.json(settings());
}

/** Admins: change the approval policy for agent commit actions, four-eyes, automations, or the GP simulator. */
export async function PATCH(req: Request) {
  const g = await adminGuard();
  if (g instanceof Response) return g;
  const user = g.user;
  await ready();
  const body = (await req.json()) as Partial<Settings>;
  const next: Settings = structuredClone(settings());
  if (body.approvalPolicy) {
    for (const [name, policy] of Object.entries(body.approvalPolicy)) {
      const t = getTool(name);
      if (!t || t.effect !== "commit") return Response.json({ error: `${name} is not a commit tool` }, { status: 400 });
      if (policy !== "auto" && policy !== "approval") return Response.json({ error: "policy must be auto or approval" }, { status: 400 });
      next.approvalPolicy[name] = policy;
    }
  }
  if (body.fourEyesForPeople) {
    for (const [name, on] of Object.entries(body.fourEyesForPeople)) {
      const t = getTool(name);
      if (!t || t.effect !== "commit") return Response.json({ error: `${name} is not a commit tool` }, { status: 400 });
      next.fourEyesForPeople[name] = Boolean(on);
    }
  }
  if (body.automations) next.automations = { ...next.automations, ...body.automations };
  if (body.gpSimulator) next.gpSimulator = { ...next.gpSimulator, ...body.gpSimulator };
  if (typeof body.appUrl === "string") next.appUrl = body.appUrl || undefined;
  const before = settings();
  const changes = [
    ...Object.entries(next.approvalPolicy).filter(([k, v]) => (before.approvalPolicy[k] ?? getTool(k)?.defaultPolicy ?? "approval") !== v).map(([k, v]) => ({ field: `approvalPolicy.${k}`, from: before.approvalPolicy[k] ?? getTool(k)?.defaultPolicy ?? "approval", to: v })),
    ...Object.entries(next.fourEyesForPeople).filter(([k, v]) => Boolean(before.fourEyesForPeople[k]) !== v).map(([k, v]) => ({ field: `fourEyesForPeople.${k}`, from: Boolean(before.fourEyesForPeople[k]), to: v })),
    ...Object.entries(next.automations).filter(([k, v]) => before.automations[k as keyof Settings["automations"]] !== v).map(([k, v]) => ({ field: `automations.${k}`, from: before.automations[k as keyof Settings["automations"]], to: v })),
    ...Object.entries(next.gpSimulator).filter(([k, v]) => before.gpSimulator[k as keyof Settings["gpSimulator"]] !== v).map(([k, v]) => ({ field: `gpSimulator.${k}`, from: before.gpSimulator[k as keyof Settings["gpSimulator"]], to: v })),
  ];
  saveSettings(next);
  if (changes.length) {
    // Loosening approval controls is a security-relevant change: always on the audit trail.
    audit({ actor: userActor(user) }, "settings.update", "settings", undefined, undefined, `Changed settings: ${changes.map((c) => `${c.field} ${c.from} → ${c.to}`).join(", ")}`, changes);
    persist();
  }
  return Response.json(next);
}
