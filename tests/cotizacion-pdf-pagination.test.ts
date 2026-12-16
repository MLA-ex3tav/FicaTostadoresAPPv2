import { describe, it, expect, vi } from "vitest";

vi.mock("../src/services/document-storage", () => ({ guardarPdfEnBackup: vi.fn() }));
vi.mock("../src/lib/pdf-image", () => ({ imageDataUrl: vi.fn(async () => null) }));
vi.mock("../src/services/catalog", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/services/catalog")>();
  return {
    ...actual,
    getCatalogo: vi.fn(() => []),
    loadCatalogo: vi.fn(async () => []),
  };
});

import { generarCotizacionPdf } from "../src/services/cotizacion-pdf";

function makeItem(count: number, longName: boolean) {
  return {
    id: "COT-TEST",
    folio: "CO 99999",
    estado: "pendiente",
    createdAt: new Date().toISOString(),
    clientName: "Cliente Prueba",
    clientRut: "11.111.111-1",
    clientPhone: "+56 9 1234 5678",
    clientEmail: "cliente@test.cl",
    clientAddress: "Calle 123",
    clientComuna: "Temuco",
    message: "Cotizacion de prueba para validar paginacion.",
    products: Array.from({ length: count }, (_, i) => ({
      productId: "P" + i,
      name: longName
        ? "ENFRIADOR PARA GRANOS, CAP. 10 KG. DE ACERO INOXIDABLE CON PALETAS REVOLVEDORAS " + (i + 1)
        : "PRODUCTO " + (i + 1),
      quantity: 1,
      price: 100000,
    })),
  } as never;
}

async function pagesOf(count: number, longName: boolean): Promise<{ pages: number; text: string }> {
  if (!URL.createObjectURL) {
    (URL as unknown as { createObjectURL: () => string }).createObjectURL = () => "blob:test";
  }
  const pdf = await generarCotizacionPdf(makeItem(count, longName), "CLP");
  const bytes = new Uint8Array(await pdf.blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  const pages = (s.match(/\/Type\s*\/Page[^s]/g) || []).length;
  return { pages, text: s };
}

describe("PDF paginacion cierre", () => {
  it("10 productos con nombre largo caben en 1 hoja", async () => {
    const { pages } = await pagesOf(10, true);
    expect(pages).toBe(1);
  });

  it("11 productos con nombre largo pasan el cierre a una hoja nueva", async () => {
    const { pages } = await pagesOf(11, true);
    expect(pages).toBe(2);
  });

  it("14, 20 y 25 productos no revientan y agregan hojas", async () => {
    expect((await pagesOf(14, true)).pages).toBeGreaterThanOrEqual(2);
    expect((await pagesOf(20, true)).pages).toBeGreaterThanOrEqual(2);
    expect((await pagesOf(25, false)).pages).toBeGreaterThanOrEqual(2);
  });
});
