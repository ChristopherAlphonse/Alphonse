import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  answer,
  inRoot,
  jobCli,
  makeRoot,
  removeRoot,
  src,
  writeConfig,
} from "../../tick/test/fixture.ts";

const ID = "sb-1";
const FINDING = "src/a.ts:1 the total ignores tax";
let root = "";

const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { cwd: root });
const jobDir = () => join(root, ".planning", "alphonse", "jobs", ID);
const state = () => JSON.parse(readFileSync(join(jobDir(), "job.json"), "utf8"));
const lessons = () => readFileSync(join(jobDir(), "lessons.md"), "utf8");
const stage = (id: string, workflow: string) => ({ id, workflow, label: "QA", brief: "Look" });

function setPipeline(order: Record<string, string[]>, stages: object[]): void {
  writeFileSync(
    join(root, ".planning", "alphonse", "pipeline.json"),
    JSON.stringify({ order, stages }),
  );
}

function job(...args: string[]) {
  const result = jobCli(root, args);
  expect(`${args.join(" ")}: ${result.code} ${result.err}`).toBe(`${args.join(" ")}: 0 `);
  return result.out;
}

function approve(): void {
  writeFileSync(join(jobDir(), "spec.md"), "STATUS: READY\n\nspec\n");
  asBoard(`cmdApprove(${JSON.stringify(ID)}, "spec")`);
}

function asBoard(call: string): void {
  const run = inRoot(
    root,
    `import { cmdApprove } from ${src("job/commands/approve.ts")};
     import { cmdUnblock } from ${src("job/commands/cleanup.ts")};
     import { asHuman } from ${src("job/state.ts")};
     asHuman(() => ${call});`,
  );
  expect(run.code).toBe(0);
}

function buildAndGate(): void {
  writeFileSync(join(root, ".worktrees", ID, "src", "a.ts"), "export const total = 2;\n");
  job("status", ID, "READY", "no test fits");
  job("advance", ID, "auto");
  expect(job("gate", ID)).toContain("GATE: PASS");
}

function startAt(order: string[], route: string[] = []): void {
  setPipeline({ build: order }, [stage("qa", "build")]);
  job("create", ID, "Send back", ...route);
  approve();
}

beforeEach(() => {
  root = makeRoot({ git: true });
  writeConfig(root, { harness: "claude", checks: "true", sandbox: { enabled: false } });
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src", "a.ts"), "export const total = 1;\n");
  git("add", "src/a.ts");
  git("commit", "-qm", "init");
});
afterEach(() => removeRoot(root));

test("REWORK with a cited finding sends the job to build, one round later, with a lesson", () => {
  startAt(["shape", "spec", "build", "qa", "build-review", "polish", "ship"]);
  buildAndGate();
  expect(state()).toMatchObject({ stage: "qa", round: 1 });
  job("status", ID, "REWORK", FINDING);
  expect(jobCli(root, ["advance", ID, "build-review"]).err).toContain("READY");
  job("advance", ID, "auto");
  expect(state()).toMatchObject({ stage: "build", round: 2 });
  expect(lessons()).toContain("Round 1: qa sent it back");
  expect(lessons()).toContain(FINDING);
});

test("REWORK without a path:line is refused and records nothing", () => {
  startAt(["spec", "build", "qa", "ship"]);
  buildAndGate();
  for (const why of [[], ["the total is wrong"]]) {
    expect(jobCli(root, ["status", ID, "REWORK", ...why]).err).toContain("path:line");
  }
  expect(state().outcome).toBeUndefined();
  expect(jobCli(root, ["advance", ID, "build"]).code).not.toBe(0);
  expect(state().stage).toBe("qa");
});

test("READY still goes on and BLOCKED still parks, back at the same stage after Unblock", () => {
  startAt(["spec", "build", "qa", "ship"]);
  buildAndGate();
  job("status", ID, "BLOCKED", "no access");
  job("advance", ID, "auto");
  expect(state()).toMatchObject({ stage: "needs-human", parked_from: "qa", note: "no access" });
  asBoard(`cmdUnblock(${JSON.stringify(ID)})`);
  expect(state().stage).toBe("qa");
  job("status", ID, "READY");
  expect(jobCli(root, ["advance", ID, "build"]).err).toContain("REWORK");
  job("advance", ID, "auto");
  expect(state()).toMatchObject({ stage: "ship", round: 1 });
});

test("a build-review that asks for changes without a blocking finding is told what is missing", () => {
  startAt(["spec", "build", "build-review", "qa", "ship"]);
  buildAndGate();
  writeFileSync(
    join(jobDir(), "build-review.md"),
    "VERDICT: CHANGES\n\n- [minor] src/a.ts:1 a short name VERIFIED (read)\n",
  );
  const refused = jobCli(root, ["advance", ID, "auto"]);
  expect(refused.code).not.toBe(0);
  expect(refused.err).toContain("VERDICT: CHANGES needs a finding like");
  expect(state()).toMatchObject({ stage: "build-review", round: 1 });
});

test("a send-back past the round limit parks the job, and Unblock resumes the build", () => {
  startAt(["spec", "build", "qa", "ship"]);
  const path = join(jobDir(), "job.json");
  writeFileSync(path, JSON.stringify({ ...state(), round_limit: 1 }));
  buildAndGate();
  job("status", ID, "REWORK", FINDING);
  job("advance", ID, "auto");
  expect(state()).toMatchObject({ stage: "needs-human", round: 2, parked_from: "build" });
  asBoard(`cmdUnblock(${JSON.stringify(ID)})`);
  expect(state().stage).toBe("build");
});

test("work sent back after polish is polished again before it can ship", () => {
  startAt(["spec", "build", "polish", "qa", "ship"]);
  const addComment = () =>
    writeFileSync(join(root, ".worktrees", ID, "src", "b.ts"), "// adds one\nexport {};\n");
  addComment();
  buildAndGate();
  expect(state().stage).toBe("polish");
  job("status", ID, "DONE");
  job("advance", ID, "gate");
  job("gate", ID);
  expect(state()).toMatchObject({ stage: "qa", polished: true });
  job("status", ID, "REWORK", FINDING);
  job("advance", ID, "auto");
  expect(state()).toMatchObject({ stage: "build", polished: false });
  buildAndGate();
  expect(state().stage).toBe("polish");
});

test("a custom stage before build cannot use REWORK to reach build without the spec approval", () => {
  setPipeline({ build: ["qa", "spec", "build", "ship"] }, [stage("qa", "build")]);
  job("create", ID, "Send back");
  expect(state().stage).toBe("qa");
  expect(jobCli(root, ["status", ID, "REWORK", FINDING]).err).toContain(
    "qa takes READY or BLOCKED",
  );
  expect(jobCli(root, ["advance", ID, "build"]).err).toContain("not a legal move");
});

test("a custom stage right before build moves on to it with READY only, in the same round", () => {
  startAt(["spec", "qa", "build", "ship"]);
  expect(state().stage).toBe("qa");
  expect(jobCli(root, ["status", ID, "REWORK", FINDING]).code).not.toBe(0);
  expect(jobCli(root, ["advance", ID, "build"]).err).toContain("READY");
  job("status", ID, "READY");
  job("advance", ID, "auto");
  expect(state()).toMatchObject({ stage: "build", round: 1 });
});

test("a quick build leaves custom stages out, so nothing there can send it back", () => {
  startAt(["spec", "build", "qa", "ship"], ["--quick"]);
  buildAndGate();
  expect(state().stage).toBe("ship");
});

test("only a custom stage after build is offered REWORK, in every workflow", () => {
  setPipeline(
    {
      build: ["early", "spec", "build", "late", "ship"],
      review: ["scope", "review", "extra", "report"],
      prove: ["prove", "after"],
    },
    [
      stage("early", "build"),
      stage("late", "build"),
      stage("extra", "review"),
      stage("after", "prove"),
    ],
  );
  const run = inRoot(
    root,
    `import { pipeline } from ${src("job/pipeline/pipeline.ts")};
     import { ROOT } from ${src("job/state.ts")};
     console.log(JSON.stringify(Object.values(pipeline(ROOT)).flatMap((comp) =>
       Object.keys(comp.custom).map((id) => [id, comp.hints[id].includes("REWORK"), comp.transitions[id].has("build")]))));`,
  );
  expect(answer(run)).toEqual([
    ["early", false, false],
    ["late", true, true],
    ["extra", false, false],
    ["after", false, false],
  ]);
});
