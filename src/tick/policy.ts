import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Refused } from "../lib/errors.ts";
import { readJson, stripJsonc } from "../lib/json.ts";
import { type Json, type Obj, arr, isObj, obj, strs, uniq, txt } from "../lib/value.ts";
import { CONFIG, type Harness, POLICY_DIR, SKILL, die } from "./env.ts";

const POLICY_FILES: Record<Harness, string> = {
  claude: "claude.json",
  opencode: "opencode.policy.jsonc",
  kiro: "kiro.json",
};
export const GIT_WRITES = [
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
export const NO_WRITE = [
  "**/.kiro/**",
  "**/.claude/**",
  "**/.opencode/**",
  "**/opencode.json",
  "**/opencode.jsonc",
  "**/.git/**",
  "**/.planning/**/job.json",
  "**/.planning/**/audit.log",
  "**/.planning/**/config.json",
  "**/.planning/**/standing.md",
];
// Held-out run records: the proposer must not learn how those jobs went, so no agent reads them.
export const NO_READ = ["**/.planning/**/runs-heldout/**"];
// Shell can reach those files without a path glob (`rg -r .planning`), so the commands that name them or print them are denied too.
const NO_READ_SHELL = ["*runs-heldout*", "*stats --heldout*"];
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

function bashPattern(rule: unknown, file: string): string {
  const match = /^Bash\((.+)\)$/.exec(txt(rule));
  if (!match) {
    die(`${file}: only Bash(...) rules belong here, got ${JSON.stringify(rule)}`);
  }
  return match[1] ?? "";
}

function loadPolicy(harness: Harness): Rules {
  const file = POLICY_FILES[harness];
  const out: Rules = { deny: [], ask: [], allow: [] };
  try {
    const data = obj(stripJsonc(readFileSync(join(POLICY_DIR, "policy", file), "utf8")));
    if (harness === "claude") {
      for (const kind of ["deny", "ask", "allow"] as const) {
        for (const rule of arr(obj(data["permissions"])[kind])) {
          out[kind].push(bashPattern(rule, file));
        }
      }
    } else if (harness === "opencode") {
      for (const [pattern, effect] of Object.entries(obj(obj(data["permission"])["bash"]))) {
        if (effect !== "deny" && effect !== "ask" && effect !== "allow") {
          die(`${file}: effect must be deny, ask, or allow, got ${JSON.stringify(effect)}`);
        }
        out[effect].push(pattern);
      }
    } else {
      for (const rule of arr(obj(data["permissions"])["rules"])) {
        const record = obj(rule);
        const effect = record["effect"];
        if (
          record["capability"] !== "shell" ||
          (effect !== "deny" && effect !== "ask" && effect !== "allow")
        ) {
          die(
            `${file}: only shell rules with deny, ask, or allow belong here, got ${JSON.stringify(rule)}`,
          );
        }
        out[effect].push(...strs(record["match"]));
      }
    }
  } catch (error) {
    if (error instanceof Refused) {
      throw error;
    }
    die(`${file}: cannot read the policy (${String(error)})`);
  }
  if (
    !Object.values(out).every(
      (patterns) =>
        patterns.length && patterns.every((pattern) => typeof pattern === "string" && pattern),
    )
  ) {
    die(`${file}: needs at least one deny, ask, and allow pattern, each a non-empty string`);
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
  if (!(Array.isArray(extra) && extra.every((item) => typeof item === "string" && item.trim()))) {
    die(`${CONFIG}: \`allow\` must be a list of non-empty strings`);
  }
  const checks = cfg["checks"] ?? "";
  let cmds: string[];
  if (isObj(checks) && Object.values(checks).every((command) => typeof command === "string")) {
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
  const parts = cmds
    .flatMap((command) => command.split(/&&|;/))
    .map((part) => part.trim())
    .filter(Boolean); // harness checks each part
  return uniq([...strs(extra).map((command) => command.trim()), ...cmds, ...parts]);
}

export function shellPolicy(harness: Harness): Rules {
  const base = loadPolicy(harness);
  let stricter = BLOCKED.map((blocked) => `${blocked.join(" ")} *`);
  if (harness === "kiro") {
    stricter = [
      ...stricter,
      ...KIRO_WRAPPERS.map((wrapper) => `${wrapper} *`),
      ...KIRO_GIT_ANYWHERE,
    ];
  }
  const deny = uniq([...base.deny, ...stricter, ...NO_READ_SHELL]);
  const ask = uniq(base.ask);
  const allow = [...base.allow, ...SKILL_COMMANDS, ...projectAllow()].filter(
    (rule) => !shadowed(rule, [...deny, ...ask]),
  );
  return { deny, ask, allow: uniq(allow) };
}

export function claudeRules(kind: keyof Rules): string[] {
  const rules = shellPolicy("claude")[kind].map((pattern) => `Bash(${pattern})`);
  if (kind === "deny") {
    rules.push(
      ...GIT_WRITES.flatMap((verb) => [`Bash(git * ${verb} *)`, `Bash(git * ${verb})`]),
      ...NO_WRITE.map((glob) => `Edit(${glob})`),
      ...NO_READ.map((glob) => `Read(${glob})`),
    );
  }
  if (kind === "allow") {
    rules.push("Edit");
  }
  return uniq(rules);
}

export type OpencodeRule = { action: string; resource: string; effect: string };
export function opencodeRules(): OpencodeRule[] {
  const pol = shellPolicy("opencode");
  return [
    ...(["allow", "ask", "deny"] as const).flatMap((decision) =>
      pol[decision].map((pattern) => ({ action: "shell", resource: pattern, effect: decision })),
    ),
    { action: "edit", resource: "**", effect: "allow" },
    ...NO_WRITE.map((glob) => ({ action: "edit", resource: glob, effect: "deny" })),
    ...NO_READ.map((glob) => ({ action: "read", resource: glob, effect: "deny" })),
  ];
}

export function kiroPermissions(writeOnly: string[] | null): Json {
  const pol = shellPolicy("kiro");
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
      { capability: "fs_read", effect: "deny", match: NO_READ },
      { capability: "shell", effect: "deny", match: pol.deny },
    ],
  };
}
