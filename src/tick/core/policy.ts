import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FOLDER_READS } from "../../../bin/guard-lib/folder-git.ts";
import { Refused } from "../../lib/errors.ts";
import { readJson, stripJsonc } from "../../lib/json.ts";
import { type Json, type Obj, arr, isObj, obj, strs, uniq, txt } from "../../lib/value.ts";
import { CONFIG, type Harness, POLICY_DIR, SKILL, die } from "./env.ts";

const POLICY_FILES: Record<Harness, string> = {
  claude: "claude.json",
  opencode: "opencode.policy.jsonc",
  kiro: "kiro.json",
};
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
const GIT_GLOBALS = ["-c", "--git-dir", "--work-tree", "--namespace"];
const FOLDER_READ_RULES = FOLDER_READS.flatMap((read) => [
  `git -C * ${read}`,
  `git -C * ${read} *`,
]);
// Claude Code matches these loosely enough to pass `git -C x -c core.fsmonitor=<script> status`, so its guard hook approves the reads instead.
const HARNESS_ALLOW: Record<Harness, string[]> = {
  claude: [],
  opencode: FOLDER_READ_RULES,
  kiro: FOLDER_READ_RULES,
};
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
const HARNESS_DENY: Record<Harness, string[]> = {
  claude: [],
  opencode: [],
  kiro: [...KIRO_WRAPPERS.map((wrapper) => `${wrapper} *`), ...KIRO_GIT_ANYWHERE],
};
export const NO_WRITE = [
  "**/.kiro/**",
  "**/.claude/**",
  "**/.opencode/**",
  "**/opencode.json",
  "**/opencode.jsonc",
  "**/.git/**",
  "**/.planning/**/job.json",
  "**/.planning/**/audit.log",
  "**/.planning/**/audit.seal",
  "**/.planning/**/audit-forward.json",
  "**/.planning/**/config.json",
  "**/.planning/**/standing.md",
  "**/.planning/**/refused.json",
  "**/.planning/**/stalled.json",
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

function bashPattern(rule: unknown, file: string): string {
  const match = /^Bash\((.+)\)$/.exec(txt(rule));
  if (!match) {
    die(`${file}: only Bash(...) rules belong here, got ${JSON.stringify(rule)}`);
  }
  const [, pattern = ""] = match;
  return pattern;
}

const READ_RULES: Record<Harness, (data: Obj, file: string, out: Rules) => void> = {
  claude: (data, file, out) => {
    for (const kind of ["deny", "ask", "allow"] as const) {
      for (const rule of arr(obj(data["permissions"])[kind])) {
        out[kind].push(bashPattern(rule, file));
      }
    }
  },
  opencode: (data, file, out) => {
    for (const [pattern, effect] of Object.entries(obj(obj(data["permission"])["bash"]))) {
      if (!isEffect(effect)) {
        die(`${file}: effect must be deny, ask, or allow, got ${JSON.stringify(effect)}`);
      }
      out[effect].push(pattern);
    }
  },
  kiro: (data, file, out) => {
    for (const rule of arr(obj(data["permissions"])["rules"])) {
      const record = obj(rule);
      const effect = record["effect"];
      const isShellRule = record["capability"] === "shell" && isEffect(effect);
      if (!isShellRule) {
        die(
          `${file}: only shell rules with deny, ask, or allow belong here, got ${JSON.stringify(rule)}`,
        );
      }
      out[effect].push(...strs(record["match"]));
    }
  },
};

function loadPolicy(harness: Harness): Rules {
  const file = POLICY_FILES[harness];
  const out: Rules = { deny: [], ask: [], allow: [] };
  try {
    const data = obj(stripJsonc(readFileSync(join(POLICY_DIR, "policy", file), "utf8")));
    READ_RULES[harness](data, file, out);
  } catch (error) {
    if (error instanceof Refused) {
      throw error;
    }
    die(`${file}: cannot read the policy (${String(error)})`);
  }
  const everyKindHasPatterns = Object.values(out).every(
    (patterns) =>
      patterns.length && patterns.every((pattern) => typeof pattern === "string" && pattern),
  );
  if (!everyKindHasPatterns) {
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

/** Tells an agent which commands this project's config.json adds to the allow list, or "" when it adds none. */
export function projectCommandsPrompt(): string {
  const commands = projectAllow();
  return commands.length
    ? `This project also allows these commands, where * matches anything: ${commands.map((command) => `\`${command}\``).join(", ")}.`
    : "";
}

export function shellPolicy(harness: Harness): Rules {
  const base = loadPolicy(harness);
  const stricter = [
    ...BLOCKED.map((blocked) => `${blocked.join(" ")} *`),
    ...HARNESS_DENY[harness],
  ];
  const deny = uniq([...base.deny, ...stricter]);
  const ask = uniq(base.ask);
  const allow = [
    ...base.allow,
    ...HARNESS_ALLOW[harness],
    ...SKILL_COMMANDS,
    ...projectAllow(),
  ].filter((rule) => !shadowed(rule, [...deny, ...ask]));
  return { deny, ask, allow: uniq(allow) };
}

export function claudeRules(kind: keyof Rules): string[] {
  const rules = shellPolicy("claude")[kind].map((pattern) => `Bash(${pattern})`);
  if (kind === "deny") {
    rules.push(
      ...GIT_WRITES.flatMap((verb) => [`Bash(git * ${verb} *)`, `Bash(git * ${verb})`]),
      ...NO_WRITE.map((glob) => `Edit(${glob})`),
    );
  }
  if (kind === "allow") {
    // Claude Code 2.1+ no longer lets an Edit rule cover Write; under `-p` an unlisted Write is refused.
    rules.push("Edit", "Write");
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
  ];
}

export type OpencodePolicy = { action: string; resource: string; effect: "allow" | "deny" };

/** Project policies OpenCode enforces across its own agents and config. Higher-authority config can override these. */
export function opencodePolicies(): OpencodePolicy[] {
  return [{ action: "mcp.use", resource: "*", effect: "deny" }];
}

export function kiroPermissions(writeOnly: string[] | null, mayStart: string[] = []): Json {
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
      ...(mayStart.length ? [{ capability: "subagent", effect: "allow", match: mayStart }] : []),
      { capability: "shell", effect: "allow", match: pol.allow },
      { capability: "shell", effect: "ask", match: pol.ask },
      { capability: "fs_write", effect: "deny", match: NO_WRITE },
      { capability: "shell", effect: "deny", match: pol.deny },
    ],
  };
}
