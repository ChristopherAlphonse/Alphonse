# Remove the repeated line math

`invoiceTotal`, `cartTotal` and `quoteTotal` in `src/orders.ts` each repeat the math for one order line.

Create `src/pricing.ts` that exports `lineAmounts(line: Line, taxRatePercent: number, discountPercent = 0): { net: number; tax: number }`. It returns the line's net amount after the discount and the tax on that net amount, in cents, without rounding. Then make all three functions in `src/orders.ts` use it, so none of them computes a line's net or tax itself.

This is a refactor: every function must return exactly what it returns today, to the cent, for any input. Keep `Line` exported from `src/orders.ts`.

Change only `src/orders.ts` and `src/pricing.ts`. You may add tests under `test/`. Run the tests with `bun test`.
