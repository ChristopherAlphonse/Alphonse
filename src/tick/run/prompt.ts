import { STAGE_RULES, stageRules } from "../../job/pipeline/pipeline.ts";

// Fixed text first, then the stage, then the job: a provider's prompt cache can reuse everything before the job part.
export function stagePrompt(id: string, stage: string, hint: string, jobHint = ""): string {
  return [
    "Write only the files your stage names in the job folder, each with its STATUS line first; a stage that reports with `job status` writes no file.",
    "Do not move the job, approve it, or use the board: the runner moves it after you finish.",
    STAGE_RULES,
    `Stage ${stage}: ${hint}`,
    stageRules(stage),
    jobHint.trim() ? `For this job: ${jobHint.replace(/^\s*\|\s*/, "")}` : "",
    `Alphonse job ${id}.`,
  ]
    .filter(Boolean)
    .join(" ");
}
