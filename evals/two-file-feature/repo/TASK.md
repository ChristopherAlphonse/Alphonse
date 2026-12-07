# Add a low-stock warning

Add a low-stock check to the inventory and show it in the report.

1. In `src/inventory.ts`, add `lowStock(threshold: number): Item[]` to `Inventory`. It returns the items whose quantity is below `threshold` (an item exactly at the threshold is not low), sorted by quantity from lowest to highest, then by SKU. It throws a `RangeError` when `threshold` is negative.
2. In `src/report.ts`, give `formatReport` a second, optional parameter `threshold` with a default of 5. When any item is low, the report ends with a blank line and then one line `Low stock: ` followed by the SKUs of the low items, in `lowStock` order, separated by `, `. When no item is low, the report is exactly as it is today.

Change only `src/inventory.ts` and `src/report.ts`. You may add tests under `test/`. Run the tests with `bun test`.
