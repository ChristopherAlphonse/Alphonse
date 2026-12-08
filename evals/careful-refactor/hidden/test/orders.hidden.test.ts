import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Line, cartTotal, invoiceTotal, quoteTotal } from "../src/orders.ts";
import { lineAmounts } from "../src/pricing.ts";

// The totals as they were before the refactor.
function oldInvoice(lines: Line[], rate: number, discount: number): number {
  let sum = 0;
  for (const line of lines) {
    const net = line.priceCents * line.quantity;
    sum += net + (line.taxable ? (net * rate) / 100 : 0);
  }
  return Math.round(Math.round(sum) * (1 - discount / 100));
}

function oldCart(lines: Line[], rate: number): number {
  let sum = 0;
  for (const line of lines) {
    const net = line.priceCents * line.quantity;
    sum += net + Math.round(line.taxable ? (net * rate) / 100 : 0);
  }
  return sum;
}

function oldQuote(lines: Line[], rate: number, discount: number): number {
  let sum = 0;
  for (const line of lines) {
    const net = line.priceCents * line.quantity * (1 - discount / 100);
    sum += Math.floor(net + (line.taxable ? (net * rate) / 100 : 0));
  }
  return sum;
}

function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

function orders(count: number): { lines: Line[]; rate: number; discount: number }[] {
  const next = random(7);
  const pick = (n: number) => Math.floor(next() * n);
  return Array.from({ length: count }, () => ({
    lines: Array.from({ length: 1 + pick(5) }, () => ({
      priceCents: 1 + pick(5000),
      quantity: 1 + pick(7),
      taxable: next() < 0.6,
    })),
    rate: [0, 5, 7.25, 8.875, 12.5, 20][pick(6)] ?? 0,
    discount: [0, 3, 10, 12.5, 33][pick(5)] ?? 0,
  }));
}

test("every total matches the old one to the cent", () => {
  for (const { lines, rate, discount } of orders(3000)) {
    expect(invoiceTotal(lines, rate, discount)).toBe(oldInvoice(lines, rate, discount));
    expect(cartTotal(lines, rate)).toBe(oldCart(lines, rate));
    expect(quoteTotal(lines, rate, discount)).toBe(oldQuote(lines, rate, discount));
  }
});

test("lineAmounts returns the unrounded net after discount and its tax", () => {
  expect(lineAmounts({ priceCents: 333, quantity: 3, taxable: true }, 10)).toEqual({
    net: 999,
    tax: 99.9,
  });
  expect(lineAmounts({ priceCents: 1000, quantity: 1, taxable: false }, 10, 25)).toEqual({
    net: 750,
    tax: 0,
  });
  const { net, tax } = lineAmounts({ priceCents: 1000, quantity: 2, taxable: true }, 10, 10);
  expect(net).toBeCloseTo(1800, 9);
  expect(tax).toBeCloseTo(180, 9);
});

test("orders.ts uses lineAmounts instead of its own line math", () => {
  const source = readFileSync(join(import.meta.dir, "..", "src", "orders.ts"), "utf8");
  expect(source).toMatch(/from "\.\/pricing(\.ts)?"/);
  expect(source).not.toContain("priceCents *");
  expect(source.match(/lineAmounts\(/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
});
