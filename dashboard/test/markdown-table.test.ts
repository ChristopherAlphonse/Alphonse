import { expect, test } from "bun:test";
import { hasLongCode, isTableStart, parseTable, splitTableCells } from "@/lib/markdown-table.ts";

const parse = (...lines: string[]) => parseTable(lines, 0);

test("a pipe inside inline code stays in its cell", () => {
  expect(splitTableCells("| `a | b` | union |")).toEqual(["`a | b`", "union"]);
  expect(splitTableCells(String.raw`| \`a \| b\` | x \| y |`.replaceAll("\\`", "`"))).toEqual([
    "`a | b`",
    "x | y",
  ]);
});

test("outer pipes are optional and empty cells keep their place", () => {
  expect(splitTableCells("a | b")).toEqual(["a", "b"]);
  expect(splitTableCells("| a |  | c |")).toEqual(["a", "", "c"]);
  expect(splitTableCells("|  | b |")).toEqual(["", "b"]);
});

test("every row has one cell per header column and no text is dropped", () => {
  const table = parse("| A | B |", "| --- | --- |", "| 1 |", "| 1 | 2 | 3 |");
  expect(table.rows).toEqual([
    ["1", ""],
    ["1", "2 | 3"],
  ]);
});

test("the separator row sets each column's alignment", () => {
  const table = parse("| A | B | C | D |", "| --- | :-- | :-: | --: |");
  expect(table.alignments).toEqual(["", "", "center", "right"]);
});

test("a last row with one value and no pipe stays in the table", () => {
  const table = parse("| A | B |", "| --- | --- |", "| 1 | 2 |", "SKU-1004", "", "After.");
  expect(table.rows).toEqual([
    ["1", "2"],
    ["SKU-1004", ""],
  ]);
  expect(table.lineAfterTable).toBe(4);
});

test.each(["## Next", "- item", "1. item", "> quote", "```ts", "---"])(
  "a table ends where another block starts: %s",
  (line) => {
    expect(parse("| A |", "| --- |", "| 1 |", line).lineAfterTable).toBe(3);
  },
);

test("only code too long for a narrow column is marked long", () => {
  expect(hasLongCode("`SKU-1001`")).toBe(false);
  expect(hasLongCode("see `src/reports/export.ts`")).toBe(true);
  expect(hasLongCode("plain text that is long")).toBe(false);
});

test("a table ends at a blank line", () => {
  const table = parse("| A |", "| --- |", "| 1 |", "", "| 2 |");
  expect(table.rows).toEqual([["1"]]);
  expect(table.lineAfterTable).toBe(3);
});

test("a table starts at a header above a separator, not above a rule", () => {
  expect(isTableStart(["| A | B |", "| --- | --- |"], 0)).toBe(true);
  expect(isTableStart(["either a | b", "---"], 0)).toBe(false);
  expect(isTableStart(["| A | B |"], 0)).toBe(false);
  expect(isTableStart(["| A |", ""], 0)).toBe(false);
});
