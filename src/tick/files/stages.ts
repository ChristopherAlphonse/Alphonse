import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BASE_ORDER,
  ENGINE_STAGES,
  NODES,
  SKILLS_DIR,
  STAGE_RULES,
  loadCatalog,
  readState,
  stageRules,
} from "../../job/pipeline/pipeline.ts";
import { projectSkillsPrompt } from "../../job/pipeline/project-skills.ts";
import { type Json, type Obj, isObj, strs } from "../../lib/value.ts";
import { ROOT, SKILL, die } from "../core/env.ts";
import { projectCommandsPrompt } from "../core/policy.ts";

const AREA_TEXT: Record<string, string> = {
  planning: "files under .planning/",
  code: "the job's worktree under .worktrees/ and the job folder under .planning/alphonse/jobs/",
  notes: "your own notes in the job folder under .planning/alphonse/jobs/",
};

const PR_STAGES = new Set(["commit-push"]);
/** Whether a stage is the one that may commit and push the job's branch. No other agent may. */
export const mayCommit = (sid: string): boolean => PR_STAGES.has(sid);

/** The stages `hintParts` gives stack skills to. They are the user's own skills, so they have no path to give. */
const STACK_SKILL_STAGES = new Set(["build", "review"]);
const LOADS_BY_NAME = /\bload [a-z]/i;

const text = (value: Json | undefined): string => (typeof value === "string" ? value : "");

const node = (sid: string): Obj => NODES[sid] ?? loadCatalog()[sid] ?? {};

export const skillText = (skill: string): string =>
  skill ? readFileSync(join(SKILLS_DIR, skill, "SKILL.md"), "utf8").trim() : "";

export const areaOf = (sid: string): string => text(node(sid)["writes"]) || "notes";

export const pickModel = (table: Record<string, string>, sid: string): string =>
  strs(node(sid)["model"])
    .map((tool) => table[tool])
    .find(Boolean) ?? "";

export const EXPLORE_AGENT = `${SKILL}-explore`;
export const EXPLORE_AREA = "notes";
const RESERVED_AGENT_NAMES = new Set([`${SKILL}-guard`, EXPLORE_AGENT]);

export type Stage = { sid: string; skill: string; brief: string };

function assertNoClash(sids: string[]): void {
  const names = sids.map((stage) => `${SKILL}-${stage}`);
  const clash = names.filter(
    (name, index) => RESERVED_AGENT_NAMES.has(name) || names.indexOf(name) !== index,
  );
  if (clash.length) {
    die(`stage id would clash with a generated file: ${[...new Set(clash)].sort().join(", ")}`);
  }
}

export function pipelineStages(): Stage[] {
  const st = readState(ROOT);
  const custom = new Map(st.stages.filter(isObj).map((stage) => [text(stage["id"]), stage]));
  const out = new Map<string, Omit<Stage, "sid">>();
  for (const wf of Object.keys(BASE_ORDER)) {
    for (const sid of [...strs(st.order[wf]), ...(ENGINE_STAGES[wf] ?? [])]) {
      if (sid === "gate" || out.has(sid)) {
        continue;
      }
      const own = custom.get(sid);
      out.set(sid, {
        skill: text(own ? own["skill"] : node(sid)["skill"]),
        brief: own ? text(own["brief"]) : "",
      });
    }
  }
  assertNoClash([...out.keys()]);
  return [...out].map(([sid, { skill, brief }]) => ({ sid, skill, brief }));
}

/**
 * Whether a stage may have to load a skill by name. The CLI lists every installed skill to an agent
 * that can, so a stage that cannot need one goes without. Text that says "load <skill>" keeps the
 * tool, and so does a custom stage's brief, which may name any skill. A skill Alphonse ships is
 * given by its path instead, `{skills}/<name>/SKILL.md`, and needs no tool.
 */
export function needsSkillTool({ sid, skill, brief }: Stage): boolean {
  const { hint, on_demand: onDemand } = node(sid);
  const told = [text(hint), text(onDemand), skillText(skill)];
  return (
    brief !== "" ||
    STACK_SKILL_STAGES.has(sid) ||
    told.some((instructions) => LOADS_BY_NAME.test(instructions))
  );
}

/** The generated agent for a stage, or null for a stage no board lists, which has none. */
export const stageAgent = (sid: string): string | null =>
  pipelineStages().some((stage) => stage.sid === sid) ? `${SKILL}-${sid}` : null;

export function stagePrompt({ sid, skill, brief }: Stage, area: string): string {
  const parts = [
    STAGE_RULES,
    `You are the alphonse ${sid} stage agent. The orchestrator's message gives the job id, the job folder, the worktree and branch, and this stage's brief. Do this stage only.`,
  ];
  const projectCommands = projectCommandsPrompt();
  if (projectCommands) {
    parts.push(projectCommands);
  }
  if (brief) {
    parts.push(`Stage brief: ${brief}`);
  }
  if (skill) {
    parts.push(`Your skill, ${skill}:\n\n${skillText(skill)}\n\n`);
  }
  const rules = stageRules(sid);
  if (rules) {
    parts.push(rules);
  }
  const ownSkills = projectSkillsPrompt(ROOT, sid);
  if (ownSkills) {
    parts.push(ownSkills);
  }
  if (area === "code") {
    parts.push(
      "Before you edit a file, read the repo's own conventions and run its lint, format and test commands for that kind of file.",
    );
  }
  parts.push(
    `You may write only ${AREA_TEXT[area]}. Everything else is read-only.`,
    "To read git in the worktree, run `git -C <worktree> status`, `diff`, `log` or `show`, in a command with no `cd` in it: a command that holds both `cd` and git may be refused. Your shell may stay in the folder of your last `cd`, or go back, so give any other command its folder in the same call: `cd <worktree> && <command>`. `job` commands work from the project root and from inside the worktree.",
    mayCommit(sid)
      ? "Plain git commit, git push and git rebase are allowed on the job's own branch and no other, and you may open or update the job's PR or MR only after pr-body.md is written: copy it without its status lines to pr-body.txt in the job folder and pass that file with `gh pr create --body-file` or `glab mr create --description \"$(cat <file>)\"`, never an empty body; never git switch; never force-push or merge, and never use the network beyond a plain push and that PR or MR."
      : "You cannot change a branch: never git commit, git push, force-push, merge, or open a PR or MR, and never git branch, git rebase or git switch. The commit is the human's Commit locally click, and only a commit-push stage may push.",
    "Write only the files your stage names, each with its status line first; a stage that reports with `job status` writes no file. Then reply with one line.",
  );
  return parts.join(" ");
}
