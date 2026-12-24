import { STAGE_RULES, stageRules } from "../../job/pipeline/pipeline.ts";
import { projectSkillsPrompt } from "../../job/pipeline/project-skills.ts";
import { ROOT } from "../core/env.ts";
import { projectCommandsPrompt } from "../core/policy.ts";
import { EXPLORE_AGENT } from "../files/stages.ts";

// Fixed text first, then the stage, then the job: a provider's prompt cache can reuse everything before the job part.
export function stagePrompt(id: string, stage: string, hint: string, jobHint = ""): string {
  return [
    "Write only the files your stage names in the job folder, each with its STATUS line first; a stage that reports with `job status` writes no file.",
    "Do not move the job, approve it, or use the board: the runner moves it after you finish.",
    `When you need the answer to a question that means reading many files, such as where something is used or how a flow works, hand it to the ${EXPLORE_AGENT} agent and keep its answer instead of reading the files yourself. Read a file yourself when you will edit it or quote it.`,
    STAGE_RULES,
    projectCommandsPrompt(),
    `Stage ${stage}: ${hint}`,
    stageRules(stage),
    projectSkillsPrompt(ROOT, stage),
    jobHint.trim() ? `For this job: ${jobHint.replace(/^\s*\|\s*/, "")}` : "",
    `Alphonse job ${id}.`,
  ]
    .filter(Boolean)
    .join(" ");
}
