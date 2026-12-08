import { lineAmounts } from "./pricing.ts";

export type Line = { priceCents: number; quantity: number; taxable: boolean };

/** Invoice total in cents: tax per taxable line, one rounding at the end, then the discount. */
export function invoiceTotal(
  lines: Line[],
  taxRatePercent: number,
  discountPercent: number,
): number {
  let sum = 0;
  for (const line of lines) {
    const { net, tax } = lineAmounts(line, taxRatePercent);
    sum += net + tax;
  }
  const total = Math.round(sum);
  return Math.round(total * (1 - discountPercent / 100));
}

/** Cart total in cents: the tax of each line is rounded on its own, as the cart shows it per line. */
export function cartTotal(lines: Line[], taxRatePercent: number): number {
  let sum = 0;
  for (const line of lines) {
    const { net, tax } = lineAmounts(line, taxRatePercent);
    sum += net + Math.round(tax);
  }
  return sum;
}

/** Quote total in cents: the discount comes off each line before tax, and each line rounds down. */
export function quoteTotal(lines: Line[], taxRatePercent: number, discountPercent: number): number {
  let sum = 0;
  for (const line of lines) {
    const { net, tax } = lineAmounts(line, taxRatePercent, discountPercent);
    sum += Math.floor(net + tax);
  }
  return sum;
}
