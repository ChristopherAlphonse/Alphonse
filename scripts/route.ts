#!/usr/bin/env bun
/**
 * Pick the skills for a task from the prompt, the changed files and git state.
 * Same answer in every CLI.
 *
 *   bun scripts/route.ts "review this PR"           skills for the task, files read from git
 *   bun scripts/route.ts "fix the bug" --files a.py name the files yourself
 *   bun scripts/route.ts "..." --json               machine-readable
 *   bun scripts/route.ts --check                    rules vs. the skills on disk and AGENTS.md
 *
 * Output, one line per skill:  name<TAB>path/to/SKILL.md<TAB>reason
 * No match prints nothing and exits 0. Rules and stack table: scripts/route-rules.json.
 */

import { spawnSync } from "child_process";
import { existsSync, readdirSync, readFileSync } from "fs";
import { extname, join } from "path";

const PORCELAIN_PATH_OFFSET = 3;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface StackRule {
  skill: string;
  suffixes: string[];
  names: string[];
}

interface IntentRule {
  skills: string[];
  when: string;
  git?: "dirty";
  reason: string;
}

interface NamedReviewRule {
  when: string;
  skills: string[];
  reason: string;
}

interface Rules {
  work: string;
  manual: Record<string, string>;
  stack: StackRule[];
  intent: IntentRule[];
  review: {
    trigger: string;
    unless: string;
    named: NamedReviewRule[];
    frontend: { skills: string[]; reason: string };
    default: { skills: string[]; reason: string };
  };
}

interface RouteResult {
  skill: string;
  path: string;
  reason: string;
}

// ---------------------------------------------------------------------------
// Paths — skills live in ~/.kiro/skills, rules sit next to this script
// ---------------------------------------------------------------------------

const SCRIPTS_DIR = import.meta.dir;
const RULES_PATH = join(SCRIPTS_DIR, "route-rules.json");
const SKILLS_DIR = join(process.env["HOME"] ?? "~", ".kiro", "skills");

const TS_SUFFIXES = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isTextList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");
const isSkillSet = (value: unknown): value is Fields & { skills: string[]; reason: string } =>
  isFields(value) && isTextList(value["skills"]) && typeof value["reason"] === "string";

function isStackRule(value: unknown): value is StackRule {
  return (
    isFields(value) &&
    typeof value["skill"] === "string" &&
    isTextList(value["suffixes"]) &&
    isTextList(value["names"])
  );
}

function isIntentRule(value: unknown): value is IntentRule {
  return (
    isSkillSet(value) &&
    typeof value["when"] === "string" &&
    (value["git"] === undefined || value["git"] === "dirty")
  );
}

function isNamedReviewRule(value: unknown): value is NamedReviewRule {
  return isSkillSet(value) && typeof value["when"] === "string";
}

function isRules(value: unknown): value is Rules {
  if (!isFields(value) || !isFields(value["review"]) || !isFields(value["manual"])) {
    return false;
  }
  const review = value["review"];
  return (
    typeof value["work"] === "string" &&
    Object.values(value["manual"]).every((reason) => typeof reason === "string") &&
    Array.isArray(value["stack"]) &&
    value["stack"].every(isStackRule) &&
    Array.isArray(value["intent"]) &&
    value["intent"].every(isIntentRule) &&
    typeof review["trigger"] === "string" &&
    typeof review["unless"] === "string" &&
    Array.isArray(review["named"]) &&
    review["named"].every(isNamedReviewRule) &&
    isSkillSet(review["frontend"]) &&
    isSkillSet(review["default"])
  );
}

function loadRules(): Rules {
  const parsed: unknown = JSON.parse(readFileSync(RULES_PATH, "utf8"));
  if (!isRules(parsed)) {
    throw new Error(`${RULES_PATH} does not match the rules shape`);
  }
  return parsed;
}

function stackRules(rules: Rules): Array<[string, Set<string>, Set<string>]> {
  return rules.stack.map((rule) => [rule.skill, new Set(rule.suffixes), new Set(rule.names)]);
}

function detectStack(files: string[], rules: Rules): string[] {
  const suffixes = new Set(files.map((file) => extname(file).toLowerCase()));
  const names = new Set(files.map((file) => file.split("/").at(-1) ?? file));
  return stackRules(rules)
    .filter(
      ([, sufs, ns]) =>
        [...sufs].some((suffix) => suffixes.has(suffix)) || [...ns].some((name) => names.has(name)),
    )
    .map(([skill]) => skill);
}

// ---------------------------------------------------------------------------
// Git
// ---------------------------------------------------------------------------

function git(...args: string[]): string {
  const result = spawnSync("git", args, { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : "";
}

function gitState(): [string[], boolean] {
  const candidates = ["origin/main", "main", "origin/master", "master"];
  const base =
    candidates.find((candidate) => git("rev-parse", "--verify", "-q", candidate) !== "") ?? "";
  const mb = base ? git("merge-base", "HEAD", base) : "";
  const diffFiles = mb ? git("diff", "--name-only", `${mb}..HEAD`).split("\n").filter(Boolean) : [];
  const statusLines = git("status", "--porcelain").split("\n").filter(Boolean);
  const statusFiles = statusLines.map(
    (line) => line.slice(PORCELAIN_PATH_OFFSET).split(" -> ").at(-1) ?? "",
  );
  const files = [...new Set([...diffFiles, ...statusFiles])].filter(Boolean).sort();
  return [files, statusLines.length > 0];
}

// ---------------------------------------------------------------------------
// Route
// ---------------------------------------------------------------------------

function route(text: string, files: string[], dirty: boolean, rules?: Rules): RouteResult[] {
  rules ??= loadRules();
  const lowered = text.toLowerCase();
  const picked = new Map<string, string>(); // skill -> reason (first wins)

  function add(skills: string[], reason: string): void {
    for (const skill of skills) {
      if (!picked.has(skill)) {
        picked.set(skill, reason);
      }
    }
  }

  for (const rule of rules.intent) {
    if (rule.git === "dirty" && !dirty) {
      continue;
    }
    if (new RegExp(rule.when).test(lowered)) {
      add(rule.skills, rule.reason);
    }
  }

  const stack = detectStack(files, rules);
  const intentStack = new Set(stack.filter((skill) => picked.has(skill)));
  const frontendStack = new Set(
    stackRules(rules)
      .filter(
        ([, sufs, ns]) =>
          [...sufs].some((suffix) => TS_SUFFIXES.has(suffix)) ||
          [...ns].some((name) => TS_SUFFIXES.has(extname(name).toLowerCase())),
      )
      .map(([skill]) => skill),
  );
  const otherStack = new Set(stack.filter((skill) => !frontendStack.has(skill)));

  const rv = rules.review;
  if (new RegExp(rv.trigger).test(lowered) && !new RegExp(rv.unless).test(lowered)) {
    const named = rv.named.filter((entry) => new RegExp(entry.when).test(lowered));
    if (named.length > 0) {
      for (const entry of named) {
        add(entry.skills, entry.reason);
      }
    } else {
      const tsSuffixes = new Set(
        files
          .map((file) => extname(file).toLowerCase())
          .filter((suffix) => TS_SUFFIXES.has(suffix)),
      );
      const isFrontend =
        tsSuffixes.size > 0 &&
        otherStack.size === 0 &&
        [...intentStack].every((skill) => frontendStack.has(skill));
      add(
        (isFrontend ? rv.frontend : rv.default).skills,
        (isFrontend ? rv.frontend : rv.default).reason,
      );
    }
  }

  if (picked.size > 0 || new RegExp(rules.work).test(lowered)) {
    for (const skill of stack) {
      if (intentStack.size === 0 || intentStack.has(skill)) {
        add([skill], "stack of the changed files");
      }
    }
  }

  return [...picked.entries()].map(([skill, reason]) => ({
    skill,
    path: `${skill}/SKILL.md`,
    reason,
  }));
}

// ---------------------------------------------------------------------------
// Check — validates rules against skills installed in ~/.kiro/skills
// ---------------------------------------------------------------------------

function check(rules?: Rules): number {
  rules ??= loadRules();
  const errors: string[] = [];

  const onDisk = existsSync(SKILLS_DIR)
    ? new Set(
        readdirSync(SKILLS_DIR, { withFileTypes: true })
          // Installed skills are usually symlinks into a skills checkout.
          .filter((dirent) => dirent.isDirectory() || dirent.isSymbolicLink())
          .map((dirent) => dirent.name),
      )
    : new Set<string>();

  const routed = new Set<string>();
  for (const rule of rules.intent) {
    for (const skill of rule.skills) {
      routed.add(skill);
    }
  }
  for (const entry of rules.review.named) {
    for (const skill of entry.skills) {
      routed.add(skill);
    }
  }
  for (const skill of [...rules.review.frontend.skills, ...rules.review.default.skills]) {
    routed.add(skill);
  }
  for (const [skill] of stackRules(rules)) {
    routed.add(skill);
  }
  const manual = new Set(Object.keys(rules.manual));

  for (const skill of [...routed, ...manual].sort()) {
    if (!onDisk.has(skill)) {
      errors.push(`names a skill with no entry in ~/.kiro/skills/${skill}`);
    }
  }
  for (const rule of [...rules.intent, ...rules.review.named]) {
    try {
      RegExp(rule.when); // compiling it is the whole check
    } catch (err) {
      errors.push(`bad regex ${rule.when}: ${String(err)}`);
    }
  }

  for (const error of errors) {
    process.stderr.write(`route-rules.json: ${error}\n`);
  }
  return errors.length > 0 ? 1 : 0;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const args = process.argv.slice(2);
const checkFlag = args.includes("--check");
const jsonFlag = args.includes("--json");
const filesIdx = args.indexOf("--files");
const manualFiles = filesIdx >= 0 ? args.slice(filesIdx + 1) : null;
const task = args.find((arg) => !arg.startsWith("--")) ?? "";

if (checkFlag) {
  process.exit(check());
}

const [gitFiles, dirty] = gitState();
const files = manualFiles ?? gitFiles;
const result = route(task, files, dirty);

if (jsonFlag) {
  console.log(JSON.stringify(result, null, 2));
} else {
  for (const entry of result) {
    process.stdout.write(`${entry.skill}\t${entry.path}\t${entry.reason}\n`);
  }
}
