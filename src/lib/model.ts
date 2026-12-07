import "server-only";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createAnthropic, type AnthropicProviderOptions } from "@ai-sdk/anthropic";
import { withAiLog, type AiLogContext } from "./ai-log";
import type { Effort } from "./types";

export const MODEL_ID = "claude-sonnet-5-5";

/**
 * Resolve the Anthropic API key: ANTHROPIC_API_KEY env var first, then the
 * local `claude.key` file in the project root (git-ignored).
 */
function resolveApiKey(): string | undefined {
  const fromEnv = process.env.ANTHROPIC_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  try {
    const key = readFileSync(path.join(process.cwd(), "claude.key"), "utf8").trim();
    return key || undefined;
  } catch {
    return undefined;
  }
}

export function hasApiKey(): boolean {
  return Boolean(resolveApiKey());
}

/**
 * The model, with every call recorded in the AI log (see ai-log.ts). Pass the conversation the calls belong to;
 * without one they go under the current `withAiLogContext`, else under "other".
 */
export function getModel(log?: AiLogContext) {
  const apiKey = resolveApiKey();
  if (!apiKey) {
    throw new Error("No Anthropic API key found. Set ANTHROPIC_API_KEY or put the key in ./claude.key");
  }
  return withAiLog(createAnthropic({ apiKey })(MODEL_ID), log);
}

export function anthropicOptions(effort: Effort) {
  return {
    anthropic: {
      effort,
      thinking: { type: "adaptive", display: "summarized" },
      // Route refusals to a fallback model server-side instead of failing the turn.
      fallbacks: "default",
    } satisfies AnthropicProviderOptions,
  };
}
