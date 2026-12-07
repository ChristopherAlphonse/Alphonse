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
import {
  NODES,
  SKILLS_DIR,
  adoptSkillsDir,
  loadCatalog,
  missingSkills,
  pipelineSkills,
} from "../job/pipeline.ts";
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

const out = (s: string) => process.stdout.write(`${s}\n`);
const exists = (p: string) => existsSync(p);
const readText = (p: string): string | null => {
  try {
    return readFileSync(p, "utf8");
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
  ].some((m) => text.includes(m));
const hookIsOurs = (h: Json): boolean =>
  arr(obj(h)["hooks"]).some((x) => isAlphonseCommand(obj(x)["command"]));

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
    const keep = had.filter((r) => !managedKind.includes(r) || mine.includes(r));
    added[kind] = mine.filter((r) => !had.includes(r) || managedKind.includes(r));
    perms[kind] = [...keep, ...mine.filter((r) => !keep.includes(r))];
  }
  result["permissions"] = perms;
  const hooks: Obj = { ...obj(result["hooks"]) };
  const ourHooks = obj(ours["hooks"]);
  for (const event of uniq([
    ...Object.keys(ourHooks),
    ...Object.keys(hooks).filter((e) => Array.isArray(hooks[e])),
  ])) {
    const foreign = arr(hooks[event]).filter((h) => !hookIsOurs(h));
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
  const r = Bun.spawnSync(["git", ...args], { cwd: ROOT });
  return r.exitCode === EXIT.ok ? r.stdout.toString().trim() : "";
}

const realLoose = (p: string): string => {
  try {
    return realpathSync(p);
  } catch {
    return join(realLoose(dirname(p)), p.slice(dirname(p).length + 1));
  }
};

/** Keep generated files out of `git status` through .git/info/exclude, never the project's own .gitignore. */
function excludeFromGit(rels: string[]): void {
  const top = git(["rev-parse", "--show-toplevel"]);
  const rel = git(["rev-parse", "--git-path", "info/exclude"]);
  if (!(top && rel)) {
    return;
  }
  const path = resolve(ROOT, rel);
  const have = (readText(path) ?? "")
    .split("\n")
    .filter((_, i, a) => i < a.length - (a.at(-1) === "" ? 1 : 0));
  const add = rels
    .map((r) => `/${relative(realLoose(top), realLoose(resolve(ROOT, r)))}`)
    .filter((p) => !have.includes(p));
  if (add.length) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${[...have, ...add].join("\n")}\n`);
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
    const typecheck = ["typecheck", "type-check", "types"].find((s) => scripts[s]);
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
  return keys.length === 1 && keys[0] === "test" ? (found["test"] ?? "") : keys.length ? found : "";
}

/** A fresh checkout or a new script can lack the executable bit, and agents may not run chmod themselves. */
function makeScriptsExecutable(): void {
  for (const name of readdirSync(BIN)) {
    const f = join(BIN, name);
    if (!statSync(f).isFile()) {
      continue;
    }
    try {
      accessSync(f, constants.X_OK);
    } catch {
      if (readFileSync(f).subarray(0, 2).toString() === "#!") {
        chmodSync(f, statSync(f).mode | 0o111);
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
      .filter(([, p]) => p && exists(p))
      .map(([d]) => d),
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

/** When the node skills are missing, look in the repo's sibling folders; if exactly one holds them all, remember it in config. */
function findSkillsDir(): void {
  const names = [...Object.values(NODES), ...Object.values(loadCatalog())]
    .map((n) => txt(obj(n)["skill"]))
    .filter(Boolean);
  if (!missingSkills(names).length || process.env["ALPHONSE_SKILLS"]) {
    return;
  }
  const parent = dirname(ROOT);
  const found = readdirSync(parent)
    .map((d) => join(parent, d))
    .filter((d) => statSync(d).isDirectory() && !missingSkills(names, d).length);
  const [only] = found;
  if (found.length !== 1 || !only) {
    return;
  }
  const cfg = exists(CONFIG) ? obj(readJson(CONFIG)) : {};
  cfg["skills_dir"] = relative(ROOT, only);
  writeFileSync(CONFIG, `${pyDumps(cfg, { indent: 2 })}\n`);
  adoptSkillsDir(only);
  out(`skills found in ${only}; wrote skills_dir to config.json`);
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
  findSkillsDir();
  const harness = harnessFor(given);
  // Always install: it writes only the files that differ, so stage agents follow nodes/ and the generator.
  cmdInstall(harness);
  const missing = missingSkills(pipelineSkills(ROOT));
  if (missing.length) {
    out(`warning: skills not found in ${SKILLS_DIR}: ${missing.join(", ")}`);
  }
  out(`setup: ${harness} policy ok`);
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
        LEGACY_MARKS.some((m) => (current(rel) ?? "").includes(m)),
    ),
  );
  const clashes = Object.entries(files)
    .filter(
      ([f, text]) =>
        exists(join(ROOT, f)) && current(f) !== text && !isStamped(join(ROOT, f)) && !owned.has(f),
    )
    .map(([f]) => f);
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
    if (LEGACY_MARKS.some((m) => (readText(old) ?? "").includes(m))) {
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
      `skills not found in ${SKILLS_DIR}: ${missing.join(", ")}. Copy their folders there or set ALPHONSE_SKILLS.`,
    );
  }
  if (!quiet) {
    out(`${harness}: policy ok`);
  }
}
