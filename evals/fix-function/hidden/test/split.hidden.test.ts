import { expect, test } from "bun:test";
import { splitBill } from "../src/split.ts";

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

test("an uneven total gives the extra cents to the first shares", () => {
  expect(splitBill(1000, 3)).toEqual([334, 333, 333]);
  expect(splitBill(1001, 3)).toEqual([334, 334, 333]);
  expect(splitBill(2, 5)).toEqual([1, 1, 0, 0, 0]);
});

test("shares always add up to the total", () => {
  for (let total = 0; total < 200; total++) {
    for (let people = 1; people < 9; people++) {
      const shares = splitBill(total, people);
      expect(shares).toHaveLength(people);
      expect(sum(shares)).toBe(total);
      expect(Math.max(...shares) - Math.min(...shares)).toBeLessThanOrEqual(1);
    }
  }
});

test("bad input throws a RangeError", () => {
  expect(() => splitBill(100, 0)).toThrow(RangeError);
  expect(() => splitBill(100, -2)).toThrow(RangeError);
  expect(() => splitBill(100, 1.5)).toThrow(RangeError);
  expect(() => splitBill(-1, 2)).toThrow(RangeError);
  expect(() => splitBill(10.5, 2)).toThrow(RangeError);
});
