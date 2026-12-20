import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { obj } from "../../lib/value.ts";
import { ROOT, SKILL } from "../core/env.ts";
import { stageFiles } from "./agents.ts";
import { type Files, read } from "./shared.ts";
import { STAMP } from "./stamp.ts";

const AGENT_DIR = ".kiro/agents";
const AGENT_EXT = ".json";

export function isStamped(path: string): boolean {
  try {
    const desc = obj(JSON.parse(read(path)))["description"];
    return typeof desc === "string" && STAMP.test(desc);
  } catch {
    return false;
  }
}

export function stampedOrphans(expected?: Files): string[] {
  const want = new Set(Object.keys(expected ?? stageFiles()));
  const folder = join(ROOT, AGENT_DIR);
  const found = existsSync(folder)
    ? readdirSync(folder)
        .filter((file) => file.startsWith(`${SKILL}-`) && file.endsWith(AGENT_EXT))
        .sort()
    : [];
  return found
    .map((file) => `${AGENT_DIR}/${file}`)
    .filter((rel) => !want.has(rel) && isStamped(join(ROOT, rel)));
}
