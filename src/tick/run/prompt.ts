import { STAGE_RULES, stageRules } from "../../job/pipeline/pipeline.ts";

/**
 * The brief for one stage. The runner, not the agent, moves the job afterwards.
 * Fixed text first, then the stage, then the job: a provider's prompt cache can reuse the shared start.
 */
export function stagePrompt(id: string, stage: string, hint: string): string {
  return [
    "Write the stage's files in the job folder with the STATUS line first.",
    "Do not move the job, approve it, or use the board: the runner moves it after you finish.",
    STAGE_RULES,
    `Stage ${stage}: ${hint}`,
    stageRules(stage),
    `Alphonse job ${id}.`,
  ]
    .filter(Boolean)
    .join(" ");
}
