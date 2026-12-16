import { realpathSync } from "node:fs";
import { join, resolve } from "node:path";

export const SKILL = "alphonse";
export const ROOT = realpathSync(resolve(process.env["ALPHONSE_ROOT"] || process.cwd()));
export const POLICY_DIR = resolve(import.meta.dir, "..", "..", "..");
export const BIN = join(POLICY_DIR, "bin");
export const TICK = realpathSync(join(BIN, "tick.ts"));
export const JOB = realpathSync(join(BIN, "job.ts"));
export const CONFIG = join(ROOT, ".planning", SKILL, "config.json");
export const CLAUDE_SETTINGS = ".claude/settings.local.json"; // Claude Code reads it like settings.json, and it is not committed
export const SETUP_HOOK_MARK = `ALPHONSE_ROOT="$CLAUDE_PROJECT_DIR" bun `;
export const HARNESSES = ["claude", "opencode", "kiro"] as const;
export type Harness = (typeof HARNESSES)[number];
export const SKILLS_HOME: Record<Harness, string> = {
  claude: ".claude/skills",
  kiro: ".kiro/skills",
  opencode: ".config/opencode/skills",
};
export const isHarness = (value: unknown): value is Harness =>
  HARNESSES.some((known) => known === value);

import { EXIT, die as refuse } from "../../lib/errors.ts";

export function die(msg: string): never {
  return refuse(msg, EXIT.blocked);
}
