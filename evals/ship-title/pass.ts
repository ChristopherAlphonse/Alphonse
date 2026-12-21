import { HARNESSES, type Harness } from "../../src/tick/core/env.ts";
import { hintParts } from "../../src/job/logic/hint.ts";
import { loadJob } from "../../src/job/state.ts";
import { runAgent } from "../../src/tick/run/agent.ts";
import { stagePrompt } from "../../src/tick/run/prompt.ts";

const [, , harnessArg = "", jobId = ""] = process.argv;
const harness = HARNESSES.find((each) => each === harnessArg);
if (!harness || !jobId) {
  console.error("usage: pass.ts <claude|opencode|kiro> <job>");
  process.exit(1);
}

const job = loadJob(jobId);
const hint = hintParts({ ...job, stage: "ship" });
const code = await runAgent(
  harness satisfies Harness,
  stagePrompt(job.id, "ship", hint.stage, hint.job),
  {
    source: "eval",
    job: job.id,
    stage: "ship",
  },
);
process.exit(code);
