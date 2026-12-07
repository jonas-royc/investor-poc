"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { Spinner } from "@/components/ui";

function NewChat() {
  const router = useRouter();
  const q = useSearchParams().get("q");
  useEffect(() => {
    const id = `chat_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    router.replace(`/admin/copilot/${id}${q ? `?q=${encodeURIComponent(q)}` : ""}`);
  }, [router, q]);
  return <Spinner />;
}

export default function CopilotIndex() {
  return (
    <Suspense fallback={<Spinner />}>
      <NewChat />
    </Suspense>
  );
}
