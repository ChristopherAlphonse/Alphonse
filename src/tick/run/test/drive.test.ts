import { afterEach, expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { asHuman, job, jobDir, readJob } from "../../../job/commands/test/fixture.ts";
import { HARNESSES } from "../../core/env.ts";
import { answer, inRoot, src } from "../../test/fixture.ts";
import { ID, agentPasses, jobCall, projectAtBuild, removeProjects } from "./project-at-build.ts";

const FINISHED_TASKS = "- [x] 1.0 Build it\n  - [x] 1.1 Test it\n";

afterEach(removeProjects);

type DrivenRound = { status: string; hasProgress: boolean; started: string[] };

/** Runs the loop body `passes` times in one process and returns what each round reported. */
const driveRounds = (root: string, passes: number, harness = "claude"): DrivenRound[] =>
  answer(
    inRoot(
      root,
      `import { driveRows } from ${src("tick/run/drive.ts")};
       const stalls = new Map();
       const rounds = [];
       for (let i = 0; i < ${passes}; i++) {
         const started = [];
         const announce = (line) => started.push(line);
         const { signal } = new AbortController();
         rounds.push({ ...(await driveRows("${harness}", stalls, signal, announce)), started });
       }
       console.log(JSON.stringify(rounds));
       process.exit(0);`,
    ),
  );

const drive = (root: string, passes: number, harness?: string): string[] =>
  driveRounds(root, passes, harness).map(({ status }) => status);

const queueAction = (root: string): string | undefined =>
  job(root, ["queue"]).out.split("\t").at(0);

const boardView = (root: string) =>
  answer(
    inRoot(
      root,
      `import { snapshot } from ${src("job/logic/snapshot.ts")};
       import { loadJob } from ${src("job/state.ts")};
       console.log(JSON.stringify(snapshot(loadJob("${ID}"))));`,
    ),
  );

for (const harness of HARNESSES) {
  test(`${harness}: an agent whose shell stayed in the worktree still records its status`, () => {
    const report = `cd .worktrees/${ID} && env -u ALPHONSE_ROOT ${jobCall(`status ${ID} READY done`)}`;
    const root = projectAtBuild(report, harness);
    expect(drive(root, 1, harness)[0]).toContain("build -> gate");
    expect(agentPasses(root)).toBe(1);
    expect(existsSync(join(root, ".worktrees", ID, ".planning"))).toBe(false);
  });
}

test("a job that makes no progress is held after two passes, and the board says why", () => {
  const root = projectAtBuild("echo 'I could not record the status'");
  const [, , last] = drive(root, 3);
  expect(agentPasses(root)).toBe(2);
  expect(queueAction(root)).toBe("hold");
  expect(last).toContain("stalled, click Try again on the board: d-1 build");
  expect(last).toContain("I could not record the status");
  const view = boardView(root);
  expect(view).toMatchObject({ needs_human: true, can_retry: true });
  expect(view.needs.action).toBe("Try again");
  expect(view.needs.why).toContain("I could not record the status");
});

test("a job stays held when the loop restarts", () => {
  const root = projectAtBuild("true");
  drive(root, 2);
  drive(root, 2);
  expect(agentPasses(root)).toBe(2);
});

test("a build with every task ticked is held after one pass, not run again", () => {
  const root = projectAtBuild("true");
  writeFileSync(join(jobDir(root, ID), "tasks.md"), FINISHED_TASKS);
  drive(root, 3);
  expect(agentPasses(root)).toBe(1);
  expect(boardView(root).progress).toEqual([2, 2]);
});

test("a failing agent gives its exit code as the reason", () => {
  const root = projectAtBuild("exit 7");
  drive(root, 2);
  expect(boardView(root).needs.why).toContain("the agent exited with code 7");
});

test("Try again releases the job for a fresh pair of passes", () => {
  const root = projectAtBuild("true");
  drive(root, 2);
  expect(asHuman(root, `cmdRetry("${ID}");`).code).toBe(0);
  expect(queueAction(root)).toBe("run");
  expect(boardView(root)).toMatchObject({ needs: null, needs_human: false, can_retry: false });
  drive(root, 3);
  expect(agentPasses(root)).toBe(4);
});

test("Try again is a human action and refuses a job that is not stalled", () => {
  const root = projectAtBuild("true");
  expect(asHuman(root, `cmdRetry("${ID}");`).err).toContain(`${ID} is not stalled`);
  expect(job(root, ["retry", ID]).code).not.toBe(0);
});

test("a status recorded by hand moves a held job on without another agent pass", () => {
  const root = projectAtBuild("true");
  drive(root, 2);
  expect(job(root, ["status", ID, "READY", "checked by hand"]).code).toBe(0);
  expect(drive(root, 1)[0]).toContain("build already reported");
  expect(agentPasses(root)).toBe(2);
  expect(readJob(root, ID).stage).toBe("gate");
});

test("a gate that cannot run is held with its reason instead of repeating in silence", () => {
  const root = projectAtBuild("true");
  job(root, ["status", ID, "READY", "no test fits"]);
  drive(root, 3);
  expect(boardView(root).needs.why).toContain("set `checks` in");
});

test("a job waiting for spec approval is not reported as stalled", () => {
  const root = projectAtBuild("true");
  drive(root, 2);
  expect(job(root, ["create", "d-2", "Second", "--quick"]).code).toBe(0);
  writeFileSync(join(jobDir(root, "d-2"), "spec.md"), "STATUS: READY\n");
  drive(root, 3);
  expect(existsSync(join(jobDir(root, "d-2"), "stalled.json"))).toBe(false);
});

test("a round that moves a job to a stage that can run reports progress", () => {
  const root = projectAtBuild(jobCall(`status ${ID} READY done`));
  const [round] = driveRounds(root, 1);
  expect(round).toMatchObject({ hasProgress: true, started: [`started ${ID} build`] });
});

test("a failed gate that sends the job to repair is progress", () => {
  const root = projectAtBuild(jobCall(`status ${ID} READY done`), "claude", {
    checks: { test: "false" },
  });
  const [, gate] = driveRounds(root, 2);
  expect(gate).toMatchObject({ hasProgress: true, started: [`started ${ID} gate`] });
  expect(readJob(root, ID).stage).toBe("repair");
});

const NO_PROGRESS: Record<string, string> = {
  "an agent that fails": "exit 7",
  "an agent that fails after it moved the job": `${jobCall(`status ${ID} READY done`)}; exit 7`,
  "an agent that finishes but is held": "true",
  "an agent that changes job.json without advancing": jobCall(`progress ${ID} 1 2`),
  "a job that now waits on a person": jobCall(`status ${ID} BLOCKED stuck`),
};

for (const [name, script] of Object.entries(NO_PROGRESS)) {
  test(`${name} is not progress`, () => {
    const [round] = driveRounds(projectAtBuild(script), 1);
    expect(round).toMatchObject({ hasProgress: false, started: [`started ${ID} build`] });
  });
}

test("a gate that cannot run, a stalled job and an idle queue are not progress", () => {
  const root = projectAtBuild("true");
  job(root, ["status", ID, "READY", "no test fits"]);
  const [reported, ...rest] = driveRounds(root, 4);
  expect(reported).toMatchObject({ hasProgress: true, started: [] });
  expect(rest.map(({ hasProgress }) => hasProgress)).toEqual([false, false, false]);
  expect(rest.map(({ started }) => started.length)).toEqual([1, 1, 0]);
});

test("one job that moves is progress even when another is stuck", () => {
  const root = projectAtBuild("true");
  expect(job(root, ["create", "d-2", "Stuck", "--quick"]).code).toBe(0);
  job(root, ["status", ID, "READY", "no test fits"]);
  const [round] = driveRounds(root, 1);
  expect(round?.status).toContain("d-2 spec exit 0: held");
  expect(round?.hasProgress).toBe(true);
});
