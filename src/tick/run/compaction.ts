import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { compactSetting } from "../../board/engines/compact.ts";
import { JSON_INDENT, readJson } from "../../lib/json.ts";
import { obj } from "../../lib/value.ts";
import { type Harness, ROOT } from "../core/env.ts";

interface CompactionApplied {
  env: Record<string, string>;
  settings: string[];
}

type CompactionAdapter = (pct: number) => CompactionApplied;

const KIRO_SETTINGS = join(ROOT, ".kiro", "settings", "cli.json");
const CLAUDE_COMPACT_ENV = "CLAUDE_AUTOCOMPACT_PCT_OVERRIDE";
const KIRO_THRESHOLD_KEY = "compaction.autoCompactionThreshold";

function claude(pct: number): CompactionApplied {
  const env = { [CLAUDE_COMPACT_ENV]: String(pct) };
  return { env, settings: Object.entries(env).map(([key, value]) => `${key}=${value}`) };
}

function kiro(pct: number): CompactionApplied {
  const current = existsSync(KIRO_SETTINGS) ? obj(readJson(KIRO_SETTINGS)) : {};
  mkdirSync(dirname(KIRO_SETTINGS), { recursive: true });
  writeFileSync(
    KIRO_SETTINGS,
    `${JSON.stringify({ ...current, [KIRO_THRESHOLD_KEY]: pct }, null, JSON_INDENT)}\n`,
  );
  return { env: {}, settings: [`${KIRO_THRESHOLD_KEY}=${pct}`] };
}

const ADAPTERS: Record<Harness, CompactionAdapter | null> = {
  claude,
  kiro,
  opencode: null,
};

export function applyCompaction(harness: Harness): {
  applied: CompactionApplied | null;
  note: string;
} {
  const { auto_compact: compactOn, compact_at: compactAt } = compactSetting();
  if (!compactOn) {
    return { applied: null, note: "auto-compact off: no compaction setting applied" };
  }
  const applied = ADAPTERS[harness]?.(compactAt) ?? null;
  const note = applied
    ? `auto-compact on: ${applied.settings.join(" ")}`
    : "auto-compact on: no compaction setting known for this CLI";
  return { applied, note };
}

export function passEnv(
  inherited: NodeJS.ProcessEnv,
  applied: CompactionApplied | null,
): NodeJS.ProcessEnv {
  const { [CLAUDE_COMPACT_ENV]: _inheritedThreshold, ...rest } = inherited;
  return { ...rest, ...applied?.env };
}
