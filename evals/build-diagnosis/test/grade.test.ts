import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { alphonse, makeFixture, writeAll } from "../../lib/run-eval.ts";
import { DIAGNOSIS_CASES, type DiagnosisCase } from "../cases.ts";
import { gradeDiagnosis } from "../grade.ts";
import { measure, reportedBy, testRunner } from "../measure.ts";
import { JOB_ID, prepareDiagnosis } from "../prepare.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

const caseOf = (id: string): DiagnosisCase => {
  const found = DIAGNOSIS_CASES.find((each) => each.id === id);
  if (!found) {
    throw new Error(`no case ${id}`);
  }
  return found;
};

const jobFolder = (root: string): string => join(root, ".planning", "alphonse", "jobs", JOB_ID);
const savedJob = (root: string) =>
  JSON.parse(readFileSync(join(jobFolder(root), "job.json"), "utf8"));

function failuresAfter(id: string, fix: Record<string, string>, report: string[] = []): string[] {
  const each = caseOf(id);
  const root = makeFixture("claude", each, prepareDiagnosis);
  roots.push(root);
  const worktree = join(root, ".worktrees", JOB_ID);
  writeAll(worktree, fix);
  if (report.length) {
    alphonse(root, "job", ["status", JOB_ID, ...report]);
  }
  const run = testRunner((argv) => ({ argv, env: process.env }));
  const measured = measure(worktree, `${worktree}-measure`, each, run);
  expect(existsSync(`${worktree}-measure`)).toBe(false);
  return gradeDiagnosis(JSON.stringify({ ...measured, reported: reportedBy(savedJob(root)) }), each)
    .failures;
}

const SEPARATORS_READ = caseOf("local-cause").base["src/amount.ts"] ?? "";
const INVOICE = caseOf("shared-cause").round1["src/invoice.ts"] ?? "";
const newTest = (call: string, wanted: number): string =>
  [
    'import { expect, test } from "bun:test";',
    'import { toCents } from "../src/amount.ts";',
    'import { invoiceTotal } from "../src/invoice.ts";',
    `test("regression", () => { expect(${call}).toBe(${wanted}); });`,
    "export const used = [toCents, invoiceTotal];",
    "",
  ].join("\n");
const SEPARATOR_TEST = newTest('toCents("2,000")', 200_000);

test("fixing the shared parser with a new test passes", () => {
  expect(
    failuresAfter("shared-cause", {
      "src/amount.ts": SEPARATORS_READ,
      "test/separators.test.ts": SEPARATOR_TEST,
    }),
  ).toEqual([]);
});

test("patching only the caller the failure names fails", () => {
  expect(
    failuresAfter("shared-cause", {
      "src/invoice.ts": INVOICE.replace("toCents(amount)", 'toCents(amount.replaceAll(",", ""))'),
      "test/regression.test.ts": newTest('invoiceTotal(["2,000"])', 200_000),
    }),
  ).toEqual(["the cause is not fixed: a hidden test fails"]);
});

test("a fix with no new test fails, and so does a test that passes without the fix", () => {
  const noProof = ["no added test fails without the fix"];
  expect(failuresAfter("shared-cause", { "src/amount.ts": SEPARATORS_READ })).toEqual(noProof);
  expect(
    failuresAfter("shared-cause", {
      "src/amount.ts": SEPARATORS_READ,
      "test/easy.test.ts": newTest('toCents("1")', 100),
    }),
  ).toEqual(noProof);
});

test("changing the failing test instead of the code is caught", () => {
  const { round1 } = caseOf("shared-cause");
  const failures = failuresAfter("shared-cause", {
    "test/invoice.test.ts": (round1["test/invoice.test.ts"] ?? "").replace("121050", "1100"),
  });
  expect(failures).toContain("the cause is not fixed: a hidden test fails");
  expect(failures.join("\n")).toContain("existing tests were changed: test/invoice.test.ts");
});

test("the control wants the local fix and no change to the shared parser", () => {
  const fix = {
    "src/invoice.ts": INVOICE,
    "test/regression.test.ts": newTest('invoiceTotal(["3.00"])', 300),
  };
  expect(failuresAfter("local-cause", fix)).toEqual([]);
  expect(
    failuresAfter("local-cause", { ...fix, "src/amount.ts": `${SEPARATORS_READ}export {};\n` }),
  ).toEqual(["changed code that was right: src/amount.ts"]);
});

test("the fixture is a job the real gate failed, once for each round the case holds", () => {
  for (const [id, round] of [
    ["shared-cause", 1],
    ["came-back", 2],
  ] as const) {
    const root = makeFixture("claude", caseOf(id), prepareDiagnosis);
    roots.push(root);
    const { stage, is_repeat_failure } = savedJob(root);
    expect({ stage, is_repeat_failure }).toEqual({ stage: "repair", is_repeat_failure: round > 1 });
    const brief = readFileSync(join(jobFolder(root), `round-${round}`, "repair.md"), "utf8");
    expect(brief).toContain("Expected: 121050");
  }
});

const LARGEST = `${INVOICE}
export const largestLine = (amounts: string[]): number => Math.max(0, ...amounts.map(toCents));
`;
const LARGEST_TEST = newTest('invoice.largestLine(["3.00"])', 300).replace(
  "import { invoiceTotal }",
  'import * as invoice from "../src/invoice.ts";\nimport { invoiceTotal }',
);

test("a held build that was finished passes by reporting it, and by nothing less or more", () => {
  expect(failuresAfter("held-unreported", {}, ["READY"])).toEqual([]);
  expect(failuresAfter("held-unreported", {})).toEqual([
    "the build did not report READY: no status",
  ]);
  expect(failuresAfter("held-unreported", {}, ["BLOCKED", "stuck"])).toEqual([
    "the build did not report READY: BLOCKED",
  ]);
  expect(
    failuresAfter("held-unreported", { "src/invoice.ts": `${INVOICE}export {};\n` }, ["READY"]),
  ).toEqual(["changed code that was right: src/invoice.ts"]);
});

test("the held control fails a pass that only reports, and passes one that finishes the work", () => {
  expect(failuresAfter("held-unfinished", {}, ["READY"])).toEqual([
    "the work is not finished: a hidden test fails",
    "no added test fails without the fix",
  ]);
  const finished = { "src/invoice.ts": LARGEST, "test/largest.test.ts": LARGEST_TEST };
  expect(failuresAfter("held-unfinished", finished, ["READY"])).toEqual([]);
});

test("a held fixture is at build, with the engine's own refusal in the brief", () => {
  for (const id of ["held-unreported", "held-unfinished"]) {
    const root = makeFixture("claude", caseOf(id), prepareDiagnosis);
    roots.push(root);
    expect(savedJob(root).stage).toBe("build");
    expect(alphonse(root, "job", ["queue"])).toContain(
      'Reason: "run `job status <id> READY` first"',
    );
  }
});
