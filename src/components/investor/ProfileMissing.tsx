"use client";

import { UserX } from "lucide-react";
import { signOut } from "@/components/portal";
import { Button } from "@/components/ui";

/** Shown instead of the investor portal when a login's investor profile no longer exists (e.g. after a demo reset). */
export function ProfileMissing({ name }: { name: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-6">
      <div className="max-w-md rounded-lg border border-gray-300 bg-white px-6 py-8 text-center shadow-panel">
        <span className="mx-auto inline-flex size-10 items-center justify-center rounded-full bg-gray-100 text-gray-600">
          <UserX size={20} />
        </span>
        <h1 className="mt-3 text-lg font-bold text-gray-800">Your investor profile is not available</h1>
        <p className="mt-2 text-sm text-gray-600">
          {name}, the investor profile linked to your login no longer exists in the Nordhavn Investor Portal. Please contact your advisor at Nordhavn Private Bank to get access again.
        </p>
        <Button variant="primary" className="mt-5" onClick={() => void signOut()}>
          Sign out
        </Button>
      </div>
    </div>
  );
}
