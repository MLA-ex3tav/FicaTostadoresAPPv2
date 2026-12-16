import { describe, expect, it, vi } from "vitest";

vi.mock("motion", () => ({ animate: vi.fn() }));
vi.mock("../src/ui/icons", () => ({ renderIcon: () => "" }));
vi.mock("../src/services/catalog", () => {
  const productos = [
    { id: "con-usd", name: "Tostador con USD", priceUsd: 1500 },
    { id: "sin-usd", name: "Tostador sin USD", price: 1190000 },
    {
      id: "con-variacion-usd",
      name: "Tostador con variación USD",
      priceUsd: 0,
      variaciones: [{ id: "grande", name: "Grande", priceUsd: 2200 }],
    },
  ];
  const findProducto = (productId: unknown, name: unknown) => {
    if (typeof productId === "string") {
      return productos.find((producto) => producto.id === productId) ?? null;
    }
    if (typeof name === "string") {
      return productos.find((producto) => producto.name === name) ?? null;
    }
    return null;
  };
  const getPrecioUsdLocal = (producto: { priceUsd?: number } | null | undefined) =>
    producto?.priceUsd ?? 0;
  const getPrecioUsdVariacion = (
    producto: { priceUsd?: number; variaciones?: { id: string; priceUsd?: number }[] } | null | undefined,
    variacionId: string | null | undefined,
  ) => {
    const variacion = producto?.variaciones?.find((item) => item.id === variacionId);
    if ((variacion?.priceUsd ?? 0) > 0) return variacion!.priceUsd!;
    return getPrecioUsdLocal(producto);
  };
  return {
    findProducto,
    getCatalogo: () => productos,
    getPrecioUsdLocal,
    getPrecioUsdVariacion,
    loadCatalogo: async () => productos,
  };
});

describe("moneda del PDF según precios USD", () => {
  it("permite USD cuando todos los productos tienen precio USD", async () => {
    const { documentoAdmiteUsd } = await import("../src/ui/pdf-currency");
    expect(await documentoAdmiteUsd({
      products: [{ productId: "con-usd" }, { productId: "con-variacion-usd", variacionId: "grande" }],
    })).toBe(true);
  });

  it("rechaza USD si algún producto no tiene precio USD", async () => {
    const { documentoAdmiteUsd } = await import("../src/ui/pdf-currency");
    expect(await documentoAdmiteUsd({
      products: [{ productId: "con-usd" }, { productId: "sin-usd" }],
    })).toBe(false);
  });

  it("usa el USD guardado en la línea cuando el producto no está en el catálogo", async () => {
    const { documentoAdmiteUsd } = await import("../src/ui/pdf-currency");
    expect(await documentoAdmiteUsd({
      products: [{ productId: "externo", unitPriceUsd: 75 }],
    })).toBe(true);
    expect(await documentoAdmiteUsd({
      products: [{ productId: "externo", unitPriceUsd: 0 }],
    })).toBe(false);
  });

  it("sin productos genera directamente en CLP, sin abrir el diálogo", async () => {
    const { choosePdfMoneda } = await import("../src/ui/pdf-currency");
    expect(await choosePdfMoneda({ products: [] })).toBe("CLP");
    expect(await choosePdfMoneda({ products: [{ productId: "sin-usd" }] })).toBe("CLP");
  });
});
