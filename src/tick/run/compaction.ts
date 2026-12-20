import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { compactSetting } from "../../board/engines/compact.ts";
import { JSON_INDENT, readJson } from "../../lib/json.ts";
import { obj } from "../../lib/value.ts";
import { ROOT } from "../core/env.ts";

const KIRO_SETTINGS = join(ROOT, ".kiro", "settings", "cli.json");
const KIRO_THRESHOLD_KEY = "compaction.autoCompactionThreshold";

/**
 * Writes the board's compaction threshold into the project's `.kiro/settings/cli.json`, keeping
 * its other keys, so the next Kiro pass compacts at `compact_at` percent. Writes nothing when
 * `auto_compact` is off. Returns the line to log for this pass.
 */
export function applyCompaction(): string {
  const { auto_compact: compactOn, compact_at: compactAt } = compactSetting();
  if (!compactOn) {
    return "auto-compact off: no compaction setting applied";
  }
  const current = existsSync(KIRO_SETTINGS) ? obj(readJson(KIRO_SETTINGS)) : {};
  mkdirSync(dirname(KIRO_SETTINGS), { recursive: true });
  writeFileSync(
    KIRO_SETTINGS,
    `${JSON.stringify({ ...current, [KIRO_THRESHOLD_KEY]: compactAt }, null, JSON_INDENT)}\n`,
  );
  return `auto-compact on: ${KIRO_THRESHOLD_KEY}=${compactAt}`;
}
