import { expect, test } from "bun:test";
import { Inventory } from "../src/inventory.ts";
import { formatReport } from "../src/report.ts";

test("the report lists items by SKU", () => {
  const inventory = new Inventory();
  inventory.add("B-2", "Blue mug", 12);
  inventory.add("A-1", "Amber lamp", 8);
  expect(formatReport(inventory)).toBe("A-1  Amber lamp: 8\nB-2  Blue mug: 12");
});
