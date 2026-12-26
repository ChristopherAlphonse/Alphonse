import { kiroModelList } from "../../board/engines/models.ts";
import { type Harness } from "../core/env.ts";
import { KIRO_TIER } from "../files/agents.ts";
import { pickModel, stageAgent } from "../files/stages.ts";
import { runAgent } from "./agent.ts";
import { type PassOptions, customStageCommand, isCustomArgv } from "./argv.ts";
import { stagePrompt } from "./prompt.ts";

const KIRO_DEFAULT_MODEL = "auto";

export type StagePass = {
  source: string;
  id: string;
  stage: string;
  hint: string;
  jobHint: string;
};

/**
 * The model a pass must name itself. A Kiro agent whose pinned model the account lacks can fail its
 * first prompt, so such a pass runs on Kiro's own default instead.
 */
export function modelOverride(harness: Harness, stage: string, offered: string[]): string | null {
  const pinned = harness === "kiro" ? pickModel(KIRO_TIER, stage) : "";
  const isMissing = pinned !== "" && offered.length > 0 && !offered.includes(pinned);
  return isMissing ? KIRO_DEFAULT_MODEL : null;
}

function runAs(harness: Harness, stage: string): Pick<PassOptions, "agent" | "model"> {
  const agent = isCustomArgv(customStageCommand()) ? null : stageAgent(stage);
  if (!agent) {
    return {};
  }
  const model = modelOverride(harness, stage, harness === "kiro" ? kiroModelList() : []);
  return { agent, ...(model && { model }) };
}

/**
 * Runs one stage of a job as its generated stage agent, so it gets that agent's model, skill and
 * write area. A `stage_command`, or a stage with no agent, runs as the CLI's default agent and gets
 * the stage rules in its prompt instead. Returns the CLI's exit code.
 */
export function runStagePass(
  harness: Harness,
  { source, id, stage, hint, jobHint }: StagePass,
  signal?: AbortSignal,
): Promise<number> {
  const options = runAs(harness, stage);
  const prompt = stagePrompt(id, stage, hint, jobHint, options.agent ? "agent" : "prompt");
  return runAgent(harness, prompt, { source, job: id, stage }, signal, options);
}
