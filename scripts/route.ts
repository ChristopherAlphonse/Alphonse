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
import { extname, join, resolve } from "path";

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

const SCRIPTS_DIR = resolve(import.meta.dir ?? join(process.cwd(), "scripts"));
const RULES_PATH = join(SCRIPTS_DIR, "route-rules.json");
const SKILLS_DIR = join(process.env["HOME"] ?? "~", ".kiro", "skills");

const TS_SUFFIXES = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

function loadRules(): Rules {
  return JSON.parse(readFileSync(RULES_PATH, "utf8")) as Rules;
}

function stackRules(rules: Rules): Array<[string, Set<string>, Set<string>]> {
  return rules.stack.map((r) => [r.skill, new Set(r.suffixes), new Set(r.names)]);
}

function detectStack(files: string[], rules: Rules): string[] {
  const suffixes = new Set(files.map((f) => extname(f).toLowerCase()));
  const names = new Set(files.map((f) => f.split("/").at(-1) ?? f));
  return stackRules(rules)
    .filter(
      ([, sufs, ns]) => [...sufs].some((s) => suffixes.has(s)) || [...ns].some((n) => names.has(n)),
    )
    .map(([skill]) => skill);
}

// ---------------------------------------------------------------------------
// Git
// ---------------------------------------------------------------------------

function git(...args: string[]): string {
  const r = spawnSync("git", args, { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "";
}

function gitState(): [string[], boolean] {
  const candidates = ["origin/main", "main", "origin/master", "master"];
  const base = candidates.find((b) => git("rev-parse", "--verify", "-q", b) !== "") ?? "";
  const mb = base ? git("merge-base", "HEAD", base) : "";
  const diffFiles = mb ? git("diff", "--name-only", `${mb}..HEAD`).split("\n").filter(Boolean) : [];
  const statusLines = git("status", "--porcelain").split("\n").filter(Boolean);
  const statusFiles = statusLines.map((l) => l.slice(3).split(" -> ").at(-1) ?? "");
  const files = [...new Set([...diffFiles, ...statusFiles])].filter(Boolean).sort();
  return [files, statusLines.length > 0];
}

// ---------------------------------------------------------------------------
// Route
// ---------------------------------------------------------------------------

function route(text: string, files: string[], dirty: boolean, rules?: Rules): RouteResult[] {
  rules ??= loadRules();
  const t = text.toLowerCase();
  const picked = new Map<string, string>(); // skill -> reason (first wins)

  function add(skills: string[], reason: string): void {
    for (const s of skills) {
      if (!picked.has(s)) {
        picked.set(s, reason);
      }
    }
  }

  for (const rule of rules.intent) {
    if (rule.git === "dirty" && !dirty) {
      continue;
    }
    if (new RegExp(rule.when).test(t)) {
      add(rule.skills, rule.reason);
    }
  }

  const stack = detectStack(files, rules);
  const intentStack = new Set(stack.filter((s) => picked.has(s)));
  const frontendStack = new Set(
    stackRules(rules)
      .filter(
        ([, sufs, ns]) =>
          [...sufs].some((s) => TS_SUFFIXES.has(s)) ||
          [...ns].some((n) => TS_SUFFIXES.has(extname(n).toLowerCase())),
      )
      .map(([skill]) => skill),
  );
  const otherStack = new Set(stack.filter((s) => !frontendStack.has(s)));

  const rv = rules.review;
  if (new RegExp(rv.trigger).test(t) && !new RegExp(rv.unless).test(t)) {
    const named = rv.named.filter((n) => new RegExp(n.when).test(t));
    if (named.length > 0) {
      for (const n of named) {
        add(n.skills, n.reason);
      }
    } else {
      const tsSuffixes = new Set(
        files.map((f) => extname(f).toLowerCase()).filter((s) => TS_SUFFIXES.has(s)),
      );
      const isFrontend =
        tsSuffixes.size > 0 &&
        otherStack.size === 0 &&
        [...intentStack].every((s) => frontendStack.has(s));
      add(
        (isFrontend ? rv.frontend : rv.default).skills,
        (isFrontend ? rv.frontend : rv.default).reason,
      );
    }
  }

  if (picked.size > 0 || new RegExp(rules.work).test(t)) {
    for (const s of stack) {
      if (intentStack.size === 0 || intentStack.has(s)) {
        add([s], "stack of the changed files");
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
          .filter((d) => d.isDirectory())
          .map((d) => d.name),
      )
    : new Set<string>();

  const routed = new Set<string>();
  for (const r of rules.intent) {
    for (const s of r.skills) {
      routed.add(s);
    }
  }
  for (const n of rules.review.named) {
    for (const s of n.skills) {
      routed.add(s);
    }
  }
  for (const s of [...rules.review.frontend.skills, ...rules.review.default.skills]) {
    routed.add(s);
  }
  for (const [skill] of stackRules(rules)) {
    routed.add(skill);
  }
  const manual = new Set(Object.keys(rules.manual));

  for (const s of [...routed, ...manual].sort()) {
    if (!onDisk.has(s)) {
      errors.push(`names a skill with no entry in ~/.kiro/skills/${s}`);
    }
  }
  for (const rule of [...rules.intent, ...rules.review.named]) {
    try {
      new RegExp(rule.when);
    } catch (e) {
      errors.push(`bad regex ${rule.when}: ${e}`);
    }
  }

  for (const e of errors) {
    process.stderr.write(`route-rules.json: ${e}\n`);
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
const task = args.find((a) => !a.startsWith("--")) ?? "";

if (checkFlag) {
  process.exit(check());
}

const [gitFiles, dirty] = gitState();
const files = manualFiles ?? gitFiles;
const result = route(task, files, dirty);

if (jsonFlag) {
  console.log(JSON.stringify(result, null, 2));
} else {
  for (const r of result) {
    process.stdout.write(`${r.skill}\t${r.path}\t${r.reason}\n`);
  }
}
