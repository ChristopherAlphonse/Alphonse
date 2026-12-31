import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { STAGE_RULES } from "../../job/pipeline/pipeline.ts";
import { obj, txt } from "../../lib/value.ts";
import { BIN } from "../core/env.ts";
import { opencodeStageAgents, stageFiles } from ".././files/agents.ts";
import { guardRules } from ".././files/guard.ts";
import { WRITE_AREAS } from "../core/policy.ts";
import { stagePrompt } from ".././run/prompt.ts";
import { answer, inRoot, makeRoot, removeRoot, src, tick, writeConfig } from "./fixture.ts";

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
  ["audit-access", "references/access.md"],
  ["audit-payments", "references/payments.md"],
  ["audit-input", "references/input.md"],
  ["audit-infra", "references/infrastructure.md"],
  ["audit-ai-files", "references/ai-and-files.md"],
  ["audit-logic", "references/logic.md"],
  ["audit-hardening", "references/hardening.md"],
  ["threat-map", "[entry] <path> -> <lane>"],
  ["trace-flows", "Never open an audit-*.md file"],
  ["challenge", "Assume each ruling is wrong"],
  ["follow-up", "CLOSED means you read what makes it harmless"],
  ["disprove", "add no findings of your own"],
  ["investigate", "There is no third ruling"],
  ["investigate", "never ask a second time"],
  ["attack-test", "Never contact a live service"],
  ["audit-report", "audit-check"],
  ["audit-report", "## OWASP Top 10 2025"],
];
const SHARED = ["Tenant isolation", "not applicable: <reason>", "fabricated tenant fixtures"];

const kiro = Object.fromEntries(
  Object.entries(stageFiles("kiro"))
    .filter(([p]) => p.startsWith(".kiro/agents/"))
    .map(([p, t]) => [p.replace(/^.*alphonse-|\.json$/g, ""), String(JSON.parse(t).prompt)]),
);
const claude = Object.fromEntries(
  Object.entries(stageFiles("claude")).map(([p, t]) => [p.replace(/^.*alphonse-|\.md$/g, ""), t]),
);
const opencode = Object.fromEntries(
  Object.entries(opencodeStageAgents()).map(([n, a]) => [
    n.replace(/^alphonse-/, ""),
    txt(obj(a)["system"]),
  ]),
);
const stagesOnly = (byName: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(byName).filter(([name]) => name !== "explore"));
const prompts: Record<string, Record<string, string>> = {
  claude: stagesOnly(claude),
  kiro: stagesOnly(kiro),
  opencode: stagesOnly(opencode),
};

test("every CLI's stage agents and the TICK loop brief open with the shared rules", () => {
  for (const [cli, byStage] of Object.entries(prompts)) {
    for (const [sid, p] of Object.entries(byStage)) {
      expect(`${cli} ${sid} ${p.includes(STAGE_RULES)}`).toBe(`${cli} ${sid} true`);
    }
  }
  const brief = stagePrompt("fx-1", "build", "x");
  for (const phrase of SHARED) {
    expect(brief).toContain(phrase);
  }
});

test("each rule moved out of SKILL.md reaches its stage on every CLI and in the TICK loop brief", () => {
  for (const [sid, phrase] of MOVED) {
    for (const [cli, byStage] of Object.entries(prompts)) {
      expect(`${cli} ${sid}: ${byStage[sid]?.includes(phrase)}`).toBe(`${cli} ${sid}: true`);
    }
    expect(stagePrompt("fx-1", sid, "x")).toContain(phrase);
  }
});

test("the build agent's progress command passes the guard on every CLI", () => {
  const cmd = /`(\S+\/bin\/job) progress <id> <done> <total>`/.exec(claude["build"] ?? "")?.[1];
  expect(cmd).toBeTruthy();
  const dir = mkdtempSync(join(tmpdir(), "stage-rules-"));
  for (const harness of ["claude", "opencode", "kiro"] as const) {
    const rules = join(dir, `${harness}.json`);
    writeFileSync(rules, guardRules(harness, WRITE_AREAS["code"] ?? []));
    const event = {
      tool_name: "Bash",
      tool_input: { command: `${cmd} progress fx-1 1 3` },
      cwd: dir,
    };
    const run = Bun.spawnSync(["bun", join(BIN, "guard.ts"), rules], {
      stdin: new TextEncoder().encode(JSON.stringify(event)),
    });
    expect(`${harness} ${run.exitCode} ${run.stderr.toString()}`).toBe(`${harness} 0 `);
  }
});

test("a loop pass gets the project's commands from its agent, or from its prompt when it has none", () => {
  const root = makeRoot();
  writeConfig(root, { harness: "claude", checks: "make ci" });
  try {
    const run = inRoot(
      root,
      `import { stagePrompt } from ${src("tick/run/prompt.ts")};
       const has = (rules) => stagePrompt("fx-1", "build", "x", "", rules).includes("This project also allows");
       console.log(JSON.stringify([has("prompt"), has("agent")]));`,
    );
    expect(answer(run)).toEqual([true, false]);
  } finally {
    removeRoot(root);
  }
});

test("the commands a project allows reach its stage prompts on every CLI", () => {
  for (const harness of ["claude", "opencode", "kiro"]) {
    const root = makeRoot();
    writeConfig(root, { harness, allow: ["dotnet restore *"], checks: "make ci" });
    try {
      expect(tick(root, ["print", harness]).out, harness).toContain(
        "This project also allows these commands, where * matches anything: `dotnet restore *`, `make ci`.",
      );
    } finally {
      removeRoot(root);
    }
  }
});
