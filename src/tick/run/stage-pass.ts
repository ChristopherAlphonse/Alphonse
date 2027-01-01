import { kiroModelList } from "../../board/engines/models.ts";
import { type Harness } from "../core/env.ts";
import { TIER_MODELS } from "../files/agents.ts";
import { pickModel, stageAgent } from "../files/stages.ts";
import { type RunAs, runAgent } from "./agent.ts";
import { customStageCommand, isCustomArgv } from "./argv.ts";
import { stagePrompt } from "./prompt.ts";

const KIRO_DEFAULT_MODEL = "auto";
const NO_STAGE = "";

export type StagePass = {
  source: string;
  id: string;
  stage: string;
  hint: string;
  jobHint: string;
  /** A model tier to run at instead of the stage's own. */
  tier?: string | undefined;
};

/** The tier a pass really runs at: `raised` when the CLI has a model for it, else the stage's own. */
function passTier(harness: Harness, stage: string, raised = ""): string {
  const tiers = Object.fromEntries(Object.keys(TIER_MODELS[harness]).map((tier) => [tier, tier]));
  return tiers[raised] ?? pickModel(tiers, stage);
}

/**
 * The model a pass must name itself: the one for `tier` when the pass is moved to another tier, or
 * null to keep the agent's own. OpenCode has no tiers, so it always keeps its own. A Kiro agent whose pinned model the account lacks can fail its
 * first prompt, so such a pass runs on Kiro's own default instead.
 */
export function modelOverride(
  harness: Harness,
  stage: string,
  offered: string[],
  tier = "",
): string | null {
  const raised = TIER_MODELS[harness][tier] ?? null;
  const wanted = TIER_MODELS[harness][passTier(harness, stage, tier)] ?? "";
  const isMissing =
    harness === "kiro" && wanted !== "" && offered.length > 0 && !offered.includes(wanted);
  return isMissing ? KIRO_DEFAULT_MODEL : raised;
}

const offeredModels = (harness: Harness): string[] => (harness === "kiro" ? kiroModelList() : []);

/**
 * What a pass that belongs to no stage runs as at `tier`, on the CLI's default agent. Empty when the
 * model is not Alphonse's to pick: under a `stage_command`, and on OpenCode, which has no tiers.
 */
export function runAsTier(harness: Harness, tier: string): RunAs {
  if (isCustomArgv(customStageCommand())) {
    return {};
  }
  const model = modelOverride(harness, NO_STAGE, offeredModels(harness), tier);
  return model ? { model, tier } : {};
}

function runAs(harness: Harness, stage: string, tier?: string): RunAs {
  const agent = isCustomArgv(customStageCommand()) ? null : stageAgent(stage);
  if (!agent) {
    return {};
  }
  const model = modelOverride(harness, stage, offeredModels(harness), tier);
  return { agent, tier: passTier(harness, stage, tier), ...(model && { model }) };
}

/**
 * Runs one stage of a job as its generated stage agent, so it gets that agent's model, skill and
 * write area. A `stage_command`, or a stage with no agent, runs as the CLI's default agent and gets
 * the stage rules in its prompt instead. Returns the CLI's exit code.
 */
export function runStagePass(
  harness: Harness,
  { source, id, stage, hint, jobHint, tier }: StagePass,
  signal?: AbortSignal,
): Promise<number> {
  const options = runAs(harness, stage, tier);
  const prompt = stagePrompt(id, stage, hint, jobHint, options.agent ? "agent" : "prompt");
  return runAgent(harness, prompt, { source, job: id, stage }, signal, options);
}
