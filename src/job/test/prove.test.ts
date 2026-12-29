import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { summary } from "../../../bin/status.ts";
import { inRoot, src } from "../../tick/test/fixture.ts";
import {
  asHuman,
  job,
  jobDir,
  makeRoot,
  patchJob,
  readJob,
  removeRoot,
} from "../commands/test/fixture.ts";

let root = "";
beforeAll(() => {
  root = makeRoot();
});
afterAll(() => removeRoot(root));

const write = (id: string, file: string, status: string) =>
  writeFileSync(join(jobDir(root, id), file), `STATUS: ${status}\n\n# UAT\n`);

function proveJob(id: string, uat?: string): void {
  expect(job(root, ["create", id, "Prove it", "--prove"]).code).toBe(0);
  if (uat) {
    write(id, "uat.md", uat);
  }
}

const advance = (id: string, to: string) => job(root, ["advance", id, to]);

test("a failed check ends at failed, never at ready", () => {
  proveJob("pr-fail", "FAIL");
  const refused = advance("pr-fail", "ready");
  expect(refused.code).not.toBe(0);
  expect(refused.err).toContain("uat.md says STATUS: FAIL, so it cannot go to ready");
  expect(advance("pr-fail", "auto").out).toContain("prove -> failed");
  const saved = readJob(root, "pr-fail");
  expect(saved.stage).toBe("failed");
  expect(saved.ended).toBeTruthy();
});

test("a passed check ends at ready, never at failed", () => {
  proveJob("pr-pass", "PASS");
  expect(advance("pr-pass", "failed").err).toContain("so it cannot go to failed");
  expect(advance("pr-pass", "auto").out).toContain("prove -> ready");
});

test("no result holds the job, and blocked.md parks it", () => {
  proveJob("pr-block");
  expect(advance("pr-block", "auto").err).toContain("uat.md needs STATUS: PASS or STATUS: FAIL");
  write("pr-block", "blocked.md", "BLOCKED");
  expect(advance("pr-block", "auto").out).toContain("prove -> needs-human");
});

test("the hint names ready as the stage a success goes to", () => {
  proveJob("pr-hint");
  const row = job(root, ["queue"])
    .out.split("\n")
    .find((line) => line.includes("pr-hint"));
  expect(row).toContain("on success advance to: ready");
});

test("the audit log agrees with a failed job, and catches one edited to look ready", () => {
  proveJob("pr-seal", "FAIL");
  advance("pr-seal", "auto");
  const problems = () =>
    asHuman(root, `console.log(JSON.stringify(integrityProblems(loadJob("pr-seal"))));`).out.trim();
  expect(problems()).toBe("[]");
  patchJob(root, "pr-seal", { stage: "ready" });
  expect(problems()).toContain("job.json says ready but the audit log says failed");
  patchJob(root, "pr-seal", { stage: "failed" });
});

test("a failed job is finished: the queue skips it, and it cannot move or be retired", () => {
  proveJob("pr-done", "FAIL");
  advance("pr-done", "auto");
  expect(job(root, ["queue"]).out).toContain("done\tpr-done\tfailed");
  expect(advance("pr-done", "ready").err).toContain("pr-done is failed");
  expect(job(root, ["retire", "pr-done"]).err).toContain("already failed");
});

test("a failed job does not hold up a pipeline change", () => {
  proveJob("pr-pipe", "FAIL");
  advance("pr-pipe", "auto");
  expect(job(root, ["pipeline", "propose", "add", "build", "qa-review", "build"]).code).toBe(0);
  const applied = inRoot(
    root,
    `import { cmdPipeline } from ${src("job/pipeline/commands.ts")};
     import { asHuman } from ${src("job/state.ts")};
     asHuman(() => cmdPipeline("apply"));`,
  );
  expect(`${applied.code} ${applied.err}`).toBe("0 ");
});

test("the status line counts failed jobs on their own", () => {
  const jobs = [
    { id: "a", stage: "failed" },
    { id: "b", stage: "ready" },
    { id: "c", stage: "failed" },
  ];
  expect(summary(jobs)).toBe("alphonse: 2 failed | 1 ready");
});

test("archiving finished jobs takes a failed one", () => {
  proveJob("pr-arch", "FAIL");
  advance("pr-arch", "auto");
  expect(asHuman(root, "cmdArchiveFinished();").code).toBe(0);
  expect(existsSync(jobDir(root, "pr-arch"))).toBe(false);
  expect(readdirSync(join(root, ".planning", "alphonse", "archive")).join()).toContain("pr-arch");
});
