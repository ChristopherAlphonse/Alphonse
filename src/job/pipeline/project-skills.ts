import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../../lib/config.ts";
import { need } from "../../lib/errors.ts";
import { isObj, strs } from "../../lib/value.ts";
import { BASE_ORDER, ENGINE_STAGES, SKILL_NAME, readState } from "./pipeline.ts";

/** Where a project's own skills are looked up, first match wins. The same list on every CLI. */
const PROJECT_SKILL_FOLDERS = [
  ".planning/alphonse/skills",
  ".claude/skills",
  ".opencode/skills",
  ".kiro/skills",
  ".agents/skills",
];
const SAME_SKILLS_AS: Record<string, string> = { repair: "build" };
const DESCRIPTION_CHARS = 160;
const FRONT_MATTER = /^---\n(?<head>[\s\S]*?)\n---/;
const DESCRIPTION = /^description:[ \t]*(?<first>.*)(?<rest>(?:\n[ \t]+.*)*)/m;
const BLOCK_MARK = /^[>|][+-]?$/;

export type ProjectSkill = { name: string; path: string; description: string };

function stageSkills(root: string): Record<string, string[]> {
  const raw = loadConfig(join(root, ".planning", "alphonse"))["stage_skills"];
  if (raw === undefined) {
    return {};
  }
  const isValid =
    isObj(raw) &&
    Object.values(raw).every(
      (names) => Array.isArray(names) && names.every((name) => typeof name === "string"),
    );
  need(isValid, 'stage_skills must map a stage to skill names, like {"build": ["api-rules"]}');
  return Object.fromEntries(Object.entries(raw).map(([sid, names]) => [sid, strs(names)]));
}

/** The one-line summary from a SKILL.md's front matter, shortened, or "" when it has none. */
export function skillDescription(text: string): string {
  const head = FRONT_MATTER.exec(text.replaceAll("\r\n", "\n"))?.groups?.["head"] ?? "";
  const { first = "", rest = "" } = DESCRIPTION.exec(head)?.groups ?? {};
  const words = `${BLOCK_MARK.test(first.trim()) ? "" : first} ${rest}`;
  const line = words
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2");
  return line.length > DESCRIPTION_CHARS ? `${line.slice(0, DESCRIPTION_CHARS).trimEnd()}…` : line;
}

const findSkill = (root: string, name: string): string | undefined =>
  SKILL_NAME.test(name)
    ? PROJECT_SKILL_FOLDERS.map((folder) => `${folder}/${name}/SKILL.md`).find((path) =>
        existsSync(join(root, path)),
      )
    : undefined;

/**
 * The skills `stage_skills` in config.json attaches to a stage, leaving out any that do not exist.
 * Repair changes the same code as build, so it uses build's unless it has its own.
 */
export function projectSkills(root: string, sid: string): ProjectSkill[] {
  const skills = stageSkills(root);
  const names = skills[sid] ?? skills[SAME_SKILLS_AS[sid] ?? ""] ?? [];
  return names.flatMap((name) => {
    const path = findSkill(root, name);
    return path
      ? [{ name, path, description: skillDescription(readFileSync(join(root, path), "utf8")) }]
      : [];
  });
}

/** Every `stage_skills` entry that names an unknown stage or a skill the project does not have. */
export function projectSkillProblems(root: string): string[] {
  const { order } = readState(root);
  const stages = new Set(
    Object.keys(BASE_ORDER).flatMap((wf) => [...strs(order[wf]), ...(ENGINE_STAGES[wf] ?? [])]),
  );
  return Object.entries(stageSkills(root)).flatMap(([sid, names]) => [
    ...(stages.has(sid) ? [] : [`stage_skills: ${sid} is not a stage in this project's pipeline`]),
    ...names
      .filter((name) => !findSkill(root, name))
      .map(
        (name) =>
          `stage_skills: no skill named '${name}' for ${sid} (looked for ${name}/SKILL.md in ${PROJECT_SKILL_FOLDERS.join(", ")})`,
      ),
  ]);
}

/**
 * What a stage is told about its project skills: names, summaries and paths, never the full text,
 * so a skill costs context only in the pass that needs it. "" when the stage has none.
 */
export function projectSkillsPrompt(root: string, sid: string): string {
  const skills = projectSkills(root, sid);
  if (!skills.length) {
    return "";
  }
  const list = skills
    .map(
      ({ name, path, description }) => `${name} (${path})${description ? `: ${description}` : ""}`,
    )
    .join("; ");
  return `Project skills for this stage: before you work, read each file below that fits the files you touch and follow it. Where one conflicts with these stage rules, these rules win. ${list}`;
}
