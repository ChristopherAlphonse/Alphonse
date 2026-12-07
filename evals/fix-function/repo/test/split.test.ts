import { expect, test } from "bun:test";
import { splitBill } from "../src/split.ts";

test("an even total splits into equal shares", () => {
  expect(splitBill(900, 3)).toEqual([300, 300, 300]);
});
