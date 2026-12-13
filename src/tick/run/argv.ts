import { existsSync } from "node:fs";
import { readJson } from "../../lib/json.ts";
import { obj } from "../../lib/value.ts";
import { CONFIG, type Harness } from "../core/env.ts";

const COMMANDS: Record<Harness, (prompt: string) => string[]> = {
  claude: (prompt) => ["claude", "-p", "--output-format", "stream-json", "--verbose", prompt],
  opencode: (prompt) => ["opencode", "run", "--format", "json", prompt],
  // stream-json implies --no-interactive.
  kiro: (prompt) => [
    "kiro-cli",
    "chat",
    "--v3",
    "--output-format",
    "stream-json",
    "--agent",
    "alphonse",
    prompt,
  ],
};

/**
 * The command that runs one stage agent. `stage_command` in config.json, an argv with `{prompt}`
 * where the brief goes, runs any CLI; without it the harness's built-in command runs.
 */
export function stageArgv(custom: unknown, harness: Harness, prompt: string): string[] {
  if (Array.isArray(custom) && custom.length && custom.every((arg) => typeof arg === "string")) {
    return custom.map((arg) => arg.replaceAll("{prompt}", prompt));
  }
  return COMMANDS[harness](prompt);
}

export function customStageCommand(): unknown {
  return existsSync(CONFIG) ? obj(readJson(CONFIG))["stage_command"] : undefined;
}
