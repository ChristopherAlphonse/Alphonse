import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { obj } from "../lib/value.ts";
import { type Harness, ROOT, SKILL } from "./env.ts";

export type Tokens = { input: number; output: number; cache_read: number; cache_write: number };

const num = (value: unknown): number => (typeof value === "number" ? value : 0);

function claudeTokens(text: string): Tokens | null {
  try {
    const usage = obj(obj(JSON.parse(text.trim()))["usage"]);
    return {
      input: num(usage["input_tokens"]),
      output: num(usage["output_tokens"]),
      cache_read: num(usage["cache_read_input_tokens"]),
      cache_write: num(usage["cache_creation_input_tokens"]),
    };
  } catch {
    return null;
  }
}

// null: no parser is wired for that CLI. opencode and kiro-cli were not installed where this was written, so their output format is unverified.
export const TOKEN_PARSERS: Record<Harness, ((text: string) => Tokens | null) | null> = {
  claude: claudeTokens,
  opencode: null,
  kiro: null,
};

export const tokensFrom = (harness: Harness, text: string): Tokens | null =>
  TOKEN_PARSERS[harness]?.(text) ?? null;

export const AUDIT_LOG = join(ROOT, ".planning", SKILL, "audit.log");

export const auditSize = (file = AUDIT_LOG): number => (existsSync(file) ? statSync(file).size : 0);

// The guard logs each block to audit.log. One agent runs at a time per project, so what was added during a run is that run's.
export function refusalsSince(offset: number, file = AUDIT_LOG): number {
  if (!existsSync(file)) {
    return 0;
  }
  return readFileSync(file, "utf8")
    .slice(offset)
    .split("\n")
    .filter((line) => {
      try {
        const entry = obj(JSON.parse(line));
        return entry["actor"] === "guard" && entry["action"] === "blocked";
      } catch {
        return false;
      }
    }).length;
}
