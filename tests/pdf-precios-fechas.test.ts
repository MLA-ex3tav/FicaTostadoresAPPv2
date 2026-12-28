import { beforeEach, describe, expect, it, vi } from "vitest";
import { precioGuardado } from "../src/lib/precio-linea";

const textos: string[] = [];
vi.mock("jspdf", async (importOriginal) => {
  const actual = await importOriginal<typeof import("jspdf")>();
  class Espia extends actual.jsPDF {
    constructor(options?: never) {
      super(options);
      const original = this.text.bind(this);
      this.text = ((value: string | string[], ...rest: never[]) => {
        textos.push(...[value].flat());
        return (original as (...args: unknown[]) => unknown)(value, ...rest);
      }) as never;
    }
  }
  return { ...actual, jsPDF: Espia };
});
vi.mock("../src/lib/pdf-image", () => ({ imageDataUrl: vi.fn(async () => null) }));
vi.mock("../src/services/document-storage", () => ({ guardarPdfEnBackup: vi.fn() }));

const PRODUCTO = { id: "p1", name: "Tostador", price: 9_000_000, priceUsd: 9000 };
vi.mock("../src/services/catalog", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/services/catalog")>();
  return {
    ...actual,
    getCatalogo: () => [PRODUCTO],
    loadCatalogo: async () => [PRODUCTO],
    findProducto: () => PRODUCTO,
  };
});

import { generarCotizacionPdf } from "../src/services/cotizacion-pdf";
import { generarOtPdf } from "../src/services/ot-pdf";

const doc = (products: unknown[], extra: object = {}) =>
  ({ id: "x", folio: "CO 1", folioOt: "OT 1", clientName: "Ana", fechaEmision: "2025-03-04", products, ...extra }) as never;
const linea = (extra: object = {}) => ({ productId: "p1", name: "Tostador", quantity: 2, ...extra });

beforeEach(() => {
  textos.length = 0;
  URL.createObjectURL ??= () => "blob:test";
});

describe("precio guardado de una línea", () => {
  it("respeta la moneda del documento", () => {
    const usd = { unitPrice: 1250.5, unitPriceClp: 1_189_000 };
    expect(precioGuardado(usd, "USD", "USD")).toBe(1250.5);
    expect(precioGuardado(usd, "USD", "CLP")).toBe(1_189_000);
    expect(precioGuardado({ unitPrice: 5_000_000, unitPriceClp: 4 }, "CLP", "CLP")).toBe(5_000_000);
    expect(precioGuardado({ unitPrice: 5_000_000 }, undefined, "USD")).toBeNull();
  });

  it("sin precio devuelve null para usar el catálogo", () => {
    expect(precioGuardado({ unitPrice: 0 }, "CLP", "CLP")).toBeNull();
    expect(precioGuardado(null, "CLP", "CLP")).toBeNull();
  });
});

describe.each([
  ["cotización", generarCotizacionPdf],
  ["OT", generarOtPdf],
])("PDF de %s", (_nombre, generar) => {
  it("usa el precio acordado aunque el catálogo haya cambiado", async () => {
    await generar(doc([linea({ unitPrice: 5_000_000 })]), "CLP");
    expect(textos).toContain("$ 5.000.000");
    expect(textos).toContain("$ 10.000.000");
    expect(textos.join(" ")).not.toContain("9.000.000");
  });

  it("recurre al catálogo si la línea no guarda precio", async () => {
    await generar(doc([linea()]), "CLP");
    expect(textos).toContain("$ 9.000.000");
  });

  it("no imprime dólares como pesos en un documento USD", async () => {
    const usd = doc([linea({ unitPrice: 5000, unitPriceClp: 4_750_000 })], { moneda: "USD" });
    await generar(usd, "CLP");
    expect(textos).toContain("$ 4.750.000");
    textos.length = 0;
    await generar(usd, "USD");
    expect(textos).toContain("US$ 5,000.00");
  });
});

describe("fechas del PDF", () => {
  it("la emisión es la del documento, no la de hoy", async () => {
    await generarCotizacionPdf(doc([linea()]), "CLP");
    expect(textos.join(" ")).toContain("04-03-2025");
  });

  it("la OT muestra entrega, despacho y abonos como DD/MM/AAAA", async () => {
    await generarOtPdf(doc([linea()], {
      fechaEntrega: "2025-04-20",
      fechaDespacho: "2025-04-22",
      pagos: [{ id: "a", fecha: "2025-03-10", monto: 1000 }],
    }), "CLP");
    for (const fecha of ["04/03/2025", "20/04/2025", "22/04/2025", "10/03/2025"]) {
      expect(textos).toContain(fecha);
    }
    expect(textos.join(" ")).not.toMatch(/2025-0/);
  });

  it("deja intacto un texto libre", async () => {
    await generarOtPdf(doc([linea()], { fechaEntrega: "20 días hábiles" }), "CLP");
    expect(textos).toContain("20 DÍAS HÁBILES");
  });
});
