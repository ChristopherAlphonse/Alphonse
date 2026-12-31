import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { SKILLS_DIR, missingSkills, pipelineSkills } from "../../job/pipeline/pipeline.ts";
import { projectSkillProblems } from "../../job/pipeline/project-skills.ts";
import { obj } from "../../lib/value.ts";
import { CLAUDE_SETTINGS, type Harness, ROOT, SKILL, die } from "../core/env.ts";
import { GUARD_DIR } from "../files/guard.ts";
import { policyFiles } from "../files/policy-files.ts";
import { type Files, withoutNotice } from "../files/shared.ts";
import { isStamped, stampedOrphans } from "../files/stamped.ts";
import { policyGaps } from "../core/gaps.ts";
import { installClaudeSettings } from "./claude-settings.ts";
import { out, readText } from "./fs-util.ts";
import { realProbe } from "./doctor.ts";
import { excludeFromGit } from "./git-exclude.ts";
import { applyKiroMemory, configuredKiroMemory } from "./kiro-memory.ts";

const LEGACY_MARKS = [`the ${SKILL} policy`, '"no_write"', `project's ${SKILL} jobs`]; // text only a file we wrote holds
const OWN_GENERATED = /^alphonse-(guard|status)/;

const current = (rel: string) => readText(join(ROOT, rel));
const hasLegacyMark = (text: string | null): boolean =>
  LEGACY_MARKS.some((marker) => (text ?? "").includes(marker));

function findClashes(files: Files): string[] {
  // An older alphonse's guard or status hook is replaced; a file of that name the alphonse never wrote is not.
  const owned = new Set(
    Object.keys(files).filter(
      (rel) => OWN_GENERATED.test(basename(rel)) && hasLegacyMark(current(rel)),
    ),
  );
  const isUsersOwnEdit = ([file, text]: [string, string]) =>
    existsSync(join(ROOT, file)) &&
    withoutNotice(current(file) ?? "") !== withoutNotice(text) &&
    !isStamped(join(ROOT, file)) &&
    !owned.has(file);
  return Object.entries(files)
    .filter(isUsersOwnEdit)
    .map(([file]) => file);
}

function backUp(rels: string[]): void {
  for (const rel of rels) {
    const backup = join(ROOT, `${rel}.alphonse-backup`);
    writeFileSync(backup, current(rel) ?? "");
    out(`backed up ${rel} as ${basename(backup)}`);
  }
}

function removeLegacyScripts(harness: Harness): void {
  for (const old of [
    join(ROOT, GUARD_DIR[harness], `${SKILL}-guard.py`),
    join(ROOT, ".claude", "hooks", `${SKILL}-status.py`),
  ]) {
    if (hasLegacyMark(readText(old))) {
      unlinkSync(old);
      out(`removed ${relative(ROOT, old)}`);
    }
  }
}

function writeChanged(files: Files): void {
  for (const [rel, text] of Object.entries(files)) {
    if (current(rel) === text) {
      continue;
    }
    mkdirSync(dirname(join(ROOT, rel)), { recursive: true });
    writeFileSync(join(ROOT, rel), text);
    out(`installed ${rel}`);
  }
}

export function cmdInstall(harness: Harness): void {
  const files = policyFiles(harness);
  const settings = files[CLAUDE_SETTINGS];
  delete files[CLAUDE_SETTINGS];
  const clashes = findClashes(files);
  backUp(clashes);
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
  removeLegacyScripts(harness);
  for (const rel of stampedOrphans(harness, files)) {
    unlinkSync(join(ROOT, rel));
    out(`removed ${rel}`);
  }
  writeChanged(files);
  const memory = harness === "kiro" ? configuredKiroMemory() : null;
  if (memory) {
    applyKiroMemory(memory, realProbe);
  }
}

export function cmdPrint(harness: Harness): void {
  for (const [rel, text] of Object.entries(policyFiles(harness))) {
    process.stdout.write(`# ${rel}\n${text}`);
  }
}

/**
 * Confirms the harness policy covers every rule and every pipeline skill is installed.
 *
 * @throws Refused naming the gaps or the missing skills.
 */
export function assertPolicyReady(harness: Harness): void {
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
  const problems = projectSkillProblems(ROOT);
  if (problems.length) {
    die(problems.join("; "));
  }
}

export function cmdCheck(harness: Harness): void {
  assertPolicyReady(harness);
  out(`${harness}: policy ok`);
}
