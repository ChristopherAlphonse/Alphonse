import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STAGE_RULES } from "../../job/pipeline/pipeline.ts";
import { BIN } from "../core/env.ts";
import { stageFiles } from ".././files/agents.ts";
import { guardRules } from ".././files/guard.ts";
import { WRITE_AREAS } from "../core/policy.ts";
import { stagePrompt } from ".././run/prompt.ts";

// Rules that moved out of SKILL.md into stage prompts. Dropping one from nodes/ fails here, not silently in a job.
const MOVED: [string, string][] = [
  ["spec", "## Enterprise checklist"],
  ["spec", "Done means: <the whole end state"],
  ["spec", "Out of scope: <what this job will not do>"],
  ["build-review", "delivers all of spec.md's `Done means:` line"],
  ["build", "lessons.md"],
  ["build", "progress <id> <done> <total>"],
  ["build-review", "a new finding cannot send the work back"],
  ["ship", "Write no commit.md"],
  ["ship", "GH013"],
  ["scope", "Boundary map"],
  ["scope", "oldest supported release"],
  ["review", "UNCHECKED"],
  ["review", "[ASSUMPTION]"],
  ["review", "git diff --quiet HEAD"],
  ["review", "Never post."],
  ["review", "scratch/<role>/"],
  ["verify", "MISREAD"],
  ["report", "BLOCKERS: <n>"],
  ["report", "comments.md"],
  ["prove", "blocked.md"],
];
const SHARED = ["Tenant isolation", "not applicable: <reason>", "fabricated tenant fixtures"];

const prompts: Record<string, string> = Object.fromEntries(
  Object.entries(stageFiles())
    .filter(([p]) => p.startsWith(".kiro/agents/") && !p.endsWith("-explore.json"))
    .map(([p, t]) => [p.replace(/^.*alphonse-|\.json$/g, ""), String(JSON.parse(t).prompt)]),
);

test("every kiro stage agent and the TICK loop brief open with the shared rules", () => {
  for (const [sid, p] of Object.entries(prompts)) {
    expect(`${sid} ${p.includes(STAGE_RULES)}`).toBe(`${sid} true`);
  }
  const brief = stagePrompt("fx-1", "build", "x");
  for (const phrase of SHARED) {
    expect(brief).toContain(phrase);
  }
});

test("each rule moved out of SKILL.md reaches its kiro stage agent and the TICK loop brief", () => {
  for (const [sid, phrase] of MOVED) {
    expect(`${sid}: ${prompts[sid]?.includes(phrase)}`).toBe(`${sid}: true`);
    expect(stagePrompt("fx-1", sid, "x")).toContain(phrase);
  }
});

test("the build agent's progress command passes the guard", () => {
  const cmd = /`(\S+\/bin\/job) progress <id> <done> <total>`/.exec(prompts["build"] ?? "")?.[1];
  expect(cmd).toBeTruthy();
  const dir = mkdtempSync(join(tmpdir(), "stage-rules-"));
  const rules = join(dir, "kiro.json");
  writeFileSync(rules, guardRules(WRITE_AREAS["code"] ?? []));
  const event = {
    tool_name: "execute_bash",
    tool_input: { command: `${cmd} progress fx-1 1 3` },
    cwd: dir,
  };
  const run = Bun.spawnSync(["bun", join(BIN, "guard.ts"), rules], {
    stdin: new TextEncoder().encode(JSON.stringify(event)),
  });
  expect(`${run.exitCode} ${run.stderr.toString()}`).toBe("0 ");
});
