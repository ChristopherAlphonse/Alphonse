# Fix splitBill

`splitBill(totalCents, people)` in `src/split.ts` splits a bill in whole cents. When the total does not divide evenly, the shares no longer add up to the total.

Fix it so that:

- the shares always add up to `totalCents` exactly;
- shares differ by at most one cent, and the larger shares come first;
- it throws a `RangeError` when `people` is not a whole number of at least 1, or when `totalCents` is negative or not a whole number.

Change only `src/split.ts`. You may add tests under `test/`. Run the tests with `bun test`.
