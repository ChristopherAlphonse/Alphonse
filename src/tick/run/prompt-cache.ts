import type { Harness } from "../core/env.ts";

const PASS_CACHE: Record<Harness, Record<string, string>> = {
  claude: { CLAUDE_CODE_PROMPT_CACHE_TTL: "5m" },
  kiro: {},
  opencode: {},
};

/**
 * `inherited` with a five-minute prompt cache for one loop pass, unless you already chose a
 * lifetime. On a Claude subscription Claude Code otherwise pays the higher one-hour write rate,
 * which only helps a session that sits idle between turns.
 * See https://code.claude.com/docs/en/prompt-caching#cache-lifetime.
 */
export function withPassCache(harness: Harness, inherited: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...PASS_CACHE[harness], ...inherited };
}
