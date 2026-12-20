import { existsSync } from "node:fs";
import { readJson } from "../../lib/json.ts";
import { obj } from "../../lib/value.ts";
import { CONFIG } from "../core/env.ts";

// stream-json implies --no-interactive. Since kiro-cli 3.12.1 a non-interactive run refuses
// reads outside the workspace (skills live in ~/.kiro) whatever the agent's fs_read rules say.
const kiroCommand = (prompt: string): string[] => [
  "kiro-cli",
  "chat",
  "--v3",
  "--output-format",
  "stream-json",
  "--trust-tools=read_file",
  "--agent",
  "alphonse",
  prompt,
];

export function stageArgv(custom: unknown, prompt: string): string[] {
  const isCustomArgv =
    Array.isArray(custom) && custom.length && custom.every((arg) => typeof arg === "string");
  if (isCustomArgv) {
    return custom.map((arg) => arg.replaceAll("{prompt}", prompt));
  }
  return kiroCommand(prompt);
}

export function customStageCommand(): unknown {
  return existsSync(CONFIG) ? obj(readJson(CONFIG))["stage_command"] : undefined;
}
