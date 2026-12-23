import { existsSync } from "node:fs";
import { readJson } from "../../lib/json.ts";
import { obj } from "../../lib/value.ts";
import { CONFIG, type Harness } from "../core/env.ts";

type Command = (prompt: string, steps?: number) => string[];

// Only claude takes a step limit as a flag: opencode gets it through its config, kiro has none.
const COMMANDS: Record<Harness, Command> = {
  claude: (prompt, steps) => [
    "claude",
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    ...(steps === undefined ? [] : ["--max-turns", String(steps)]),
    prompt,
  ],
  opencode: (prompt) => ["opencode", "run", "--format", "json", prompt],
  // stream-json implies --no-interactive. Since kiro-cli 3.12.1 a non-interactive run refuses
  // reads outside the workspace (skills live in ~/.kiro) whatever the agent's fs_read rules say.
  kiro: (prompt) => [
    "kiro-cli",
    "chat",
    "--v3",
    "--output-format",
    "stream-json",
    "--trust-tools=read_file",
    "--agent",
    "alphonse",
    prompt,
  ],
};

export function stageArgv(
  custom: unknown,
  harness: Harness,
  prompt: string,
  steps?: number,
): string[] {
  const isCustomArgv =
    Array.isArray(custom) && custom.length && custom.every((arg) => typeof arg === "string");
  if (isCustomArgv) {
    return custom.map((arg) => arg.replaceAll("{prompt}", prompt));
  }
  return COMMANDS[harness](prompt, steps);
}

export function customStageCommand(): unknown {
  return existsSync(CONFIG) ? obj(readJson(CONFIG))["stage_command"] : undefined;
}
