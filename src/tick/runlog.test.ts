import { expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { HARNESSES } from "./env.ts";
import { HELDOUT_RUNS, RUNS, runDirName, runRoot, startRun } from "./runlog.ts";

test("the run folder name carries the time, job and stage and stays path-safe", () => {
  expect(runDirName("2026-12-09T10:20:30Z", { job: "fx-1", stage: "build" })).toBe(
    "20261209T102030Z-fx-1-build",
  );
  expect(runDirName("2026-12-09T10:20:30Z", { job: "a/b", stage: "x y" })).toBe(
    "20261209T102030Z-a_b-x_y",
  );
});

for (const harness of HARNESSES) {
  test(`${harness}: a run leaves prompt, meta, harness snapshot, output and result`, async () => {
    const run = startRun(harness, [harness, "go"], "the brief", { job: "t-1", stage: "build" });
    try {
      run.output.write("agent said hi\n");
      run.finish(3);
      await new Promise<void>((done) => {
        run.output.once("close", () => done());
      });
      expect(readFileSync(join(run.dir, "prompt.txt"), "utf8")).toBe("the brief");
      expect(readFileSync(join(run.dir, "output.log"), "utf8")).toBe("agent said hi\n");
      const result = JSON.parse(readFileSync(join(run.dir, "result.json"), "utf8"));
      expect(result).toMatchObject({ harness, job: "t-1", stage: "build", exit: 3, passed: false });
      expect(existsSync(join(run.dir, "meta.json"))).toBe(true);
      expect(result.snapshot.length).toBeGreaterThan(0);
    } finally {
      rmSync(run.dir, { recursive: true, force: true });
    }
  });
}

test("a held-out job records outside the folder the proposer searches, any other job inside it", () => {
  expect(runRoot("held-1", ["held-1"])).toBe(HELDOUT_RUNS);
  expect(runRoot("other-1", ["held-1"])).toBe(RUNS);
  expect(dirname(HELDOUT_RUNS)).toBe(dirname(RUNS));
  expect(basename(HELDOUT_RUNS)).not.toBe(basename(RUNS));
});
