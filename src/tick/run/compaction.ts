import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { compactSetting } from "../../board/engines/compact.ts";
import { JSON_INDENT, readJson, stripJsonc } from "../../lib/json.ts";
import { type Obj, isObj, obj } from "../../lib/value.ts";
import { withCallerEnv } from "../../job/sbx.ts";
import { config } from "../../job/state.ts";
import { tierWindow } from "../core/compact-window.ts";
import { CONFIG, type Harness, ROOT, die } from "../core/env.ts";
import { stepLimit } from "../core/steps.ts";

interface CompactionApplied {
  env: Record<string, string>;
  settings: string[];
  /** Config for OpenCode only: it reads settings from one JSON variable, not one variable each. */
  opencode?: Obj;
}

type CompactionAdapter = (pct: number, tier?: string) => CompactionApplied;

const KIRO_SETTINGS = join(ROOT, ".kiro", "settings", "cli.json");
const CLAUDE_COMPACT_ENV = "CLAUDE_AUTOCOMPACT_PCT_OVERRIDE";
const CLAUDE_WINDOW_ENV = "CLAUDE_CODE_AUTO_COMPACT_WINDOW";
const CLAUDE_MIN_WINDOW = 100_000;
const OPENCODE_CONFIG_ENV = "OPENCODE_CONFIG_CONTENT";
const OPENCODE_DEFAULT_AGENT = "build";
const KIRO_THRESHOLD_KEY = "compaction.autoCompactionThreshold";
const PERCENT = 100;

function claudeWindow(tier?: string): number {
  const value = config()["stage_compact_window"] ?? tierWindow(tier);
  const isUsableWindow =
    typeof value === "number" && Number.isInteger(value) && value >= CLAUDE_MIN_WINDOW;
  return isUsableWindow
    ? value
    : die(
        `${CONFIG}: \`stage_compact_window\` must be a whole number of tokens, ${CLAUDE_MIN_WINDOW} or more`,
      );
}

function claude(pct: number, tier?: string): CompactionApplied {
  const env = {
    [CLAUDE_COMPACT_ENV]: String(pct),
    [CLAUDE_WINDOW_ENV]: String(claudeWindow(tier)),
  };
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

// OpenCode takes the share of the window to keep free, the other side of the point to compact at.
function opencode(pct: number): CompactionApplied {
  const buffer = `${PERCENT - pct}%`;
  return {
    env: {},
    settings: [`compaction.buffer=${buffer}`],
    opencode: { compaction: { auto: true, buffer } },
  };
}

const ADAPTERS: Record<Harness, CompactionAdapter> = { claude, kiro, opencode };

/**
 * Applies the project's compaction setting to one pass. Kiro's is written to its settings file; the
 * others' comes back for {@link passEnv}. Only Claude needs `tier`, the model tier the pass runs at,
 * because its percentage is of a window that must be set; the others use the model's own window.
 */
export function applyCompaction(
  harness: Harness,
  tier?: string,
): {
  applied: CompactionApplied | null;
  note: string;
} {
  const { auto_compact: compactOn, compact_at: compactAt } = compactSetting();
  if (!compactOn) {
    return { applied: null, note: "auto-compact off: no compaction setting applied" };
  }
  const applied = ADAPTERS[harness](compactAt, tier);
  return { applied, note: `auto-compact on: ${applied.settings.join(" ")}` };
}

function merge(base: Obj, over: Obj): Obj {
  const out = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const old = out[key];
    out[key] = isObj(old) && isObj(value) ? merge(old, value) : value;
  }
  return out;
}

function inheritedOpencodeConfig(text: string | undefined): Obj {
  if (!text?.trim()) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = stripJsonc(text);
  } catch {
    parsed = null;
  }
  return isObj(parsed) ? parsed : die(`${OPENCODE_CONFIG_ENV} does not hold a JSON object`);
}

/**
 * What OpenCode's config needs for one loop pass. The generated stage agents are subagents, so they
 * stay out of the user's agent picker; the one this pass runs as becomes a primary agent, and has
 * its own step limit. A pass with no `agent` runs as OpenCode's default agent, which gets the limit.
 */
export function opencodePassConfig(harness: Harness, stage: string, agent?: string): Obj {
  if (harness === "opencode" && agent) {
    return { agents: { [agent]: { mode: "primary" } } };
  }
  const steps = stepLimit(stage);
  return harness === "opencode" && steps !== undefined
    ? { agents: { [OPENCODE_DEFAULT_AGENT]: { steps } } }
    : {};
}

/**
 * The environment one pass runs with. Compaction variables from the shell that started it are
 * dropped, so only the project's setting counts. Any OpenCode config the user already passes through
 * `OPENCODE_CONFIG_CONTENT` is kept, with Alphonse's keys merged over it.
 */
export function passEnv(
  inherited: NodeJS.ProcessEnv,
  applied: CompactionApplied | null,
  passConfig: Obj = {},
): NodeJS.ProcessEnv {
  const {
    [CLAUDE_COMPACT_ENV]: _inheritedThreshold,
    [CLAUDE_WINDOW_ENV]: _inheritedWindow,
    ...rest
  } = inherited;
  const opencodeConfig = merge(applied?.opencode ?? {}, passConfig);
  const isOpencodeTouched = Object.keys(opencodeConfig).length > 0;
  return withCallerEnv(rest, {
    ...applied?.env,
    ...(isOpencodeTouched && {
      [OPENCODE_CONFIG_ENV]: JSON.stringify(
        merge(inheritedOpencodeConfig(inherited[OPENCODE_CONFIG_ENV]), opencodeConfig),
      ),
    }),
  });
}
