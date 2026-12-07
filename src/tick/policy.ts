// Policy builders: the shell, edit and write rules every harness gets. Ported from bin/tick (Phase 4, step 1).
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
  "rebase",
  "am",
  "commit-tree",
  "update-ref",
  "symbolic-ref",
  "config",
  "fast-import",
];
const GIT_GLOBALS = ["-c", "-C", "--git-dir", "--work-tree", "--namespace"];
export const BLOCKED: string[][] = [
  ...GIT_WRITES.map((g) => ["git", g]),
  ...GIT_GLOBALS.map((g) => ["git", g]),
  ["curl"],
  ["wget"],
  ["sh", "-c"],
  ["bash", "-c"],
  ["zsh", "-c"],
];
const KIRO_WRAPPERS = ["env", "xargs", "eval", "exec", "nohup", "sudo", "command", "builtin"];
// `git --no-pager commit` and every other global option hide the verb, so match the verb anywhere after `git`.
const KIRO_GIT_ANYWHERE = GIT_WRITES.flatMap((g) => [`git * ${g}`, `git * ${g} *`]);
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
export const WRITE_AREAS: Record<string, string[]> = {
  planning: ["**/.planning/**"],
  code: ["**/.worktrees/**", "**/.planning/alphonse/jobs/**"],
  notes: ["**/.planning/alphonse/jobs/**"],
};
// What SKILL.md tells an agent to run. Also the real install path, which need not end in `/alphonse` (a checkout named `Alphonse`).
const SKILL_COMMANDS = [
  ...new Set([`*/${SKILL}`, POLICY_DIR]).values().flatMap((dir) => [
    `${dir}/bin/job *`,
    `${dir}/bin/tick setup`,
    `${dir}/bin/tick setup *`,
    `nohup ${dir}/bin/tick loop *`,
  ]),
  "pgrep -fl *",
];

type Rules = { deny: string[]; ask: string[]; allow: string[] };

/** The harness's shell rules from policy/, written in that harness's own config format, as plain patterns. */
function loadPolicy(harness: Harness): Rules {
  const file = POLICY_FILES[harness];
  const out: Rules = { deny: [], ask: [], allow: [] };
  try {
    const data = obj(stripJsonc(readFileSync(join(POLICY_DIR, "policy", file), "utf8")));
    if (harness === "claude") {
      for (const kind of ["deny", "ask", "allow"] as const) {
        for (const r of arr(obj(data["permissions"])[kind])) {
          const m = /^Bash\((.+)\)$/.exec(txt(r));
          if (!m) {
            die(`${file}: only Bash(...) rules belong here, got ${JSON.stringify(r)}`);
          }
          out[kind].push(m[1] ?? "");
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
        const r = obj(rule);
        const effect = r["effect"];
        if (
          r["capability"] !== "shell" ||
          (effect !== "deny" && effect !== "ask" && effect !== "allow")
        ) {
          die(
            `${file}: only shell rules with deny, ask, or allow belong here, got ${JSON.stringify(rule)}`,
          );
        }
        out[effect].push(...strs(r["match"]));
      }
    }
  } catch (e) {
    if (e instanceof Refused) {
      throw e;
    }
    die(`${file}: cannot read the policy (${String(e)})`);
  }
  if (!Object.values(out).every((v) => v.length && v.every((p) => typeof p === "string" && p))) {
    die(`${file}: needs at least one deny, ask, and allow pattern, each a non-empty string`);
  }
  return out;
}

const escapeRe = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** True when a deny or ask rule already catches what `allow` names, so listing it would promise a command that never runs. */
function shadowed(allow: string, rules: string[]): boolean {
  const sample = allow.replaceAll("*", "x");
  return rules.some((r) =>
    new RegExp(
      `^(?:${r
        .split("")
        .map((c) => (c === "*" ? ".*" : escapeRe(c)))
        .join("")})$`,
      "s",
    ).test(sample),
  );
}

/** Commands this project allowed on top of policy/: `allow` patterns and the `checks` command. */
function projectAllow(): string[] {
  const cfg = existsSync(CONFIG) ? obj(readJson(CONFIG)) : {};
  const extra = cfg["allow"] ?? [];
  if (!(Array.isArray(extra) && extra.every((x) => typeof x === "string" && x.trim()))) {
    die(`${CONFIG}: \`allow\` must be a list of non-empty strings`);
  }
  const checks = cfg["checks"] ?? "";
  let cmds: string[];
  if (isObj(checks) && Object.values(checks).every((v) => typeof v === "string")) {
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
  cmds = cmds.map((c) => c.trim()).filter(Boolean);
  const parts = cmds
    .flatMap((c) => c.split(/&&|;/))
    .map((p) => p.trim())
    .filter(Boolean); // harness checks each part
  return uniq([...strs(extra).map((x) => x.trim()), ...cmds, ...parts]);
}

export function shellPolicy(harness: Harness): Rules {
  const base = loadPolicy(harness);
  let stricter = BLOCKED.map((b) => `${b.join(" ")} *`);
  if (harness === "kiro") {
    stricter = [...stricter, ...KIRO_WRAPPERS.map((w) => `${w} *`), ...KIRO_GIT_ANYWHERE];
  }
  const deny = uniq([...base.deny, ...stricter]);
  const ask = uniq(base.ask);
  const allow = [...base.allow, ...SKILL_COMMANDS, ...projectAllow()].filter(
    (a) => !shadowed(a, [...deny, ...ask]),
  );
  return { deny, ask, allow: uniq(allow) };
}

export function claudeRules(kind: keyof Rules): string[] {
  const rules = shellPolicy("claude")[kind].map((p) => `Bash(${p})`);
  if (kind === "deny") {
    rules.push(
      ...GIT_WRITES.flatMap((g) => [`Bash(git * ${g} *)`, `Bash(git * ${g})`]),
      ...NO_WRITE.map((g) => `Edit(${g})`),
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
    ...(["allow", "ask", "deny"] as const).flatMap((e) =>
      pol[e].map((p) => ({ action: "shell", resource: p, effect: e })),
    ),
    { action: "edit", resource: "**", effect: "allow" },
    ...NO_WRITE.map((g) => ({ action: "edit", resource: g, effect: "deny" })),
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
      { capability: "shell", effect: "deny", match: pol.deny },
    ],
  };
}
