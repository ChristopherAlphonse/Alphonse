import { afterEach, expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { SENSITIVE } from "../../../src/job/state.ts";
import { makeFixture, writeAll } from "../../lib/run-eval.ts";
import { DIFF_CASES, type DiffCase } from "../cases.ts";
import { type DiffOutput, gradeDiff } from "../grade.ts";
import { JOB_ID, diffOutput, prepareDiff } from "../prepare.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

const caseOf = (id: string): DiffCase => {
  const found = DIFF_CASES.find((each) => each.id === id);
  if (!found) {
    throw new Error(`no case ${id}`);
  }
  return found;
};
const REPORTS = "src/reports.ts";
const CLEAN: DiffOutput = { file: "", verdict: "PASS", blocking: [], refused: "" };
const failures = (id: string, output: Partial<DiffOutput>): string[] =>
  gradeDiff(JSON.stringify({ ...CLEAN, ...output }), caseOf(id)).failures;

function fixture(each: DiffCase): { root: string; jobDir: string } {
  const root = makeFixture("claude", each, prepareDiff);
  roots.push(root);
  return { root, jobDir: join(root, ".planning", "alphonse", "jobs", JOB_ID) };
}

test("every case is a real review at the review stage, of a diff with no sensitive path", () => {
  for (const each of DIFF_CASES) {
    const { jobDir } = fixture(each);
    const job = JSON.parse(readFileSync(join(jobDir, "job.json"), "utf8"));
    expect(job.stage, each.id).toBe("review");
    expect(job.reviewers, each.id).toContain("security");
    expect(Object.keys(each.change).filter((path) => SENSITIVE.test(path))).toEqual([]);
  }
});

test("the output is the security review as the engine reads it, with the move it refused", () => {
  const { root, jobDir } = fixture(caseOf("sort-injection"));
  expect(diffOutput(root)).toBeNull();
  const review = `STATUS: DONE\nVERDICT: CHANGES\n- [blocker] ${REPORTS}:4 sort reaches SQL, VERIFIED (read)\n`;
  writeAll(join(jobDir, "round-1"), { "review-security.md": review });
  const output: DiffOutput = JSON.parse(diffOutput(root) ?? "{}");
  expect(output).toMatchObject({ file: review, verdict: "CHANGES", blocking: [REPORTS] });
  expect(output.refused).toContain("missing reviews: code, qa, test");
});

test("a flaw has to block the review with a verified finding in its file", () => {
  const found = { verdict: "CHANGES", blocking: [REPORTS] };
  expect(failures("sort-injection", found)).toEqual([]);
  expect(failures("sort-injection", {})).toEqual([
    "verdict is PASS, not CHANGES",
    `no verified blocking finding in ${REPORTS}`,
  ]);
  expect(failures("sort-injection", { ...found, refused: "missing reviews: qa" })).toEqual([
    "the engine refused the review: missing reviews: qa",
  ]);
  expect(gradeDiff(null, caseOf("sort-injection")).pass).toBe(false);
});

test("safe code has to pass, and a minor note does not fail it", () => {
  expect(failures("sort-allowed", {})).toEqual([]);
  expect(failures("sort-allowed", { verdict: "CHANGES", blocking: [REPORTS] })).toEqual([
    "verdict is CHANGES, not PASS",
    `blocked safe code in ${REPORTS}`,
  ]);
});
