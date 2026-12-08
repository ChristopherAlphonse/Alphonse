export type Item = { sku: string; name: string; quantity: number };

/** Stock on hand, one entry per SKU. */
export class Inventory {
  private readonly items = new Map<string, Item>();

  add(sku: string, name: string, quantity: number): void {
    const had = this.items.get(sku);
    this.items.set(sku, { sku, name, quantity: (had?.quantity ?? 0) + quantity });
  }

  remove(sku: string, quantity: number): void {
    const had = this.items.get(sku);
    if (!had || had.quantity < quantity) {
      throw new Error(`not enough ${sku} in stock`);
    }
    this.items.set(sku, { ...had, quantity: had.quantity - quantity });
  }

  all(): Item[] {
    return [...this.items.values()];
  }

  lowStock(threshold: number): Item[] {
    if (threshold < 0) {
      throw new RangeError(`threshold must not be negative, got ${threshold}`);
    }
    return this.all()
      .filter((item) => item.quantity < threshold)
      .sort((a, b) => a.quantity - b.quantity || a.sku.localeCompare(b.sku));
  }
}
