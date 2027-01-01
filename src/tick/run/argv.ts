import { existsSync } from "node:fs";
import { readJson } from "../../lib/json.ts";
import { obj } from "../../lib/value.ts";
import { CONFIG, type Harness, SKILL } from "../core/env.ts";

/**
 * How one pass runs. `agent` is the generated stage agent it runs as; without one the CLI uses its
 * own default agent. `model` overrides that agent's model.
 */
export type PassOptions = { steps?: number | undefined; agent?: string; model?: string };

type Command = (prompt: string, options: PassOptions) => string[];

const flag = (name: string, value: string | number | undefined): string[] =>
  value === undefined ? [] : [name, String(value)];

// Only claude takes a step limit as a flag: opencode gets it through its config, kiro has none.
const COMMANDS: Record<Harness, Command> = {
  claude: (prompt, { steps, agent, model }) => [
    "claude",
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    ...flag("--max-turns", steps),
    ...flag("--agent", agent),
    ...flag("--model", model),
    prompt,
  ],
  opencode: (prompt, { agent, model }) => [
    "opencode",
    "run",
    // Its own server: the background one ignores the settings a pass hands over in its environment.
    "--standalone",
    "--format",
    "json",
    ...flag("--agent", agent),
    ...flag("--model", model),
    prompt,
  ],
  // stream-json implies --no-interactive. Since kiro-cli 3.12.1 a non-interactive run refuses
  // reads outside the workspace (skills live in ~/.kiro) whatever the agent's fs_read rules say.
  kiro: (prompt, { agent = SKILL, model }) => [
    "kiro-cli",
    "chat",
    "--v3",
    "--output-format",
    "stream-json",
    "--trust-tools=read_file",
    ...flag("--agent", agent),
    ...flag("--model", model),
    prompt,
  ],
};

/** Whether `stage_command` replaces the built-in command: a non-empty list of strings. */
export const isCustomArgv = (custom: unknown): custom is string[] =>
  Array.isArray(custom) && custom.length > 0 && custom.every((arg) => typeof arg === "string");

export function stageArgv(
  custom: unknown,
  harness: Harness,
  prompt: string,
  options: PassOptions = {},
): string[] {
  if (isCustomArgv(custom)) {
    return custom.map((arg) => arg.replaceAll("{prompt}", prompt));
  }
  return COMMANDS[harness](prompt, options);
}

export function customStageCommand(): unknown {
  return existsSync(CONFIG) ? obj(readJson(CONFIG))["stage_command"] : undefined;
}
