import { describe, it, expect } from "vitest";
import {
  computeDocumentTotals,
  ivaLabel,
  roundMoney,
} from "../src/lib/currency";

describe("totales de documentos (cotización y OT)", () => {
  it("CLP: desglosa neto e IVA 19% desde un precio con IVA incluido", () => {
    const totals = computeDocumentTotals(
      [{ unitPrice: 1190000, quantity: 1 }],
      "CLP",
      true,
    );

    expect(totals).toEqual({
      subtotal: 1190000,
      neto: 1000000,
      iva: 190000,
      total: 1190000,
    });
  });

  it("CLP: suma varias líneas y el neto más IVA da el total", () => {
    const totals = computeDocumentTotals(
      [
        { unitPrice: 1500000, quantity: 2 },
        { unitPrice: 500000, quantity: 1 },
      ],
      "CLP",
      true,
    );

    expect(totals.total).toBe(3500000);
    expect(totals.neto + totals.iva).toBe(totals.total);
  });

  it("USD: el precio es neto y se agrega IVA 21%", () => {
    const totals = computeDocumentTotals(
      [{ unitPrice: 100, quantity: 2 }],
      "USD",
      true,
    );

    expect(totals.subtotal).toBe(200);
    expect(totals.neto).toBe(200);
    expect(totals.iva).toBe(42);
    expect(totals.total).toBe(242);
  });

  it("exento: no agrega ni desglosa IVA", () => {
    const totals = computeDocumentTotals(
      [{ unitPrice: 500, quantity: 1 }],
      "USD",
      false,
    );

    expect(totals).toEqual({
      subtotal: 500,
      neto: 500,
      iva: 0,
      total: 500,
    });
  });

  it("mantención: usa la misma función con una sola línea", () => {
    const totals = computeDocumentTotals(
      [{ unitPrice: 85000, quantity: 1 }],
      "CLP",
      true,
    );

    expect(totals.subtotal).toBe(85000);
    expect(totals.neto).toBe(roundMoney(85000 / 1.19, "CLP"));
    expect(totals.iva).toBe(85000 - totals.neto);
    expect(totals.total).toBe(85000);
  });

  it("mantención en USD: el total incluye el 21% igual que el servidor", () => {
    const totals = computeDocumentTotals(
      [{ unitPrice: 1000, quantity: 1 }],
      "USD",
      true,
    );

    expect(totals.total).toBe(1210);
    expect(totals.neto).toBe(1000);
  });

  it("la etiqueta del IVA depende de la moneda", () => {
    expect(ivaLabel("CLP")).toBe("IVA");
    expect(ivaLabel("USD")).toBe("IVA 21%");
  });
});
