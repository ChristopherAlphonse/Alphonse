import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Refused } from "../../lib/errors.ts";
import { readJson } from "../../lib/json.ts";
import { type Json, type Obj, arr, isObj, obj, strs, uniq, txt } from "../../lib/value.ts";
import { CONFIG, POLICY_DIR, SKILL, die } from "./env.ts";

const POLICY_FILE = "kiro.json";
const GIT_WRITES = [
  "merge",
  "cherry-pick",
  "revert",
  "am",
  "commit-tree",
  "update-ref",
  "symbolic-ref",
  "config",
  "fast-import",
];
const GIT_GLOBALS = ["-c", "-C", "--git-dir", "--work-tree", "--namespace"];
export const BLOCKED: string[][] = [
  ...GIT_WRITES.map((verb) => ["git", verb]),
  ...GIT_GLOBALS.map((flag) => ["git", flag]),
  ["curl"],
  ["wget"],
  ["sh", "-c"],
  ["bash", "-c"],
  ["zsh", "-c"],
];
const KIRO_WRAPPERS = ["env", "xargs", "eval", "exec", "nohup", "sudo", "command", "builtin"];
// `git --no-pager commit` and every other global option hide the verb, so match the verb anywhere after `git`.
const KIRO_GIT_ANYWHERE = GIT_WRITES.flatMap((verb) => [`git * ${verb}`, `git * ${verb} *`]);
const KIRO_DENY = [...KIRO_WRAPPERS.map((wrapper) => `${wrapper} *`), ...KIRO_GIT_ANYWHERE];
export const NO_WRITE = [
  "**/.kiro/**",
  "**/.git/**",
  "**/.planning/**/job.json",
  "**/.planning/**/audit.log",
  "**/.planning/**/audit.seal",
  "**/.planning/**/config.json",
  "**/.planning/**/standing.md",
];
export const WRITE_AREAS: Record<string, string[]> = {
  planning: ["**/.planning/**"],
  code: ["**/.worktrees/**", "**/.planning/alphonse/jobs/**"],
  notes: ["**/.planning/alphonse/jobs/**"],
};
// What SKILL.md tells an agent to run. Also the real install path, which need not end in `/alphonse` (a checkout named `Alphonse`).
const SKILL_COMMANDS = [
  ...[...new Set([`*/${SKILL}`, POLICY_DIR])].flatMap((dir) => [
    `${dir}/bin/job *`,
    `${dir}/bin/tick setup`,
    `${dir}/bin/tick setup *`,
    `nohup ${dir}/bin/tick loop *`,
  ]),
  "pgrep -fl *",
];

type Rules = { deny: string[]; ask: string[]; allow: string[] };

const isEffect = (value: unknown): value is keyof Rules =>
  value === "deny" || value === "ask" || value === "allow";

function readRules(data: Obj, out: Rules): void {
  for (const rule of arr(obj(data["permissions"])["rules"])) {
    const record = obj(rule);
    const effect = record["effect"];
    const isShellRule = record["capability"] === "shell" && isEffect(effect);
    if (!isShellRule) {
      die(
        `${POLICY_FILE}: only shell rules with deny, ask, or allow belong here, got ${JSON.stringify(rule)}`,
      );
    }
    out[effect].push(...strs(record["match"]));
  }
}

function loadPolicy(): Rules {
  const out: Rules = { deny: [], ask: [], allow: [] };
  try {
    const data = obj(JSON.parse(readFileSync(join(POLICY_DIR, "policy", POLICY_FILE), "utf8")));
    readRules(data, out);
  } catch (error) {
    if (error instanceof Refused) {
      throw error;
    }
    die(`${POLICY_FILE}: cannot read the policy (${String(error)})`);
  }
  const everyKindHasPatterns = Object.values(out).every(
    (patterns) =>
      patterns.length && patterns.every((pattern) => typeof pattern === "string" && pattern),
  );
  if (!everyKindHasPatterns) {
    die(`${POLICY_FILE}: needs at least one deny, ask, and allow pattern, each a non-empty string`);
  }
  return out;
}

const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function shadowed(allow: string, rules: string[]): boolean {
  const sample = allow.replaceAll("*", "x");
  return rules.some((rule) =>
    new RegExp(
      `^(?:${rule
        .split("")
        .map((part) => (part === "*" ? ".*" : escapeRe(part)))
        .join("")})$`,
      "s",
    ).test(sample),
  );
}

function projectAllow(): string[] {
  const cfg = existsSync(CONFIG) ? obj(readJson(CONFIG)) : {};
  const extra = cfg["allow"] ?? [];
  const isAllowList =
    Array.isArray(extra) && extra.every((item) => typeof item === "string" && item.trim());
  if (!isAllowList) {
    die(`${CONFIG}: \`allow\` must be a list of non-empty strings`);
  }
  const checks = cfg["checks"] ?? "";
  let cmds: string[];
  const isCheckMap =
    isObj(checks) && Object.values(checks).every((command) => typeof command === "string");
  if (isCheckMap) {
    cmds = Object.values(checks).map(txt);
  } else if (typeof checks === "string") {
    cmds = [checks];
  } else {
    cmds = die(`${CONFIG}: \`checks\` must be a command or a map of name to command`);
  }
  const cov = cfg["coverage"];
  if (isObj(cov) && typeof cov["command"] === "string") {
    cmds.push(cov["command"]);
  }
  cmds = cmds.map((command) => command.trim()).filter(Boolean);
  const partsTheHarnessChecks = cmds
    .flatMap((command) => command.split(/&&|;/))
    .map((part) => part.trim())
    .filter(Boolean);
  return uniq([...strs(extra).map((command) => command.trim()), ...cmds, ...partsTheHarnessChecks]);
}

export function shellPolicy(): Rules {
  const base = loadPolicy();
  const stricter = [...BLOCKED.map((blocked) => `${blocked.join(" ")} *`), ...KIRO_DENY];
  const deny = uniq([...base.deny, ...stricter]);
  const ask = uniq(base.ask);
  const allow = [...base.allow, ...SKILL_COMMANDS, ...projectAllow()].filter(
    (rule) => !shadowed(rule, [...deny, ...ask]),
  );
  return { deny, ask, allow: uniq(allow) };
}

export function kiroPermissions(writeOnly: string[] | null): Json {
  const pol = shellPolicy();
  const write: Obj = {
    capability: "fs_write",
    effect: "allow",
    ...(writeOnly ? { match: writeOnly } : {}),
  };
  return {
    rules: [
      { capability: "fs_read", effect: "allow" },
      write,
      { capability: "shell", effect: "allow", match: pol.allow },
      { capability: "shell", effect: "ask", match: pol.ask },
      { capability: "fs_write", effect: "deny", match: NO_WRITE },
      { capability: "shell", effect: "deny", match: pol.deny },
    ],
  };
}
