import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readJson } from "../../lib/json.ts";
import { type Json, arr, isObj, obj, same, strs } from "../../lib/value.ts";
import { type Harness, ROOT, SKILL } from "./env.ts";
import { stageFiles } from "../files/agents.ts";
import { guardFiles, kiroHooks } from "../files/guard.ts";
import { stampedOrphans } from "../files/stamped.ts";
import { NO_WRITE, shellPolicy } from "./policy.ts";

const fileText = (rel: string): string | null => {
  try {
    return readFileSync(join(ROOT, rel), "utf8");
  } catch {
    return null;
  }
};

function differing(files: Record<string, string>, harness: Harness): string[] {
  return Object.entries(files)
    .filter(([rel, text]) => fileText(rel) !== text)
    .map(([rel]) => `${rel} is missing or differs from \`tick print ${harness}\``);
}

function stageGaps(harness: Harness): string[] {
  return [
    ...differing(stageFiles(), harness),
    ...stampedOrphans().map((rel) => `${rel} is a generated stage agent that no stage uses`),
  ];
}

function guardGaps(harness: Harness, hooksNow: Json | undefined): string[] {
  const [files, hooks] = guardFiles();
  const hasGuardHook = isObj(hooksNow) && same(hooksNow["preToolUse"], obj(hooks)["preToolUse"]);
  return [
    ...(hasGuardHook ? [] : [`the ${harness} config must carry the ${SKILL} guard hook`]),
    ...differing(files, harness),
  ];
}

/**
 * Lists every way the project's Kiro agent config falls short of the Alphonse policy: missing
 * deny or ask rules, unprotected paths, a missing guard or session-start hook, and generated
 * files that differ from `tick print`. An empty list means the policy is fully installed.
 */
export function policyGaps(harness: Harness): string[] {
  const pol = shellPolicy();
  const cfg = obj(readJson(join(ROOT, ".kiro", "agents", `${SKILL}.json`)));
  const rules = arr(obj(cfg["permissions"])["rules"]).map(obj);
  const matched = (capability: string, effect: string) =>
    new Set(
      rules
        .filter((rule) => rule["capability"] === capability && rule["effect"] === effect)
        .flatMap((rule) => strs(rule["match"])),
    );
  const deny = matched("shell", "deny");
  const ask = matched("shell", "ask");
  const gaps = [
    ...pol.deny.filter((pattern) => !deny.has(pattern)),
    ...pol.ask.filter((pattern) => !deny.has(pattern) && !ask.has(pattern)),
    ...NO_WRITE.filter((glob) => !matched("fs_write", "deny").has(glob)).map(
      (glob) => `write ${glob}`,
    ),
  ];
  const hooksNow = cfg["hooks"];
  gaps.push(...guardGaps(harness, hooksNow));
  const hasSetupHook = isObj(hooksNow) && same(hooksNow["agentSpawn"], kiroHooks()["agentSpawn"]);
  if (!hasSetupHook) {
    gaps.push(`the ${harness} config must carry the ${SKILL} session-start setup hook`);
  }
  if (cfg["allowedTools"]) {
    gaps.push("agent must not carry allowedTools, which widen the rules");
  }
  return [...gaps, ...stageGaps(harness)];
}
