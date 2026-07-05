import Anthropic from "@anthropic-ai/sdk";
import { getEnv } from "@/lib/env";

// claude-fable-5 notes (per current API surface):
//  - thinking is always on; the `thinking` param must be omitted entirely
//  - no temperature/top_p/top_k
//  - safety classifiers can return stop_reason "refusal" — callers must check
//  - server-side fallbacks (beta) re-serve declined requests on Opus 4.8
export const MODEL = "claude-fable-5";
export const FALLBACK_MODEL = "claude-opus-4-8";
export const FALLBACK_BETA = "server-side-fallback-2026-06-01";

let cached: Anthropic | null = null;

export function getAnthropic(): Anthropic {
  if (!cached) {
    const { anthropicApiKey } = getEnv();
    if (!anthropicApiKey) throw new Error("ANTHROPIC_API_KEY is not set");
    cached = new Anthropic({ apiKey: anthropicApiKey });
  }
  return cached;
}
