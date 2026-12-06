// Gap checks for `tick check`: what a project's installed policy does not cover. Ported from bin/tick (Phase 4, step 2).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readJson } from "../lib/json.ts";
import { type Json, type Obj, arr, isObj, obj, same, strs } from "../lib/value.ts";
import { CLAUDE_SETTINGS, type Harness, ROOT, SKILL, die } from "./env.ts";
import {
  guardFiles,
  isGeneratedAgent,
  kiroHooks,
  opencodeStageAgents,
  stageFiles,
  stampedOrphans,
} from "./files.ts";
import { NO_WRITE, shellPolicy } from "./policy.ts";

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

/** Every generated stage file must match `tick print` byte for byte, and no stamped one may be left over. */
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
      arr(hooksNow["PreToolUse"]).some((h) => same(h, arr(obj(hooks)["PreToolUse"])[0]));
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
  for (const f of ["settings.json", "settings.local.json"]) {
    const perms = obj(obj(readJson(join(ROOT, ".claude", f)))["permissions"]);
    strs(perms["deny"]).forEach((x) => deny.add(x));
    strs(perms["ask"]).forEach((x) => ask.add(x));
  }
  const gaps = [
    ...pol.deny.filter((p) => !deny.has(`Bash(${p})`)),
    ...pol.ask.filter((p) => !deny.has(`Bash(${p})`) && !ask.has(`Bash(${p})`)),
    ...NO_WRITE.filter((g) => !deny.has(`Edit(${g})`)).map((g) => `write ${g}`),
  ];
  const hooksNow = obj(readJson(join(ROOT, CLAUDE_SETTINGS)))["hooks"];
  return [...gaps, ...guardGaps("claude", hooksNow), ...stageGaps("claude")];
}

function opencodeGaps(pol: Rules): string[] {
  let cfg: Obj = {};
  for (const f of ["opencode.jsonc", "opencode.json"]) {
    if (fileText(f) !== null) {
      cfg = obj(readJson(join(ROOT, f), true));
      break;
    }
  }
  const rules = new Set(
    arr(cfg["permissions"]).map(
      (r) =>
        `${String(obj(r)["action"])}\0${String(obj(r)["resource"])}\0${String(obj(r)["effect"])}`,
    ),
  );
  const legacyCfg = obj(cfg["permission"]);
  const legacy = obj(legacyCfg["bash"]);
  const legacyEdit = obj(legacyCfg["edit"]);
  const effect = (p: string) =>
    ["deny", "ask"].filter((e) => rules.has(`shell\0${p}\0${e}`) || legacy[p] === e);
  const gaps = [
    ...pol.deny.filter((p) => !effect(p).includes("deny")),
    ...pol.ask.filter((p) => !effect(p).length),
    ...NO_WRITE.filter((g) => !rules.has(`edit\0${g}\0deny`) && legacyEdit[g] !== "deny").map(
      (g) => `write ${g}`,
    ),
  ];
  const agents = obj(cfg["agent"]);
  const expected = opencodeStageAgents();
  gaps.push(
    ...Object.entries(expected)
      .filter(([n, a]) => !same(agents[n], a))
      .map(([n]) => `opencode.jsonc agent ${n} is missing or differs from \`tick print opencode\``),
    ...Object.entries(agents)
      .filter(([n, a]) => !(n in expected) && isGeneratedAgent(n, a))
      .map(([n]) => `opencode.jsonc agent ${n} is a generated stage agent that no stage uses`),
  );
  return [...gaps, ...guardGaps("opencode", null)];
}

function kiroGaps(pol: Rules): string[] {
  const cfg = obj(readJson(join(ROOT, ".kiro", "agents", `${SKILL}.json`)));
  const rules = arr(obj(cfg["permissions"])["rules"]).map(obj);
  const matched = (capability: string, effect: string) =>
    new Set(
      rules
        .filter((r) => r["capability"] === capability && r["effect"] === effect)
        .flatMap((r) => strs(r["match"])),
    );
  const deny = matched("shell", "deny");
  const ask = matched("shell", "ask");
  const gaps = [
    ...pol.deny.filter((p) => !deny.has(p)),
    ...pol.ask.filter((p) => !deny.has(p) && !ask.has(p)),
    ...NO_WRITE.filter((g) => !matched("fs_write", "deny").has(g)).map((g) => `write ${g}`),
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
  return harness === "claude"
    ? claudeGaps(pol)
    : harness === "opencode"
      ? opencodeGaps(pol)
      : harness === "kiro"
        ? kiroGaps(pol)
        : die(`unknown harness ${String(harness)}`);
}
