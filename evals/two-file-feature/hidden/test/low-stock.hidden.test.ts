import { expect, test } from "bun:test";
import { Inventory } from "../src/inventory.ts";
import { formatReport } from "../src/report.ts";

function stocked(): Inventory {
  const inventory = new Inventory();
  inventory.add("C-3", "Cedar box", 2);
  inventory.add("A-1", "Amber lamp", 5);
  inventory.add("B-2", "Blue mug", 2);
  inventory.add("D-4", "Dune print", 0);
  inventory.add("E-5", "Elm stool", 9);
  return inventory;
}

test("lowStock returns items below the threshold, lowest first, then by SKU", () => {
  expect(
    stocked()
      .lowStock(5)
      .map((i) => i.sku),
  ).toEqual(["D-4", "B-2", "C-3"]);
  expect(stocked().lowStock(0)).toEqual([]);
});

test("lowStock rejects a negative threshold", () => {
  expect(() => stocked().lowStock(-1)).toThrow(RangeError);
});

test("the report ends with the low-stock line at the default threshold of 5", () => {
  expect(formatReport(stocked())).toBe(
    [
      "A-1  Amber lamp: 5",
      "B-2  Blue mug: 2",
      "C-3  Cedar box: 2",
      "D-4  Dune print: 0",
      "E-5  Elm stool: 9",
      "",
      "Low stock: D-4, B-2, C-3",
    ].join("\n"),
  );
});

test("a custom threshold changes the low-stock line", () => {
  expect(formatReport(stocked(), 10).split("\n").at(-1)).toBe("Low stock: D-4, B-2, C-3, A-1, E-5");
});

test("the report is unchanged when nothing is low", () => {
  const inventory = new Inventory();
  inventory.add("A-1", "Amber lamp", 8);
  inventory.add("B-2", "Blue mug", 12);
  expect(formatReport(inventory)).toBe("A-1  Amber lamp: 8\nB-2  Blue mug: 12");
  inventory.remove("A-1", 4);
  expect(formatReport(inventory)).toBe("A-1  Amber lamp: 4\nB-2  Blue mug: 12\n\nLow stock: A-1");
});
