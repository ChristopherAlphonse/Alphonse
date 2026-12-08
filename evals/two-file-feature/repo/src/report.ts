import type { Inventory } from "./inventory.ts";

/** A plain-text stock report, one line per item, sorted by SKU. */
export function formatReport(inventory: Inventory): string {
  const lines = inventory
    .all()
    .sort((a, b) => a.sku.localeCompare(b.sku))
    .map((item) => `${item.sku}  ${item.name}: ${item.quantity}`);
  return lines.join("\n");
}
