import type { Line } from "./orders.ts";

/** A line's net amount after the discount and the tax on it, in cents, unrounded. */
export function lineAmounts(
  line: Line,
  taxRatePercent: number,
  discountPercent = 0,
): { net: number; tax: number } {
  const net = line.priceCents * line.quantity * (1 - discountPercent / 100);
  return { net, tax: line.taxable ? (net * taxRatePercent) / 100 : 0 };
}
