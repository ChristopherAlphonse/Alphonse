#!/usr/bin/env bun
// Proof-of-concept Bun port of bin/guard. Same contract: `guard RULES.json` reads {tool_name, tool_input, cwd} on
// stdin, exits 2 to block, and fails closed (anything it cannot read, parse, or match is blocked).
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";

type Rules = {
  deny: string[];
  ask: string[];
  allow: string[];
  no_write: string[];
  write_only: string[];
};
type Args = Record<string, unknown>;

const SHELL_TOOLS = new Set(["execute_bash", "Bash", "bash"]);
const WRITE_TOOLS = new Set([
  "fs_write",
  "fs_append",
  "str_replace",
  "delete_file", // Kiro
  "Write",
  "Edit",
  "MultiEdit",
  "NotebookEdit", // Claude Code
  "write",
  "edit",
  "multiedit",
  "patch", // OpenCode
]);
const PATH_KEYS = ["path", "file_path", "filePath", "notebook_path"];
const PATCH_FILE = /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm; // a move writes its destination too
const FD_DUP = /\d*>&\d+-?/g; // `2>&1` is not a second command
const OPERATOR = /&&|\|\||[;|&\n(){}]/y;
const REDIRECT = />>?\s*("[^"]*"|'[^']*'|[^\s;&|<>()]+)/g;

function block(why: string): never {
  writeSync(
    2,
    `blocked by the alphonse policy: ${why}. Run it yourself in a terminal if you mean it.\n`,
  );
  process.exit(2);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");

const compiled = new Map<string, RegExp>();
const cached = (key: string, make: () => RegExp) => {
  let re = compiled.get(key);
  if (!re) {
    compiled.set(key, (re = make()));
  }
  return re;
};

/** A whole-text match, as the harnesses read it. A star followed by a slash stands for one word ending in a slash. */
function shellGlob(pattern: string): RegExp {
  return cached(`s${pattern}`, () => {
    const star = (s: string) =>
      Array.from(s)
        .map((c) => (c === "*" ? ".*" : escapeRe(c)))
        .join("");
    return new RegExp(`^${pattern.split("*/").map(star).join("\\S*/")}$`, "s");
  });
}

function pathGlob(pattern: string): RegExp {
  return cached(`p${pattern}`, () => {
    let out = "";
    let i = 0;
    while (i < pattern.length) {
      if (pattern.startsWith("**/", i)) {
        out += "(?:.*/)?";
        i += 3;
      } else if (pattern.startsWith("**", i)) {
        out += ".*";
        i += 2;
      } else if (pattern.charAt(i) === "*") {
        out += "[^/]*";
        i += 1;
      } else {
        out += escapeRe(pattern.charAt(i));
        i += 1;
      }
    }
    return new RegExp(`^${out}$`);
  });
}

const anyMatch = (patterns: string[], text: string, compile: (p: string) => RegExp) =>
  patterns.some((p) => compile(p).test(text));

/** Split on shell operators outside quotes. `$(` and backticks run even inside double quotes, so they split there too. */
function splitCommands(command: string): string[] {
  const parts: string[] = [];
  let cur = "",
    quote: string | null = null,
    i = 0;
  while (i < command.length) {
    const c = command.charAt(i);
    if (quote === "'") {
      cur += c;
      if (c === "'") {
        quote = null;
      }
    } else if (c === "\\") {
      cur += command.slice(i, i + 2);
      i += 2;
      continue;
    } else if (command.startsWith("$(", i) || c === "`") {
      parts.push(cur);
      cur = "";
      i += c === "$" ? 2 : 1;
      continue;
    } else if (quote === '"') {
      cur += c;
      if (c === '"') {
        quote = null;
      }
    } else if (c === "'" || c === '"') {
      cur += c;
      quote = c;
    } else {
      OPERATOR.lastIndex = i;
      const m = OPERATOR.exec(command);
      if (m) {
        parts.push(cur);
        cur = "";
        i += m[0].length;
        continue;
      }
      cur += c;
    }
    i++;
  }
  if (quote) {
    block("a quote that never closes");
  }
  parts.push(cur);
  return parts.map((s) => s.trim()).filter(Boolean);
}

/** The text of a double-quoted run that starts after its opening quote, and the index after the closing one. */
function readDoubleQuoted(s: string, start: number): [string, number] {
  let text = "";
  let i = start;
  for (;;) {
    if (i >= s.length) {
      throw new Error("No closing quotation");
    }
    const d = s.charAt(i++);
    if (d === '"') {
      return [text, i];
    }
    if (d !== "\\") {
      text += d;
      continue;
    }
    if (i >= s.length) {
      throw new Error("No closing quotation");
    }
    const n = s.charAt(i++);
    text += n === '"' || n === "\\" ? n : `\\${n}`;
  }
}

/** POSIX shlex.split: throws on an unclosed quote or a trailing backslash. */
function shlexSplit(s: string): string[] {
  const words: string[] = [];
  let cur: string | null = null;
  let i = 0;
  while (i < s.length) {
    const c = s.charAt(i++);
    if (c === "'") {
      const end = s.indexOf("'", i);
      if (end < 0) {
        throw new Error("No closing quotation");
      }
      cur = (cur ?? "") + s.slice(i, end);
      i = end + 1;
    } else if (c === '"') {
      const [text, next] = readDoubleQuoted(s, i);
      cur = (cur ?? "") + text;
      i = next;
    } else if (c === "\\") {
      if (i >= s.length) {
        throw new Error("No escaped character");
      }
      cur = (cur ?? "") + s.charAt(i++);
    } else if (" \t\r\n".includes(c)) {
      if (cur !== null) {
        words.push(cur);
      }
      cur = null;
    } else {
      cur = (cur ?? "") + c;
    }
  }
  if (cur !== null) {
    words.push(cur);
  }
  return words;
}

const words = (segment: string) => {
  try {
    return shlexSplit(segment);
  } catch {
    return segment.split(/\s+/).filter(Boolean); // a quote split across segments; plain words still show every flag
  }
};

/** os.path.realpath: resolve symlinks as far as the path exists, keep the rest as written. */
function realpath(p: string): string {
  let head = resolve(p),
    tail = "";
  while (!existsSync(head) && dirname(head) !== head) {
    tail = join(basename(head), tail);
    head = dirname(head);
  }
  const real = existsSync(head) ? realpathSync(head) : head;
  return tail ? join(real, tail) : real;
}

function checkWrite(rules: Rules, cwd: string, raw: string) {
  const expanded = raw === "~" || raw.startsWith("~/") ? `${homedir()}${raw.slice(1)}` : raw;
  const path = realpath(resolve(cwd, expanded)).split(sep).join("/"); // the globs use /
  if (anyMatch(rules.no_write, path, pathGlob)) {
    block(`writing ${path}`);
  }
  if (rules.write_only.length && !anyMatch(rules.write_only, path, pathGlob)) {
    block(`writing ${path}, which is outside the places this agent may write`);
  }
}

function checkWrites(rules: Rules, cwd: string, args: Args) {
  const paths = PATH_KEYS.map((k) => args[k]).filter((v): v is string => typeof v === "string");
  const patch = args["patchText"];
  if (typeof patch === "string") {
    for (const m of patch.matchAll(PATCH_FILE)) {
      paths.push(m[1] ?? "");
    }
  }
  if (!paths.length) {
    block("a write whose target file it cannot see");
  }
  for (const raw of paths) {
    checkWrite(rules, cwd, raw);
  }
}

const gitOut = (cwd: string, ...args: string[]) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "";
};

/** main, master, and whatever origin calls its default branch. A repo with no policy of its own is still covered. */
function trunks(cwd: string): string[] {
  const head = gitOut(cwd, "symbolic-ref", "--short", "refs/remotes/origin/HEAD").replace(/^origin\//, "");
  return ["main", "master", head].filter(Boolean);
}

const TRUNK_HELP =
  "Work on a feature branch in your own worktree, commit there, push that branch and open a PR or MR. If you cannot get onto a branch, stop and tell the user. Do not retry here, rename around it, or look for a bypass.";

/** No agent commits to, or pushes to, the default branch, whatever the repo's own branch protection says. */
function checkTrunk(segment: string, w: string[], at: number, verb: string, cwd: string) {
  const trunk = trunks(cwd);
  const here = gitOut(cwd, "rev-parse", "--abbrev-ref", "HEAD");
  if (verb === "commit") {
    if (trunk.includes(here)) {
      block(`\`${segment}\` commits to ${here}, the default branch. ${TRUNK_HELP}`);
    }
    return;
  }
  const args = w.slice(at + 1);
  const refs = args.filter((a) => !a.startsWith("-")).slice(1); // the first word is the remote
  const dest = refs.map((r) => (r.includes(":") ? r.split(":").pop() ?? "" : r).replace(/^\+|^refs\/heads\//g, ""));
  const toTrunk =
    dest.some((d) => trunk.includes(d) || (d === "HEAD" && trunk.includes(here))) ||
    (!refs.length && trunk.includes(here)) ||
    args.includes("--all");
  if (toTrunk) {
    block(`\`${segment}\` pushes to the default branch. ${TRUNK_HELP}`);
  }
}

/** Read `git push` as git does: `-uf` and `+ref` force, `:ref` and `--prune` delete. A glob cannot see `-uf`. */
function checkPush(segment: string, cwd: string) {
  const w = words(segment);
  const at = w.findIndex((x) => x === "push" || x === "commit");
  if (at < 0 || !w.slice(0, at).includes("git")) {
    return;
  }
  const verb = w[at] ?? "";
  checkTrunk(segment, w, at, verb, cwd);
  if (verb === "commit") {
    return;
  }
  for (const a of w.slice(at + 1)) {
    const shortForce = a.startsWith("-") && !a.startsWith("--") && a.includes("f");
    if (
      shortForce ||
      ["+", ":", "--force", "--delete", "--mirror", "--prune"].some((p) => a.startsWith(p))
    ) {
      block(`\`${segment}\` force-pushes or deletes a remote ref`);
    }
  }
}

type Unsafe = { short?: string; long?: string[]; words?: string[] };
const BRANCH_LONG = [
  "--delete",
  "--move",
  "--copy",
  "--force",
  "--set-upstream-to",
  "--unset-upstream",
  "--edit-description",
];
const UNSAFE_FLAGS: Record<string, Unsafe> = {
  find: {
    words: [
      "-delete",
      "-exec",
      "-execdir",
      "-ok",
      "-okdir",
      "-fprint",
      "-fprint0",
      "-fprintf",
      "-fls",
    ],
  },
  fd: { short: "xX", long: ["--exec", "--exec-batch"] },
  rg: { long: ["--pre"] },
  sort: { short: "o", long: ["--output"] },
  tree: { words: ["-o"] },
  bat: { long: ["--pager"] },
  date: { short: "s", long: ["--set"] },
  journalctl: { long: ["--vacuum-size", "--vacuum-time", "--vacuum-files", "--rotate", "--flush"] },
  sed: { short: "iefs", long: ["--in-place", "--expression", "--file", "--separate"] },
  "git diff": { long: ["--output"] },
  "git log": { long: ["--output"] },
  "git show": { long: ["--output"] },
  "git branch": { short: "dDmMcCf", long: BRANCH_LONG },
  "git tag": {
    short: "dfsau",
    long: ["--delete", "--force", "--sign", "--annotate", "--local-user"],
  },
};
const SED_PRINT = /^[\w$]+,[\w$]+p$/; // the only sed script allowed: print a range, never `w`, `e`, `r` or `;`

function checkFlags(segment: string) {
  const w = words(segment);
  if (!w.length) {
    return;
  }
  const cmd = basename(w[0] ?? "");
  w[0] = cmd;
  const git = cmd === "git";
  const name = git ? w.slice(0, 2).join(" ") : cmd;
  const spec = Object.hasOwn(UNSAFE_FLAGS, name) ? UNSAFE_FLAGS[name] : undefined;
  const args = git ? w.slice(2) : w.slice(1);
  if (spec) {
    for (const a of args) {
      const short =
        a.startsWith("-") &&
        !a.startsWith("--") &&
        a
          .slice(1)
          .split("")
          .some((ch) => spec.short?.includes(ch));
      const long = (spec.long ?? []).some((f) => a === f || a.startsWith(`${f}=`));
      if (short || long || spec.words?.includes(a)) {
        block(`\`${segment}\` uses ${a}, which writes, deletes or runs another program`);
      }
    }
  }
  const plain = args.filter((a) => !a.startsWith("-"));
  if (name === "sed" && !SED_PRINT.test(plain[0] ?? "")) {
    block(`\`${segment}\`: sed may only print a line range, like sed -n '1,20p' FILE`);
  }
  if (name === "uniq" && plain.length > 1) {
    block(`\`${segment}\`: a second file for uniq is written`);
  }
}

function checkShell(rules: Rules, cwd: string, command: string) {
  const segments = splitCommands(command.replace(FD_DUP, ""));
  if (!segments.length) {
    block("an empty command");
  }
  for (const text of [command.trim(), ...segments]) {
    if (anyMatch(rules.deny, text, shellGlob)) {
      block(`\`${text}\` is denied`);
    }
    if (anyMatch(rules.ask, text, shellGlob)) {
      block(`\`${text}\` needs a human`);
    }
  }
  for (const s of segments) {
    checkPush(s, cwd);
    checkFlags(s);
    if (!anyMatch(rules.allow, s, shellGlob)) {
      block(`\`${s}\` is not on the allow list`);
    }
  }
  for (const m of command.matchAll(REDIRECT)) {
    const target = (m[1] ?? "").replace(/^["']+|["']+$/g, "");
    if (target.includes("$")) {
      block(`a redirect to ${target}, which the guard cannot resolve`);
    }
    if (!["/dev/null", "&1", "&2"].includes(target)) {
      checkWrite(rules, cwd, target);
    }
  }
}

const isRecord = (v: unknown): v is Args => typeof v === "object" && v !== null;
const isStrings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

/** A rules file missing any list is a crash, so the guard blocks (the Python guard raised KeyError). */
function parseRules(raw: unknown): Rules {
  if (isRecord(raw)) {
    const { deny, ask, allow, no_write: noWrite, write_only: writeOnly } = raw;
    if (
      isStrings(deny) &&
      isStrings(ask) &&
      isStrings(allow) &&
      isStrings(noWrite) &&
      isStrings(writeOnly)
    ) {
      return { deny, ask, allow, no_write: noWrite, write_only: writeOnly };
    }
  }
  throw new TypeError("bad rules");
}

function main() {
  const rules = parseRules(JSON.parse(readFileSync(process.argv[2] ?? "", "utf8")));
  const event: unknown = JSON.parse(readFileSync(0, "utf8"));
  if (!isRecord(event)) {
    throw new TypeError("bad event");
  }
  const tool = event["tool_name"];
  const args = event["tool_input"];
  const eventCwd = event["cwd"];
  if (typeof tool !== "string" || !isRecord(args)) {
    throw new TypeError("bad event");
  }
  if (eventCwd != null && typeof eventCwd !== "string") {
    throw new TypeError("bad event");
  }
  const cwd = eventCwd || process.cwd();
  if (WRITE_TOOLS.has(tool)) {
    checkWrites(rules, cwd, args);
  } else if (SHELL_TOOLS.has(tool)) {
    const command = args["command"];
    if (typeof command !== "string") {
      throw new TypeError("no command");
    }
    checkShell(rules, cwd, command);
  }
}

try {
  main();
} catch (e) {
  block(`the guard could not read this call (${e instanceof Error ? e.name : "Error"})`); // a crash must not read as "allowed"
}
