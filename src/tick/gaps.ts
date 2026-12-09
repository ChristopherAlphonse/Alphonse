import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readJson } from "../lib/json.ts";
import { type Json, type Obj, arr, isObj, obj, same, strs, txt } from "../lib/value.ts";
import { CLAUDE_SETTINGS, type Harness, ROOT, SKILL } from "./env.ts";
import {
  guardFiles,
  isGeneratedAgent,
  kiroHooks,
  opencodeStageAgents,
  stageFiles,
  stampedOrphans,
} from "./files.ts";
import { NO_READ, NO_WRITE, shellPolicy } from "./policy.ts";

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

function guardGaps(harness: Harness, hooksNow: Json | undefined): string[] {
  const [files, hooks] = guardFiles(harness);
  let have: boolean;
  if (harness === "claude") {
    // the settings file also holds the project's own hooks
    have =
      isObj(hooksNow) &&
      arr(hooksNow["PreToolUse"]).some((hook) => same(hook, arr(obj(hooks)["PreToolUse"])[0]));
  } else if (harness === "kiro") {
    have = isObj(hooksNow) && same(hooksNow["preToolUse"], obj(hooks)["preToolUse"]);
  } else {
    have = (hooksNow ?? null) === hooks;
  }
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
  const gaps = [
    ...pol.deny.filter((pattern) => !deny.has(`Bash(${pattern})`)),
    ...pol.ask.filter((pattern) => !deny.has(`Bash(${pattern})`) && !ask.has(`Bash(${pattern})`)),
    ...NO_WRITE.filter((glob) => !deny.has(`Edit(${glob})`)).map((glob) => `write ${glob}`),
    ...NO_READ.filter((glob) => !deny.has(`Read(${glob})`)).map((glob) => `read ${glob}`),
  ];
  const hooksNow = obj(readJson(join(ROOT, CLAUDE_SETTINGS)))["hooks"];
  return [...gaps, ...guardGaps("claude", hooksNow), ...stageGaps("claude")];
}

function opencodeGaps(pol: Rules): string[] {
  let cfg: Obj = {};
  for (const file of ["opencode.jsonc", "opencode.json"]) {
    if (fileText(file) !== null) {
      cfg = obj(readJson(join(ROOT, file), true));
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
  const gaps = [
    ...pol.deny.filter((pattern) => !effect(pattern).includes("deny")),
    ...pol.ask.filter((pattern) => !effect(pattern).length),
    ...NO_WRITE.filter(
      (glob) => !rules.has(`edit\0${glob}\0deny`) && legacyEdit[glob] !== "deny",
    ).map((glob) => `write ${glob}`),
    ...NO_READ.filter(
      (glob) => !rules.has(`read\0${glob}\0deny`) && obj(legacyCfg["read"])[glob] !== "deny",
    ).map((glob) => `read ${glob}`),
  ];
  const agents = obj(cfg["agent"]);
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
    ...NO_READ.filter((glob) => !matched("fs_read", "deny").has(glob)).map(
      (glob) => `read ${glob}`,
    ),
  ];
  const hooksNow = cfg["hooks"];
  gaps.push(...guardGaps("kiro", hooksNow));
  if (!isObj(hooksNow) || !same(hooksNow["agentSpawn"], kiroHooks()["agentSpawn"])) {
    gaps.push(`the kiro config must carry the ${SKILL} session-start setup hook`);
  }
  if (cfg["allowedTools"]) {
    gaps.push("agent must not carry allowedTools, which widen the rules");
  }
  return [...gaps, ...stageGaps("kiro")];
}

export function policyGaps(harness: Harness): string[] {
  const pol = shellPolicy(harness);
  if (harness === "claude") {
    return claudeGaps(pol);
  }
  return harness === "opencode" ? opencodeGaps(pol) : kiroGaps(pol);
}
