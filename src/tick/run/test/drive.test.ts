import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  asHuman,
  job,
  jobDir,
  makeRoot,
  readJob,
  removeRoot,
} from "../../../job/commands/test/fixture.ts";
import { HARNESSES } from "../../core/env.ts";
import { answer, inRoot, src, writeConfig } from "../../test/fixture.ts";

const JOB_BIN = join(import.meta.dir, "..", "..", "..", "..", "bin", "job.ts");
const ID = "d-1";
const FINISHED_TASKS = "- [x] 1.0 Build it\n  - [x] 1.1 Test it\n";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    removeRoot(root);
  }
});

const shellVersion = (): string =>
  Bun.spawnSync(["sh", "--version"]).stdout.toString().trim() || "sh (no version)";

/** A project with one job approved into build, whose agent is the given shell script. */
function projectAtBuild(script: string, harness = "claude"): string {
  const root = makeRoot();
  roots.push(root);
  const counted = `echo ran >> "${join(root, "passes.txt")}"; ${script}`;
  writeConfig(root, { harness, stage_command: ["sh", "-c", counted] });
  writeFileSync(
    join(root, ".planning", "alphonse", "probe.json"),
    JSON.stringify({ [harness]: shellVersion() }),
  );
  expect(job(root, ["create", ID, "Drive it", "--quick"]).code).toBe(0);
  writeFileSync(join(jobDir(root, ID), "spec.md"), "STATUS: READY\n\nDone means: it works.\n");
  writeFileSync(join(jobDir(root, ID), "tasks.md"), "- [ ] 1.0 Build it\n");
  const approved = asHuman(root, `cmdApprove("${ID}", "spec");`);
  expect(approved.err + approved.out).toContain("spec -> build");
  return root;
}

/** Runs the loop body `passes` times in one process and returns each status line. */
const drive = (root: string, passes: number, harness = "claude"): string[] =>
  answer(
    inRoot(
      root,
      `import { driveRows } from ${src("tick/run/drive.ts")};
       const stalls = new Map();
       const lines = [];
       for (let i = 0; i < ${passes}; i++) {
         lines.push(await driveRows("${harness}", stalls, new AbortController().signal));
       }
       console.log(JSON.stringify(lines));
       process.exit(0);`,
    ),
  );

const agentPasses = (root: string): number =>
  existsSync(join(root, "passes.txt"))
    ? readFileSync(join(root, "passes.txt"), "utf8").trim().split("\n").length
    : 0;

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
    const report = `cd .worktrees/${ID} && env -u ALPHONSE_ROOT "${process.execPath}" "${JOB_BIN}" status ${ID} READY done`;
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
