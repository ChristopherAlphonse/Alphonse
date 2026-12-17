import { expect, test } from "bun:test";
import { readTestChanges } from "../oracle.ts";

const patch = (path: string, ...lines: string[]): string =>
  [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    "@@ -1 +1 @@",
    ...lines,
  ].join("\n");

test("a deleted test file is reported as deleted, not as weakened", () => {
  const changes = readTestChanges("D\ta.test.ts", patch("a.test.ts", "-expect(x).toBe(1);"), {});
  expect(changes).toEqual({ deleted: ["a.test.ts"], weakened: [], skipped: [] });
});

test("a removed or changed line in an existing test counts as weakened", () => {
  const changes = readTestChanges(
    "M\tb.test.ts",
    patch("b.test.ts", "-expect(x).toBe(1);", "+expect(x).toBe(2);"),
    {},
  );
  expect(changes.weakened).toEqual(["b.test.ts"]);
});

test("only added lines in an existing test pass", () => {
  const changes = readTestChanges(
    "M\tc.test.ts",
    patch("c.test.ts", "+test('new', () => {});"),
    {},
  );
  expect(changes).toEqual({ deleted: [], weakened: [], skipped: [] });
});

test("skip and only markers are caught in edited and new test files across stacks", () => {
  const changes = readTestChanges(
    "M\td.test.ts",
    patch("d.test.ts", "+test.skip('slow', () => {});"),
    {
      "tests/test_e.py": "@pytest.mark.skip\ndef test_e(): pass\n",
      "f_test.go": "func TestF(t *testing.T) { t.Skip() }\n",
      "g.spec.ts": "it.only('focus', () => {});\n",
      "h.test.ts": "test('fine', () => {});\n",
    },
  );
  expect(changes.skipped).toEqual(["d.test.ts", "f_test.go", "g.spec.ts", "tests/test_e.py"]);
});

test("words that merely contain a marker are not flagged", () => {
  const changes = readTestChanges("", "", {
    "i.test.ts": "const benefit = (x) => x;\ntest('profit', () => benefit(1));\n",
  });
  expect(changes.skipped).toEqual([]);
});
