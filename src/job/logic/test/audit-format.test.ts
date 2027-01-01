import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { proseLines, quoteProblems, readQuotes, readRulings } from "../audit-format.ts";

const SOURCE = "invoices.ts";
const SOURCE_LINES = 40;
const tree = mkdtempSync(join(tmpdir(), "alphonse-quotes-"));
const file = join(tree, "verified.md");
const numbered = (count: number): string[] =>
  Array.from({ length: count }, (_, index) => `const row${index + 1} = 1;`);
writeFileSync(join(tree, SOURCE), numbered(SOURCE_LINES).join("\n"));
afterAll(() => rmSync(tree, { recursive: true, force: true }));

const ruling = (id: string): string => `- ${id} CONFIRMED [high] ${SOURCE}:2 no owner filter`;
const quote = (range: string, code: string[], marker = "~~~"): string[] => [
  `${marker}${SOURCE}:${range}`,
  ...code,
  marker,
];
function problemsOf(...lines: string[]): string[] {
  writeFileSync(file, lines.join("\n"));
  return quoteProblems(file, tree);
}

test("a ruling may quote up to ten lines, in either fence, and a ruling without a quote passes", () => {
  expect(problemsOf(ruling("A-1"))).toEqual([]);
  expect(problemsOf(ruling("A-1"), ...quote("1-10", numbered(10)))).toEqual([]);
  expect(problemsOf(ruling("A-1"), ...quote("2", ["one"], "```"))).toEqual([]);
  expect(problemsOf(ruling("A-1"), "", ...quote("2-2", ["one"], "  ~~~ts "))).toEqual([]);
});

test("a quote over the cap is refused by its text, its range or the sum of its parts", () => {
  const over = ["A-1: quotes 11 lines, keep the 10 or fewer that prove it"];
  expect(problemsOf(ruling("A-1"), ...quote("1-2", numbered(11)))).toEqual(over);
  expect(problemsOf(ruling("A-1"), ...quote("1-11", ["one"]))).toEqual(over);
  const parts = [...quote("1-6", numbered(6)), ...quote("10-14", numbered(5))];
  expect(problemsOf(ruling("A-1"), ...parts)).toEqual(over);
  expect(
    problemsOf(
      ruling("A-1"),
      ...quote("1-6", numbered(6)),
      ruling("A-2"),
      ...quote("1-6", numbered(6)),
    ),
  ).toEqual([]);
});

test("a quote names real lines and closes its fence", () => {
  expect(problemsOf(ruling("A-1"), ...quote("39-41", ["one"]))).toEqual([
    `A-1: ${SOURCE}:41 is past the end of the file`,
  ]);
  expect(problemsOf(ruling("A-1"), ...quote("5-4", ["one"]))).toEqual([
    "A-1: 5-4 is not a line range",
  ]);
  expect(problemsOf(ruling("A-1"), `~~~${SOURCE}:2-2`, "one", ruling("A-2"))).toEqual([
    "A-1: the fence around its quote is never closed",
  ]);
});

test("a fence that is not a quote of a ruling is left alone, however long", () => {
  const long = numbered(SOURCE_LINES);
  expect(problemsOf(ruling("A-1"), "```ts", ...long, "```")).toEqual([]);
  expect(problemsOf(...quote("1-40", long), ruling("A-1"))).toEqual([]);
  expect(problemsOf(ruling("A-1"), "## Notes on A-2", ...quote("1-40", long))).toEqual([]);
});

test("quoted code never reads as a ruling, even when it holds the other fence", () => {
  const hostile = ["```", ruling("A-9"), "- [lead] RULE-L1 cors x", "## Notes"];
  const text = [ruling("A-1"), ...quote("1-4", hostile), ruling("A-2")];
  expect(problemsOf(...text)).toEqual([]);
  expect(proseLines(file)).toEqual([ruling("A-1"), ruling("A-2")]);
  expect(readRulings(file, ["A-1", "A-2"], tree).problems).toEqual([]);
  expect(readQuotes(text.join("\n")).map(({ id, code }) => ({ id, code }))).toEqual([
    { id: "A-1", code: hostile },
  ]);
});
