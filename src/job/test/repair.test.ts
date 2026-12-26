import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inRoot, jobCli, makeRoot, removeRoot, src, writeConfig } from "../../tick/test/fixture.ts";

const ID = "rp-1";
const FAILING = "echo 'error: total is 12 in src/a.ts'; exit 1";
let root = "";

const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { cwd: root });
const setCheck = (command: string) =>
  writeConfig(root, { harness: "claude", checks: command, sandbox: { enabled: false } });
const jobDir = () => join(root, ".planning", "alphonse", "jobs", ID);
const worktree = () => join(root, ".worktrees", ID);
const state = () => JSON.parse(readFileSync(join(jobDir(), "job.json"), "utf8"));
const brief = (round: number) =>
  readFileSync(join(jobDir(), `round-${round}`, "repair.md"), "utf8");
const queued = () => jobCli(root, ["queue"]).out;

function job(...args: string[]) {
  const result = jobCli(root, args);
  expect(`${args.join(" ")}: ${result.code} ${result.err}`).toBe(`${args.join(" ")}: 0 `);
  return result.out;
}

function gate(check: string, ...why: string[]): string {
  job("status", ID, "READY", ...why);
  job("advance", ID, "gate");
  setCheck(check);
  return job("gate", ID);
}

beforeEach(() => {
  root = makeRoot({ git: true });
  setCheck("true");
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src", "a.ts"), "export const total = 1;\n");
  git("add", "src/a.ts");
  git("commit", "-qm", "init");
  job("create", ID, "Repair", "--quick");
  writeFileSync(join(jobDir(), "spec.md"), "STATUS: READY\n\nspec\n");
  inRoot(
    root,
    `import { cmdApprove } from ${src("job/commands/approve.ts")};
     import { asHuman } from ${src("job/state.ts")};
     asHuman(() => cmdApprove(${JSON.stringify(ID)}, "spec"));`,
  );
  expect(state().stage).toBe("build");
  writeFileSync(join(worktree(), "src", "a.ts"), "export const total = 2;\n");
  writeFileSync(join(worktree(), "src", "b.ts"), "export const added = 3;\n");
});
afterEach(() => removeRoot(root));

test("a failed gate sends the job to repair with only the failing check, its log and the change", () => {
  gate(FAILING, "no test fits");
  expect(state()).toMatchObject({ stage: "repair", round: 2, is_repeat_failure: false });
  const text = brief(1);
  expect(text).toContain("error: total is 12 in src/a.ts");
  expect(text).toContain("-export const total = 1;\n+export const total = 2;");
  expect(text).toContain("new file src/b.ts\n+export const added = 3;");
  expect(text).not.toContain("tests-kept");
  expect(text).not.toContain("came back");
  expect(queued()).toContain(join(jobDir(), "round-1", "repair.md"));
});

test("a repaired job goes back through the gate and on, keeping why it has no test", () => {
  gate(FAILING, "no test fits");
  expect(gate("true")).toContain("GATE: PASS");
  expect(state()).toMatchObject({ stage: "ship", no_tests: "no test fits" });
});

test("the same failure again is marked, whatever its numbers, and a new one is not", () => {
  gate(FAILING, "no test fits");
  gate(FAILING.replace("12", "15"));
  expect(state()).toMatchObject({ stage: "repair", round: 3, is_repeat_failure: true });
  expect(brief(2)).toContain("came back after an earlier fix");
  gate("echo 'error: another thing'; exit 1");
  expect(state().is_repeat_failure).toBe(false);
  gate(FAILING);
  expect(state().is_repeat_failure).toBe(true);
});

test("a repeated failure runs at the mid tier, and any other pass at the stage's own", () => {
  const tierOf = (fields: object) =>
    inRoot(
      root,
      `import { repairTier } from ${src("job/logic/repair.ts")};
       import { loadJob } from ${src("job/state.ts")};
       console.log(String(repairTier({ ...loadJob(${JSON.stringify(ID)}), ...${JSON.stringify(fields)} })));`,
    ).out.trim();
  expect(tierOf({ stage: "repair", is_repeat_failure: true })).toBe("mid");
  expect(tierOf({ stage: "repair", is_repeat_failure: false })).toBe("undefined");
  expect(tierOf({ stage: "build", is_repeat_failure: true })).toBe("undefined");
});

test("REWORK hands the job to build with the reason, and BLOCKED parks it", () => {
  gate(FAILING, "no test fits");
  job("status", ID, "REWORK", "the export is missing");
  job("advance", ID, "auto");
  expect(state()).toMatchObject({ stage: "build", round: 2 });
  expect(readFileSync(join(jobDir(), "lessons.md"), "utf8")).toContain("the export is missing");
  gate(FAILING, "no test fits");
  job("status", ID, "BLOCKED", "needs a key");
  job("advance", ID, "auto");
  expect(state()).toMatchObject({ stage: "needs-human", note: "needs a key" });
});

test("repair cannot skip the gate, and the gate does not send a failure to build", () => {
  gate(FAILING, "no test fits");
  expect(jobCli(root, ["advance", ID, "ship"]).code).not.toBe(0);
  expect(jobCli(root, ["advance", ID, "gate"]).code).not.toBe(0);
  job("status", ID, "READY");
  job("advance", ID, "gate");
  expect(jobCli(root, ["advance", ID, "build"]).err).toContain("not a legal move");
});

test("a failure past the round limit still waits for the user", () => {
  const path = join(jobDir(), "job.json");
  writeFileSync(path, JSON.stringify({ ...state(), round_limit: 1 }));
  gate(FAILING, "no test fits");
  expect(state().stage).toBe("needs-human");
});

test("a link the agent left in the worktree is named, never followed", () => {
  const outside = join(root, "outside.ts");
  writeFileSync(outside, "PRIVATE TEXT\n");
  symlinkSync(outside, join(worktree(), "src", "link.ts"));
  gate(FAILING, "no test fits");
  expect(brief(1)).not.toContain("PRIVATE TEXT");
  expect(brief(1)).toContain("Changed but not shown: src/link.ts");
});

test("a long change shows the files the failure names first and lists the rest", () => {
  const long = `${"export const filler = 1;\n".repeat(900)}`;
  writeFileSync(join(worktree(), "src", "aa.ts"), long);
  writeFileSync(join(worktree(), "src", "named.ts"), `${long}export const named = 1;\n`);
  gate("echo 'error: src/named.ts:4 is wrong'; exit 1", "no test fits");
  expect(brief(1)).toContain("+export const named = 1;");
  expect(brief(1)).toContain("Changed but not shown: src/aa.ts");
});

test("the note for build reaches repair too, and the logs go when the job ends", () => {
  job("brief", ID, "build", "keep the old export");
  gate(FAILING, "no test fits");
  expect(queued()).toContain("keep the old export");
  expect(existsSync(join(jobDir(), "round-1", "repair.md"))).toBe(true);
});
