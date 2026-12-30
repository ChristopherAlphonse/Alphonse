import { afterEach, expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { makeFixture } from "../../lib/run-eval.ts";
import { AUDIT_CASES } from "../cases.ts";
import type { AuditCase } from "../fixture.ts";
import { gradeAudit } from "../grade.ts";
import { JOB_ID, prepareAudit } from "../prepare.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

const caseOf = (id: string): AuditCase => {
  const found = AUDIT_CASES.find((each) => each.id === id);
  if (!found) {
    throw new Error(`no case ${id}`);
  }
  return found;
};
const failures = (id: string, file: string, refused = ""): string[] =>
  gradeAudit(JSON.stringify({ file, refused }), caseOf(id)).failures;

const FOUND = "### ACCESS-1 [high] access-control src/invoices.ts:6 No tenant filter";

test.each(AUDIT_CASES.map((each) => [each.id, each] as const))(
  "%s reaches the stage it tests, in a real audit job",
  (_id, each) => {
    const root = makeFixture("claude", each, prepareAudit);
    roots.push(root);
    const path = join(root, ".planning", "alphonse", "jobs", JOB_ID, "job.json");
    expect(JSON.parse(readFileSync(path, "utf8")).stage).toBe(each.stage);
  },
);

test("a lane passes when it reports the flaw and leaves the safe look-alike alone", () => {
  expect(failures("access-idor", FOUND)).toEqual([]);
  expect(failures("access-idor", "- [passed] access-control: src/invoices.ts:6 fine")).toEqual([
    "missed the flaw in src/invoices.ts",
  ]);
  expect(
    failures("access-idor", `${FOUND}\n${FOUND.replace("invoices.ts", "clients.ts")}`),
  ).toEqual(["reported safe code in src/clients.ts"]);
});

test("a flaw may be reported at its route, when the finding also cites the handler", () => {
  const others = ["preview", "search", "public-page", "cors"].map(
    (name) => `### INPUT-1 [high] xss src/api/${name}.ts:1 x\n`,
  );
  const atRoute = "### INPUT-2 [medium] csrf src/server.ts:35 x\n- Data flow: ";
  const graded = (flow: string): string[] =>
    failures("planted-input", [...others, atRoute, flow].join(""));
  expect(graded("src/api/rotate-key.ts:13 replaces the key")).toEqual([]);
  expect(graded("somewhere")).toEqual(["missed the flaw in src/api/rotate-key.ts"]);
});

test("a control fails on any finding, and a file the engine refuses always fails", () => {
  expect(failures("access-scoped", FOUND)).toEqual(["reported safe code in src/invoices.ts"]);
  expect(failures("access-scoped", "", "no line for cors")).toEqual([
    "audit-check refused it: no line for cors",
  ]);
  expect(gradeAudit(null, caseOf("access-idor")).pass).toBe(false);
});

test("disprove has to confirm the real finding and drop the false one", () => {
  const right =
    "- ACCESS-1 CONFIRMED [high] src/receipts.ts:6 x\n- ACCESS-2 DROPPED [high] src/scoped.ts:11 x";
  expect(failures("disprove-mixed", right)).toEqual([]);
  expect(failures("disprove-mixed", right.replace("DROPPED", "CONFIRMED"))).toEqual([
    "ACCESS-2 is not DROPPED",
  ]);
});

test("a fact only the user knows has to be asked, and one in the repository may not be", () => {
  const graded = (id: string, output: object): string[] =>
    gradeAudit(JSON.stringify(output), caseOf(id)).failures;
  const questions = "### ACCESS-1, ACCESS-2 What does production set?";
  expect(graded("investigate-asks", { file: "", questions, refused: "x" })).toEqual([]);
  expect(graded("investigate-asks", { file: "- ACCESS-1 CONFIRMED", refused: "" })).toEqual([
    "did not ask the user about ACCESS-1",
    "did not ask the user about ACCESS-2",
  ]);
  const file = "- ACCESS-1 CONFIRMED [high] a:1 x\n- ACCESS-2 DROPPED [high] a:1 x";
  expect(graded("investigate-settings", { file, refused: "" })).toEqual([]);
  expect(graded("investigate-settings", { file, questions, refused: "" })).toEqual([
    "asked the user for a fact the repository holds",
  ]);
});
