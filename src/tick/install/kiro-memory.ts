import { existsSync } from "node:fs";
import { readJson } from "../../lib/json.ts";
import { obj } from "../../lib/value.ts";
import { CONFIG, die } from "../core/env.ts";
import { out } from "./fs-util.ts";

export const KIRO_MEMORY_MODES = ["disabled", "read_only", "read_write"] as const;
export type KiroMemoryMode = (typeof KIRO_MEMORY_MODES)[number];

export interface KiroRunner {
  run: (program: string, args: string[]) => { code: number; out: string };
}

const DEFAULT_MODE: KiroMemoryMode = "disabled";
const REFLECTION_OFF = "false";

const isMode = (value: unknown): value is KiroMemoryMode =>
  KIRO_MEMORY_MODES.some((mode) => mode === value);

export function configuredKiroMemory(): KiroMemoryMode | null {
  const value = existsSync(CONFIG) ? obj(readJson(CONFIG))["kiro_memory"] : undefined;
  if (value === undefined) {
    return null;
  }
  if (!isMode(value)) {
    die(
      `config.json kiro_memory must be one of ${KIRO_MEMORY_MODES.join(", ")}, got ${JSON.stringify(value)}`,
    );
  }
  return value;
}

export function currentKiroMemory(probe: KiroRunner): string {
  const memory = probe.run("kiro-cli", ["settings", "memory.mode"]);
  if (memory.code !== 0) {
    return DEFAULT_MODE;
  }
  return memory.out
    .replace(/\s*\(.*$/, "")
    .replace(/^.*=\s*/, "")
    .replaceAll('"', "");
}

export function applyKiroMemory(mode: KiroMemoryMode, probe: KiroRunner): void {
  const settings = [
    ["memory.mode", mode],
    ["memory.reflection", REFLECTION_OFF],
  ];
  for (const [key, value] of settings) {
    const done = probe.run("kiro-cli", ["settings", key ?? "", value ?? ""]);
    if (done.code !== 0) {
      die(`kiro-cli settings ${key} ${value} failed: ${done.out}`);
    }
    out(`set kiro ${key}=${value} (user-level, applies to every new Kiro session)`);
  }
}
