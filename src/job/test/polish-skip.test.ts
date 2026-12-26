import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inRoot, jobCli, makeRoot, removeRoot, src, writeConfig } from "../../tick/test/fixture.ts";

const ID = "ps-1";
let root = "";

const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { cwd: root });
const jobDir = () => join(root, ".planning", "alphonse", "jobs", ID);
const state = () => JSON.parse(readFileSync(join(jobDir(), "job.json"), "utf8"));
const inWorktree = (text: string) =>
  writeFileSync(join(root, ".worktrees", ID, "src", "a.ts"), text);

function job(...args: string[]): string {
  const result = jobCli(root, args);
  expect(`${args.join(" ")}: ${result.code} ${result.err}`).toBe(`${args.join(" ")}: 0 `);
  return result.out;
}

function reviewed(source: string): string {
  inWorktree(source);
  job("status", ID, "READY", "no test fits");
  job("advance", ID, "gate");
  job("gate", ID);
  expect(state().stage).toBe("build-review");
  writeFileSync(join(jobDir(), "build-review.md"), "VERDICT: PASS\n");
  return job("advance", ID, "auto");
}

beforeEach(() => {
  root = makeRoot({ git: true });
  writeConfig(root, { harness: "claude", checks: "true" });
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src", "a.ts"), "export const total = 1;\n");
  git("add", "src/a.ts");
  git("commit", "-qm", "init");
  job("create", ID, "Polish");
  writeFileSync(join(jobDir(), "spec.md"), "STATUS: READY\n\nspec\n");
  inRoot(
    root,
    `import { cmdApprove } from ${src("job/commands/approve.ts")};
     import { asHuman } from ${src("job/state.ts")};
     asHuman(() => cmdApprove(${JSON.stringify(ID)}, "spec"));`,
  );
  expect(state().stage).toBe("build");
});
afterEach(() => removeRoot(root));

test("a clean change goes from review straight to ship, with the gate it already passed", () => {
  expect(reviewed("export const amount = 1;\n")).toContain(
    "build-review -> ship (nothing to polish)",
  );
  expect(state()).toMatchObject({ stage: "ship", polished: true });
  const audit = readFileSync(join(root, ".planning", "alphonse", "audit.log"), "utf8");
  expect(audit).toContain("polish-skip");
  expect(readFileSync(join(jobDir(), "round-1", "checks.md"), "utf8")).toContain("GATE: PASS");
  expect(job("queue")).toContain(`run\t${ID}\tship`);
});

test("a change with a comment still gets the polish agent, then the gate", () => {
  reviewed("// the amount\nexport const amount = 1;\n");
  expect(state()).toMatchObject({ stage: "polish", polished: false });
  job("status", ID, "DONE");
  job("advance", ID, "auto");
  expect(state().stage).toBe("gate");
});
