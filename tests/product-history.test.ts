import { describe, it, expect } from "vitest";
import {
  snapshotProducto,
  type ProductoSnapshot,
} from "../src/services/product-history";

describe("Product history and change tracking", () => {
  it("generates correct snapshot for complete product", () => {
    const raw = {
      id: "prod-1",
      name: "Tostador Fica 1kg",
      modelo: "F-1000",
      serie: "Pro",
      listPrice: 2500000,
      catalog: "tostadores",
      category: "comercial",
      capacity: "1 kg",
      isOutOfStock: false,
      isFeatured: true,
      variaciones: [{ id: "v1", name: "Gas LP", price: 2500000 }],
    };

    const snap = snapshotProducto(raw);
    expect(snap.name).toBe("Tostador Fica 1kg");
    expect(snap.modelo).toBe("F-1000");
    expect(snap.precio).toBe(2500000);
    expect(snap.isFeatured).toBe(true);
    expect(snap.isOutOfStock).toBe(false);
    expect(snap.variaciones).toContain("Gas LP");
  });

  it("handles empty or null product gracefully", () => {
    const emptySnap = snapshotProducto(null);
    expect(emptySnap.name).toBe("");
    expect(emptySnap.precio).toBe(0);
    expect(emptySnap.isOutOfStock).toBe(false);
  });
});
