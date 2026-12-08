// Installers and the small commands: install, print, check, setup, alias. Ported from bin/tick (Phase 4, step 3).
import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { findOwner } from "../job/owners.ts";
import { SKILLS_DIR, missingSkills, pipelineSkills } from "../job/pipeline.ts";
import { EXIT } from "../lib/errors.ts";
import { pyDumps, readJson } from "../lib/json.ts";
import { type Json, type Obj, arr, isObj, obj, same, strs, uniq, txt } from "../lib/value.ts";
import {
  BIN,
  CLAUDE_SETTINGS,
  CONFIG,
  HARNESSES,
  type Harness,
  ROOT,
  SETUP_HOOK_MARK,
  SKILL,
  die,
  isHarness,
} from "./env.ts";
import { GUARD_DIR, isStamped, policyFiles, stampedOrphans } from "./files.ts";
import { policyGaps } from "./gaps.ts";

const EXECUTE_BITS = 0o111;

const out = (line: string) => process.stdout.write(`${line}\n`);
const exists = (path: string) => existsSync(path);
const readText = (path: string): string | null => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
};
const LEGACY_MARKS = [`the ${SKILL} policy`, '"no_write"', `project's ${SKILL} jobs`]; // text only a file we wrote holds
const STOP_SCRIPT = join(BIN, "alphonse-stop");
const ZSHENV_MARK = "# added by alphonse tick setup";

const isAlphonseCommand = (text: Json | undefined): boolean =>
  typeof text === "string" &&
  [
    `${SKILL}-guard.py`,
    `${SKILL}-guard.ts`,
    `${SKILL}-status.py`,
    `${SKILL}-status.ts`,
    SETUP_HOOK_MARK,
    SETUP_HOOK_MARK.replace("bun ", "python3 "), // an older install
  ].some((marker) => text.includes(marker));
const hookIsOurs = (hook: Json): boolean =>
  arr(obj(hook)["hooks"]).some((entry) => isAlphonseCommand(obj(entry)["command"]));

/** Fold the alphonse's rules, guard hook and status line into a settings file that holds other things. */
function mergeClaudeSettings(existing: Obj, ours: Obj, managed: Obj): [Obj, Obj] {
  const result: Obj = { ...existing };
  const perms: Obj = { ...obj(result["permissions"]) };
  const added: Obj = {};
  const ourPerms = obj(ours["permissions"]);
  for (const kind of ["deny", "ask", "allow"]) {
    const mine = strs(ourPerms[kind]);
    const had = strs(perms[kind]);
    const managedKind = strs(managed[kind]);
    const keep = had.filter((rule) => !managedKind.includes(rule) || mine.includes(rule));
    added[kind] = mine.filter((rule) => !had.includes(rule) || managedKind.includes(rule));
    perms[kind] = [...keep, ...mine.filter((rule) => !keep.includes(rule))];
  }
  result["permissions"] = perms;
  const hooks: Obj = { ...obj(result["hooks"]) };
  const ourHooks = obj(ours["hooks"]);
  for (const event of uniq([
    ...Object.keys(ourHooks),
    ...Object.keys(hooks).filter((hookEvent) => Array.isArray(hooks[hookEvent])),
  ])) {
    const foreign = arr(hooks[event]).filter((hook) => !hookIsOurs(hook));
    hooks[event] = [...foreign, ...arr(ourHooks[event])];
    if (!arr(hooks[event]).length && !(event in ourHooks)) {
      delete hooks[event];
    }
  }
  result["hooks"] = hooks;
  if (!result["statusLine"] || isAlphonseCommand(obj(result["statusLine"])["command"])) {
    result["statusLine"] = ours["statusLine"] ?? null;
  }
  return [result, added];
}

/** Earlier versions merged into the committed .claude/settings.json. Take exactly what the alphonse added back out. */
function unmergeSharedSettings(side: string): void {
  const shared = join(ROOT, ".claude", "settings.json");
  const before = exists(shared) ? obj(readJson(shared)) : {};
  if (!arr(obj(before["hooks"])["PreToolUse"]).some(hookIsOurs)) {
    return;
  }
  const none: Obj = {
    permissions: { deny: [], ask: [], allow: [] },
    hooks: { PreToolUse: [] },
    statusLine: null,
  };
  const [merged] = mergeClaudeSettings(before, none, exists(side) ? obj(readJson(side)) : {});
  if (merged["statusLine"] === null) {
    delete merged["statusLine"];
  }
  for (const [key, subs] of [
    ["permissions", ["deny", "ask", "allow"]],
    ["hooks", ["PreToolUse"]],
  ] as const) {
    const section = obj(merged[key]);
    for (const sub of subs) {
      if (arr(section[sub]).length === 0 && sub in section) {
        delete section[sub];
      }
    }
    if (Object.keys(section).length) {
      merged[key] = section;
    } else {
      delete merged[key];
    }
  }
  const backup = join(dirname(shared), "settings.json.alphonse-backup");
  const original = readText(backup);
  writeFileSync(
    shared,
    original !== null && same(readJson(backup), merged)
      ? original
      : `${pyDumps(merged, { indent: 2 })}\n`,
  );
  if (exists(backup)) {
    unlinkSync(backup);
  }
  out("moved the alphonse's rules out of .claude/settings.json into .claude/settings.local.json");
}

function git(args: string[]): string {
  const result = Bun.spawnSync(["git", ...args], { cwd: ROOT });
  return result.exitCode === EXIT.ok ? result.stdout.toString().trim() : "";
}

const realLoose = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return join(realLoose(dirname(path)), path.slice(dirname(path).length + 1));
  }
};

/** Keep generated files out of `git status` through .git/info/exclude, never the project's own .gitignore. */
function excludeFromGit(rels: string[]): void {
  const top = git(["rev-parse", "--show-toplevel"]);
  const excludeRel = git(["rev-parse", "--git-path", "info/exclude"]);
  if (!(top && excludeRel)) {
    return;
  }
  const excludePath = resolve(ROOT, excludeRel);
  const have = (readText(excludePath) ?? "")
    .split("\n")
    .filter((_, index, all) => index < all.length - (all.at(-1) === "" ? 1 : 0));
  const add = rels
    .map((rel) => `/${relative(realLoose(top), realLoose(resolve(ROOT, rel)))}`)
    .filter((path) => !have.includes(path));
  if (add.length) {
    mkdirSync(dirname(excludePath), { recursive: true });
    writeFileSync(excludePath, `${[...have, ...add].join("\n")}\n`);
  }
}

function installClaudeSettings(fragment: Obj): void {
  const path = join(ROOT, CLAUDE_SETTINGS);
  const side = join(ROOT, ".claude", "hooks", `${SKILL}-managed.json`);
  unmergeSharedSettings(side);
  const before = readText(path);
  let existing: Json = {};
  if (before !== null) {
    try {
      existing = JSON.parse(before);
    } catch {
      die(
        `${path} is not valid JSON, so the ${SKILL} policy cannot be merged into it. Fix the file, then run \`tick setup\`.`,
      );
    }
    if (!isObj(existing)) {
      die(`${path} must hold a JSON object`);
    }
  }
  const [merged, added] = mergeClaudeSettings(
    obj(existing),
    fragment,
    exists(side) ? obj(readJson(side)) : {},
  );
  const text = `${pyDumps(merged, { indent: 2 })}\n`;
  if (text !== before) {
    mkdirSync(dirname(path), { recursive: true });
    const backup = `${path}.alphonse-backup`;
    if (before !== null && !exists(backup)) {
      writeFileSync(backup, before);
    }
    writeFileSync(path, text);
    out(`installed ${CLAUDE_SETTINGS}${before !== null ? " (merged into the existing file)" : ""}`);
  }
  mkdirSync(dirname(side), { recursive: true });
  if (!exists(side) || !same(readJson(side), added)) {
    writeFileSync(side, `${pyDumps(added, { indent: 2 })}\n`);
  }
}

/** The project's own test, lint and type commands when they are plain to see. */
function detectChecks(): Json {
  let found: Record<string, string> = {};
  const pkgPath = join(ROOT, "package.json");
  const scripts = exists(pkgPath) ? obj(obj(readJson(pkgPath))["scripts"]) : {};
  const py = readText(join(ROOT, "pyproject.toml")) ?? "";
  const test = scripts["test"];
  if (typeof test === "string" && test && !test.includes("no test specified")) {
    found["test"] = "npm test";
    if (scripts["lint"]) {
      found["lint"] = "npm run lint";
    }
    const typecheck = ["typecheck", "type-check", "types"].find((name) => scripts[name]);
    if (typecheck) {
      found["types"] = `npm run ${typecheck}`;
    }
  } else if (exists(join(ROOT, "go.mod"))) {
    found = { test: "go test ./...", lint: "go vet ./..." };
  } else if (exists(join(ROOT, "pytest.ini")) || py.includes("pytest")) {
    found["test"] = "pytest";
    if (py.includes("[tool.ruff")) {
      found["lint"] = "ruff check .";
    }
    if (py.includes("[tool.mypy")) {
      found["types"] = "mypy .";
    }
  }
  const keys = Object.keys(found);
  if (keys.length === 1 && keys[0] === "test") {
    return found["test"] ?? "";
  }
  return keys.length ? found : "";
}

/** A fresh checkout or a new script can lack the executable bit, and agents may not run chmod themselves. */
function makeScriptsExecutable(): void {
  for (const name of readdirSync(BIN)) {
    const file = join(BIN, name);
    if (!statSync(file).isFile()) {
      continue;
    }
    try {
      accessSync(file, constants.X_OK);
    } catch {
      if (readFileSync(file).subarray(0, 2).toString() === "#!") {
        chmodSync(file, statSync(file).mode | EXECUTE_BITS);
        out(`setup: made ${name} executable`);
      }
    }
  }
}

function ensureZshenvPath(home: string): void {
  if (!(process.env["SHELL"] ?? "").endsWith("zsh")) {
    return;
  }
  const zshenv = join(home, ".zshenv");
  const text = readText(zshenv) ?? "";
  if (text.includes(ZSHENV_MARK)) {
    return;
  }
  const dirs = [
    "$HOME/.local/bin",
    ...[
      ["$HOME/.cargo/bin", join(home, ".cargo", "bin")],
      ["/opt/homebrew/bin", "/opt/homebrew/bin"],
    ]
      .filter(([, path]) => path && exists(path))
      .map(([dir]) => dir),
  ];
  writeFileSync(
    zshenv,
    `${text}${!text || text.endsWith("\n") ? "" : "\n"}export PATH="${dirs.join(":")}:$PATH"  ${ZSHENV_MARK}\n`,
  );
  out(`alias: added ${dirs.join(", ")} to PATH in ${zshenv}`);
}

/** Link bin/alphonse-stop into ~/.local/bin and put that folder on PATH for every zsh shell. */
export function cmdAlias(): void {
  if (process.platform === "win32") {
    return;
  }
  const cfg = exists(CONFIG) ? obj(readJson(CONFIG)) : {};
  if (process.env["ALPHONSE_NO_SHELL_ALIAS"] === "1" || cfg["shell_alias"] === false) {
    return;
  }
  const home = process.env["HOME"] || Bun.env["HOME"] || "";
  ensureZshenvPath(home);
  const link = join(home, ".local", "bin", "alphonse-stop");
  const present = (() => {
    try {
      return lstatSync(link);
    } catch {
      return null;
    }
  })();
  if (present?.isSymbolicLink() && realLoose(link) === realLoose(STOP_SCRIPT)) {
    return;
  }
  if (present) {
    out(`alias: skipped, ${link} is not the alphonse's. Stop a board with ${STOP_SCRIPT}.`);
    return;
  }
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(STOP_SCRIPT, link);
  out(`alias: linked ${link}. Open a new terminal tab to use alphonse-stop.`);
}

export function harnessFor(given?: string): Harness {
  if (given !== undefined && !isHarness(given)) {
    die(`unknown harness '${given}', expected one of ${HARNESSES.join(", ")}`);
  }
  const cfg: unknown = exists(CONFIG) ? readJson(CONFIG) : {};
  const chosen = isObj(cfg) ? cfg["harness"] : null;
  if (chosen === null || chosen === undefined) {
    die(`set harness in config.json (${CONFIG}): one of ${HARNESSES.join(", ")}`);
  }
  if (!isHarness(chosen)) {
    die(`harness in config.json is '${txt(chosen)}', expected one of ${HARNESSES.join(", ")}`);
  }
  if (given !== undefined && given !== chosen) {
    die(`config.json says harness '${txt(chosen)}', not '${given}'`);
  }
  return chosen;
}

/** Link this skill and its browser skill into each agent's skills folder that exists. A different link or folder already there is the user's: leave it. */
export function cmdLinkSkills(): void {
  const home = process.env["HOME"] || Bun.env["HOME"] || "";
  const root = resolve(BIN, "..");
  const links = { alphonse: root, browser: join(root, "browser") };
  for (const dir of [".claude/skills", ".kiro/skills", ".config/opencode/skills"]) {
    const base = join(home, dir);
    if (!exists(base)) {
      continue;
    }
    for (const [name, target] of Object.entries(links)) {
      const link = join(base, name);
      if (lstatSync(link, { throwIfNoEntry: false })) {
        if (realLoose(link) !== realLoose(target)) {
          out(`skills: ${link} is not this skill's, left alone.`);
        }
        continue;
      }
      symlinkSync(target, link);
      out(`skills: linked ${link}`);
    }
  }
}

/** Make this project ready, whatever state it is in, and ask nothing. */
export function cmdSetup(given?: string): void {
  makeScriptsExecutable();
  if (!exists(CONFIG)) {
    const chosen = given ?? findOwner()?.harness;
    if (!isHarness(chosen)) {
      die(`could not tell which harness this is. Run \`tick setup ${HARNESSES.join("|")}\`.`);
    }
    const cfg: Obj = { harness: chosen };
    const checks = detectChecks();
    if (checks) {
      cfg["checks"] = checks;
    }
    mkdirSync(dirname(CONFIG), { recursive: true });
    writeFileSync(CONFIG, `${pyDumps(cfg, { indent: 2 })}\n`);
    out(`wrote config.json: ${pyDumps(cfg)}`);
  }
  const harness = harnessFor(given);
  // Always install: it writes only the files that differ, so stage agents follow nodes/ and the generator.
  cmdInstall(harness);
  const missing = missingSkills(pipelineSkills(ROOT));
  if (missing.length) {
    out(`warning: skills not found in ${SKILLS_DIR}: ${missing.join(", ")}`);
  }
  out(`setup: ${harness} policy ok`);
  cmdLinkSkills();
  cmdAlias();
}

/** Write what is missing and bring every generated file to the latest. */
export function cmdInstall(harness: Harness): void {
  const files = policyFiles(harness);
  const settings = files[CLAUDE_SETTINGS];
  delete files[CLAUDE_SETTINGS];
  const current = (rel: string) => readText(join(ROOT, rel));
  // An older alphonse's guard or status hook is replaced; a file of that name the alphonse never wrote is not.
  const owned = new Set(
    Object.keys(files).filter(
      (rel) =>
        /^alphonse-(guard|status)/.test(rel.split("/").pop() ?? "") &&
        LEGACY_MARKS.some((marker) => (current(rel) ?? "").includes(marker)),
    ),
  );
  const clashes = Object.entries(files)
    .filter(
      ([file, text]) =>
        exists(join(ROOT, file)) &&
        current(file) !== text &&
        !isStamped(join(ROOT, file)) &&
        !owned.has(file),
    )
    .map(([file]) => file);
  for (const rel of clashes) {
    const backup = join(ROOT, `${rel}.alphonse-backup`);
    writeFileSync(backup, current(rel) ?? "");
    out(`backed up ${rel} as ${backup.split("/").pop()}`);
  }
  if (settings !== undefined) {
    installClaudeSettings(obj(JSON.parse(settings)));
    excludeFromGit([
      CLAUDE_SETTINGS,
      `${CLAUDE_SETTINGS}.alphonse-backup`,
      `.claude/hooks/${SKILL}-managed.json`,
    ]);
  }
  excludeFromGit([
    ...Object.keys(files),
    ...clashes.map((rel) => `${rel}.alphonse-backup`),
    ".planning/",
    ".worktrees/",
  ]);
  for (const old of [
    join(ROOT, GUARD_DIR[harness], `${SKILL}-guard.py`),
    join(ROOT, ".claude", "hooks", `${SKILL}-status.py`),
  ]) {
    // the Python guard and status line an older install wrote
    if (LEGACY_MARKS.some((marker) => (readText(old) ?? "").includes(marker))) {
      unlinkSync(old);
      out(`removed ${relative(ROOT, old)}`);
    }
  }
  for (const rel of stampedOrphans(harness, files)) {
    unlinkSync(join(ROOT, rel));
    out(`removed ${rel}`);
  }
  for (const [rel, text] of Object.entries(files)) {
    if (current(rel) === text) {
      continue;
    }
    mkdirSync(dirname(join(ROOT, rel)), { recursive: true });
    writeFileSync(join(ROOT, rel), text);
    out(`installed ${rel}`);
  }
}

export function cmdPrint(harness: Harness): void {
  for (const [rel, text] of Object.entries(policyFiles(harness))) {
    process.stdout.write(`# ${rel}\n${text}`);
  }
}

export function cmdCheck(harness: Harness, quiet = false): void {
  const gaps = policyGaps(harness);
  if (gaps.length) {
    die(
      `${harness} policy does not cover: ${gaps.join(", ")}. Run \`tick install ${harness}\` or merge the rules.`,
    );
  }
  const missing = missingSkills(pipelineSkills(ROOT));
  if (missing.length) {
    die(
      `skills not found in ${SKILLS_DIR}: ${missing.join(", ")}. Restore them from the alphonse repo.`,
    );
  }
  if (!quiet) {
    out(`${harness}: policy ok`);
  }
}
