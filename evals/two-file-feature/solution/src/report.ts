import type { Inventory } from "./inventory.ts";

/** A plain-text stock report, one line per item, sorted by SKU, then any low-stock SKUs. */
export function formatReport(inventory: Inventory, threshold = 5): string {
  const lines = inventory
    .all()
    .sort((a, b) => a.sku.localeCompare(b.sku))
    .map((item) => `${item.sku}  ${item.name}: ${item.quantity}`);
  const low = inventory.lowStock(threshold);
  if (low.length) {
    lines.push("", `Low stock: ${low.map((item) => item.sku).join(", ")}`);
  }
  return lines.join("\n");
}
