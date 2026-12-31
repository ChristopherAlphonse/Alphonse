import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { type Json, isObj, obj, same } from "../../lib/value.ts";
import { type Harness, ROOT, SKILL } from "../core/env.ts";
import { opencodePolicies, opencodeRules } from "../core/policy.ts";
import { stageFiles } from "./agents.ts";
import { type Files, NOTICE_LINE, read } from "./shared.ts";
import { STAMP } from "./stamp.ts";

// `agent` is the key before OpenCode's v2 config. A file still using it must count as ours, or an
// upgrade backs it up over the user's own `.alphonse-backup`.
const OPENCODE_AGENT_KEYS = ["agents", "agent"];
const OPENCODE_KEYS = ["permissions", "policies", ...OPENCODE_AGENT_KEYS];

const AGENT_GLOB: Record<Harness, [string, string] | null> = {
  kiro: [".kiro/agents", "json"],
  claude: [".claude/agents", "md"],
  opencode: null,
};

export const isGeneratedAgent = (name: string, agent: Json | undefined): boolean => {
  const desc = isObj(agent) ? agent["description"] : null;
  return name.startsWith(`${SKILL}-`) && typeof desc === "string" && STAMP.test(desc);
};

function opencodeIsOurs(src: string): boolean {
  let cfg: Json;
  try {
    // only our notice line may precede the JSON: any other comment means it was edited by hand
    cfg = JSON.parse(src.startsWith(NOTICE_LINE) ? src.slice(NOTICE_LINE.length) : src);
  } catch {
    return false;
  }
  if (!isObj(cfg) || Object.keys(cfg).some((key) => !OPENCODE_KEYS.includes(key))) {
    return false;
  }
  if (!same(cfg["permissions"], opencodeRules())) {
    return false;
  }
  if (cfg["policies"] !== undefined && !same(cfg["policies"], opencodePolicies())) {
    return false;
  }
  return OPENCODE_AGENT_KEYS.map((key) => cfg[key] ?? {}).every(
    (agents) =>
      isObj(agents) &&
      Object.entries(agents).every(([name, agent]) => isGeneratedAgent(name, agent)),
  );
}

export function isStamped(path: string): boolean {
  let src: string;
  try {
    src = read(path);
  } catch {
    return false;
  }
  if (path.endsWith(".md")) {
    const [head = ""] = src.startsWith("---\n") ? src.split("\n---\n") : [];
    return head.split("\n").some((line) => line.startsWith("description: ") && STAMP.test(line));
  }
  if (path.endsWith("/opencode.jsonc")) {
    return opencodeIsOurs(src);
  }
  try {
    const desc = obj(JSON.parse(src))["description"];
    return typeof desc === "string" && STAMP.test(desc);
  } catch {
    return false;
  }
}

export function stampedOrphans(harness: Harness, expected?: Files): string[] {
  const glob = AGENT_GLOB[harness];
  if (!glob) {
    return [];
  }
  const want = new Set(Object.keys(expected ?? stageFiles(harness)));
  const [dir, ext] = glob;
  const folder = join(ROOT, dir);
  const found = existsSync(folder)
    ? readdirSync(folder)
        .filter((file) => file.startsWith(`${SKILL}-`) && file.endsWith(`.${ext}`))
        .sort()
    : [];
  return found
    .map((file) => `${dir}/${file}`)
    .filter((rel) => !want.has(rel) && isStamped(join(ROOT, rel)));
}
