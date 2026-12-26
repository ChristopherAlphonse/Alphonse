import { expect, test } from "bun:test";
import { hasPolishWork } from "../polish-check.ts";

const isTest = (path: string) => path.startsWith("test/");
const work = (path: string, ...added: string[]) =>
  hasPolishWork([{ path, added, removed: [] }], isTest);

test("clean code has nothing to polish", () => {
  for (const line of [
    "export const total = (items: number[]): number => items.reduce((sum, item) => sum + item, 0);",
    'const link = "https://example.invalid/a/2";',
    "const RETRY_LIMIT = 5;",
    "export const TIMEOUT_MS: number = 30_000;",
    "if (!user || !tenant) {",
    "  return index + 1;",
    "const v2 = item2.next;",
    "private #count = 0;",
  ]) {
    expect(`${line} ${work("src/a.ts", line)}`).toBe(`${line} false`);
  }
  expect(work("src/a.py", "def total(items):\n    return sum(items)")).toBe(false);
});

test("an added comment is work, in any language and in tests", () => {
  for (const [path, line] of [
    ["src/a.ts", "// adds the totals"],
    ["src/a.ts", "const a = b; // why"],
    ["src/a.ts", "/** Adds. */"],
    ["src/a.ts", " * @param items the items"],
    ["src/a.tsx", "{/* the row */}"],
    ["src/a.vue", "<!-- row -->"],
    ["src/a.py", "total = 0  # start"],
    ["src/a.py", '    """Adds."""'],
    ["src/a.rb", "# adds"],
    ["test/a.test.ts", "// arrange"],
  ] as const) {
    expect(`${line} ${work(path, line)}`).toBe(`${line} true`);
  }
});

test("a number with no name is work in source, and expected values in tests are not", () => {
  expect(work("src/a.ts", "return amount * 100;")).toBe(true);
  expect(work("src/a.ts", "sleep(0.5);")).toBe(true);
  expect(work("src/a.ts", "return parts[2];")).toBe(true);
  expect(work("test/a.test.ts", "expect(total).toBe(1250);")).toBe(false);
});

test("a condition that joins three parts is work, on one line or several", () => {
  expect(work("src/a.ts", "if (!a || !b || !c) {")).toBe(true);
  expect(work("src/a.ts", "if (\n  isReady(a) &&\n  b &&\n  c\n) {")).toBe(true);
  expect(work("src/a.py", "if a and b and c:")).toBe(true);
});

test("a change with no source or test file has nothing to polish", () => {
  expect(hasPolishWork([], isTest)).toBe(false);
});
