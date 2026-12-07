import { expect, test } from "bun:test";
import { cartTotal, invoiceTotal, quoteTotal } from "../src/orders.ts";

const lines = [
  { priceCents: 1000, quantity: 2, taxable: true },
  { priceCents: 500, quantity: 1, taxable: false },
];

test("totals agree when nothing needs rounding", () => {
  expect(invoiceTotal(lines, 10, 0)).toBe(2700);
  expect(cartTotal(lines, 10)).toBe(2700);
  expect(quoteTotal(lines, 10, 0)).toBe(2700);
});
