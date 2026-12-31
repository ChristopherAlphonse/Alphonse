import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readJson, readJsonc } from "../../lib/json.ts";
import { type Json, type Obj, arr, isObj, obj, same, strs, txt } from "../../lib/value.ts";
import { CLAUDE_SETTINGS, type Harness, ROOT, SKILL } from "./env.ts";
import { opencodeStageAgents, stageFiles } from "../files/agents.ts";
import { guardFiles, kiroHooks } from "../files/guard.ts";
import { isGeneratedAgent, stampedOrphans } from "../files/stamped.ts";
import { NO_WRITE, opencodePolicies, shellPolicy } from "./policy.ts";

type Rules = ReturnType<typeof shellPolicy>;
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
    ...differing(stageFiles(harness), harness),
    ...stampedOrphans(harness).map((rel) => `${rel} is a generated stage agent that no stage uses`),
  ];
}

const HAS_GUARD_HOOK: Record<Harness, (hooksNow: Json | undefined, hooks: Json) => boolean> = {
  claude: (hooksNow, hooks) => {
    const [guardHook] = arr(obj(hooks)["PreToolUse"]);
    const projectAndGuardHooks = isObj(hooksNow) ? arr(hooksNow["PreToolUse"]) : [];
    return projectAndGuardHooks.some((hook) => same(hook, guardHook));
  },
  opencode: (hooksNow, hooks) => (hooksNow ?? null) === hooks,
  kiro: (hooksNow, hooks) =>
    isObj(hooksNow) && same(hooksNow["preToolUse"], obj(hooks)["preToolUse"]),
};

function guardGaps(harness: Harness, hooksNow: Json | undefined): string[] {
  const [files, hooks] = guardFiles(harness);
  const have = HAS_GUARD_HOOK[harness](hooksNow, hooks);
  return [
    ...(have ? [] : [`the ${harness} config must carry the ${SKILL} guard hook`]),
    ...differing(files, harness),
  ];
}

function claudeGaps(pol: Rules): string[] {
  const deny = new Set<string>();
  const ask = new Set<string>();
  for (const file of ["settings.json", "settings.local.json"]) {
    const perms = obj(obj(readJson(join(ROOT, ".claude", file)))["permissions"]);
    for (const rule of strs(perms["deny"])) {
      deny.add(rule);
    }
    for (const rule of strs(perms["ask"])) {
      ask.add(rule);
    }
  }
  const covered = (pattern: string) => deny.has(`Bash(${pattern})`) || ask.has(`Bash(${pattern})`);
  const gaps = [
    ...pol.deny.filter((pattern) => !deny.has(`Bash(${pattern})`)),
    ...pol.ask.filter((pattern) => !covered(pattern)),
    ...NO_WRITE.filter((glob) => !deny.has(`Edit(${glob})`)).map((glob) => `write ${glob}`),
  ];
  const hooksNow = obj(readJson(join(ROOT, CLAUDE_SETTINGS)))["hooks"];
  return [...gaps, ...guardGaps("claude", hooksNow), ...stageGaps("claude")];
}

function opencodeGaps(pol: Rules): string[] {
  let cfg: Obj = {};
  for (const file of ["opencode.jsonc", "opencode.json"]) {
    if (fileText(file) !== null) {
      cfg = obj(readJsonc(join(ROOT, file)));
      break;
    }
  }
  const rules = new Set(
    arr(cfg["permissions"]).map(
      (rule) =>
        `${txt(obj(rule)["action"])}\0${txt(obj(rule)["resource"])}\0${txt(obj(rule)["effect"])}`,
    ),
  );
  const legacyCfg = obj(cfg["permission"]);
  const legacy = obj(legacyCfg["bash"]);
  const legacyEdit = obj(legacyCfg["edit"]);
  const effect = (pattern: string) =>
    ["deny", "ask"].filter(
      (kind) => rules.has(`shell\0${pattern}\0${kind}`) || legacy[pattern] === kind,
    );
  const editDenied = (glob: string) =>
    rules.has(`edit\0${glob}\0deny`) || legacyEdit[glob] === "deny";
  const gaps = [
    ...pol.deny.filter((pattern) => !effect(pattern).includes("deny")),
    ...pol.ask.filter((pattern) => !effect(pattern).length),
    ...NO_WRITE.filter((glob) => !editDenied(glob)).map((glob) => `write ${glob}`),
    ...(same(cfg["policies"], opencodePolicies())
      ? []
      : ["opencode.jsonc policies are missing or differ from `tick print opencode`"]),
  ];
  const agents = obj(cfg["agents"]);
  const expected = opencodeStageAgents();
  gaps.push(
    ...Object.entries(expected)
      .filter(([name, agent]) => !same(agents[name], agent))
      .map(
        ([name]) =>
          `opencode.jsonc agent ${name} is missing or differs from \`tick print opencode\``,
      ),
    ...Object.entries(agents)
      .filter(([name, agent]) => !(name in expected) && isGeneratedAgent(name, agent))
      .map(
        ([name]) => `opencode.jsonc agent ${name} is a generated stage agent that no stage uses`,
      ),
  );
  return [...gaps, ...guardGaps("opencode", null)];
}

function kiroGaps(pol: Rules): string[] {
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
  gaps.push(...guardGaps("kiro", hooksNow));
  const hasSetupHook = isObj(hooksNow) && same(hooksNow["agentSpawn"], kiroHooks()["agentSpawn"]);
  if (!hasSetupHook) {
    gaps.push(`the kiro config must carry the ${SKILL} session-start setup hook`);
  }
  if (cfg["allowedTools"]) {
    gaps.push("agent must not carry allowedTools, which widen the rules");
  }
  return [...gaps, ...stageGaps("kiro")];
}

const GAPS: Record<Harness, (pol: Rules) => string[]> = {
  claude: claudeGaps,
  opencode: opencodeGaps,
  kiro: kiroGaps,
};

export const policyGaps = (harness: Harness): string[] => GAPS[harness](shellPolicy(harness));
