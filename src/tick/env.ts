import { realpathSync } from "node:fs";
import { join, resolve } from "node:path";

export const SKILL = "alphonse";
export const ROOT = realpathSync(resolve(process.env["ALPHONSE_ROOT"] || process.cwd()));
export const POLICY_DIR = resolve(import.meta.dir, "..", "..");
export const BIN = join(POLICY_DIR, "bin");
export const TICK = realpathSync(join(BIN, "tick"));
export const CONFIG = join(ROOT, ".planning", SKILL, "config.json");
export const CLAUDE_SETTINGS = ".claude/settings.local.json"; // Claude Code reads it like settings.json, and it is not committed
export const SETUP_HOOK_MARK = `ALPHONSE_ROOT="$CLAUDE_PROJECT_DIR" python3 `;
export const HARNESSES = ["claude", "opencode", "kiro"] as const;
export type Harness = (typeof HARNESSES)[number];
export const isHarness = (h: unknown): h is Harness => HARNESSES.includes(h as Harness);

import { die as refuse } from "../lib/errors.ts";

/** tick refuses with exit code 2. */
export const die = (msg: string): never => refuse(msg, 2);
