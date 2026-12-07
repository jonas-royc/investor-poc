"use client";

import type { CopilotPageContext } from "@/lib/copilot";

/**
 * Open the Copilot slide-over (Investor Copilot or Advisor Copilot, by role) in a fresh chat, optionally with page
 * context and a prompt that is sent right away. The shells' CopilotLauncher listens for this event.
 */
export function openCopilot(opts: { prompt?: string; context?: CopilotPageContext } = {}) {
  window.dispatchEvent(new CustomEvent("ip:copilot-open", { detail: opts }));
}
