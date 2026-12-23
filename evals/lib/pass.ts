import { HARNESSES } from "../../src/tick/core/env.ts";
import { hintParts } from "../../src/job/logic/hint.ts";
import { loadJob, saveJob } from "../../src/job/state.ts";
import { runAgent } from "../../src/tick/run/agent.ts";
import { stagePrompt } from "../../src/tick/run/prompt.ts";

const [, , harnessArg = "", jobId = "", stage = ""] = process.argv;
const harness = HARNESSES.find((each) => each === harnessArg);
if (!harness || !jobId || !stage) {
  console.error("usage: pass.ts <claude|opencode|kiro> <job> <stage>");
  process.exit(1);
}

// The fixture job skips the human approvals before this stage; `job status` checks the saved stage.
const job = { ...loadJob(jobId), stage };
saveJob(job);
const hint = hintParts(job);
const code = await runAgent(harness, stagePrompt(job.id, stage, hint.stage, hint.job), {
  source: "eval",
  job: job.id,
  stage,
});
process.exit(code);
