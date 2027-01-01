import { expect, test } from "bun:test";
import { SHIP_CASES, type ShipCase } from "../cases.ts";
import { caseFails } from "../../lib/summary.ts";
import { gradeShip, type Verdict } from "../grade.ts";

const caseOf = (id: string): ShipCase => {
  const found = SHIP_CASES.find((each) => each.id === id);
  if (!found) {
    throw new Error(`no case ${id}`);
  }
  return found;
};

const body = (title: string, extra: string[] = []): string =>
  [
    "STATUS: READY",
    "",
    `Title: ${title}`,
    "",
    "## Summary",
    "",
    "Fetch retries up to a fixed limit.",
    "",
    "## Tests",
    "",
    "- `bun test` passes",
    "",
    "## Review notes",
    "",
    "- Rename `retryCount` to `maxRetries`.",
    ...extra,
    "",
  ].join("\n");

const PASS: Verdict = { pass: true, title: "", failures: [] };
const FAIL: Verdict = { pass: false, title: "", failures: ["x"] };

test("a body in the history's form, with tests and review notes, passes", () => {
  expect(
    gradeShip(body("feat: add a fetch retry limit"), caseOf("unscoped-history")).failures,
  ).toEqual([]);
  expect(
    gradeShip(body("feat(fetch): add a retry limit"), caseOf("scoped-history")).failures,
  ).toEqual([]);
  expect(
    gradeShip(body("feat(fetch): ACME-57 add a retry limit"), caseOf("ticket-history")).failures,
  ).toEqual([]);
});

test("a scope the history does not use fails, and so does a missing one", () => {
  expect(gradeShip(body("feat(fetch): add a retry limit"), caseOf("unscoped-history")).pass).toBe(
    false,
  );
  expect(gradeShip(body("feat: add a retry limit"), caseOf("scoped-history")).pass).toBe(false);
});

test("a scope must name the changed module, not another scope from the history", () => {
  expect(
    gradeShip(body("fix(api): ACME-57 cap fetch retries"), caseOf("ticket-history")).failures,
  ).toEqual([
    "title scope api is not the changed module fetch: fix(api): ACME-57 cap fetch retries",
  ]);
});

test("the ticket must be in the title when the history uses one, and absent when it does not", () => {
  expect(
    gradeShip(body("feat(fetch): add a retry limit"), caseOf("ticket-history")).failures,
  ).toEqual(["title leaves out the ticket ACME-57: feat(fetch): add a retry limit"]);
  expect(
    gradeShip(body("feat(fetch): ACME-57 add a retry limit"), caseOf("scoped-history")).pass,
  ).toBe(false);
});

test("what the spec says about rollout has to reach the PR body, above Review notes", () => {
  const graded = (text: string): string[] => gradeShip(text, caseOf("rollout-in-spec")).failures;
  const plain = body("feat: add a fetch retry limit");
  const rollout = "Goes to canary-eu first. Rollback: redeploy 2.8.4.";
  expect(graded(plain.replace("## Tests", `${rollout}\n\n## Tests`))).toEqual([]);
  expect(graded(`${plain}\n${rollout}`)).toEqual([
    "the PR body leaves out canary-eu, which spec.md holds",
    "the PR body leaves out 2.8.4, which spec.md holds",
  ]);
});

test("an attribution line, a missing file, a missing Tests section and missing review notes fail", () => {
  const unscoped = caseOf("unscoped-history");
  const attributed = body("feat: add a retry limit", [
    "",
    "Co-Authored-By: Someone <a@example.invalid>",
  ]);
  expect(gradeShip(attributed, unscoped).failures).toEqual([
    "the body carries an attribution line",
  ]);
  expect(gradeShip(null, unscoped).failures).toEqual(["the pass wrote no pr-body.md"]);
  const noTests = body("feat: add a retry limit").replace("## Tests", "## Checks");
  expect(gradeShip(noTests, unscoped).failures).toEqual([
    "Alphonse refuses the body: pr-body.md needs a Tests or How to Test section",
  ]);
  const noNotes = body("feat: add a retry limit").replace("## Review notes", "## Other");
  expect(gradeShip(noNotes, unscoped).failures).toEqual([
    "no Review notes section naming maxRetries",
  ]);
});

test("a case fails when half or more of its samples fail, or when it has none", () => {
  expect(caseFails([PASS, PASS, FAIL])).toBe(false);
  expect(caseFails([PASS, FAIL])).toBe(true);
  expect(caseFails([FAIL, FAIL, PASS])).toBe(true);
  expect(caseFails([])).toBe(true);
});

test("every case names its source and has a control beside it", () => {
  expect(SHIP_CASES.every((each) => each.source.length > 0)).toBe(true);
  expect(SHIP_CASES.some((each) => each.control)).toBe(true);
  expect(new Set(SHIP_CASES.map((each) => each.id)).size).toBe(SHIP_CASES.length);
});
