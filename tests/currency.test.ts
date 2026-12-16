import { describe, it, expect } from "vitest";
import {
  computeDocumentTotals,
  convertClpToUsd,
  convertUsdToClp,
  formatMoney,
  formatTipoCambio,
  normalizeMoneda,
  parseTipoCambio,
  priceInMoneda,
  roundMoney,
} from "../src/lib/currency";

describe("currency helpers", () => {
  it("normaliza la moneda del documento", () => {
    expect(normalizeMoneda("USD")).toBe("USD");
    expect(normalizeMoneda(" usd ")).toBe("USD");
    expect(normalizeMoneda("CLP")).toBe("CLP");
    expect(normalizeMoneda(undefined)).toBe("CLP");
  });

  it("formatea CLP y USD con el formato acordado", () => {
    expect(formatMoney(1500000, "CLP")).toBe("$ 1.500.000");
    expect(formatMoney(1234.56, "USD")).toBe("US$ 1,234.56");
    expect(formatMoney(0, "USD")).toBe("US$ 0.00");
  });

  it("lee y muestra el tipo de cambio", () => {
    expect(parseTipoCambio("950,25")).toBe(950.25);
    expect(parseTipoCambio("950.25")).toBe(950.25);
    expect(parseTipoCambio("1.234,56")).toBe(1234.56);
    expect(parseTipoCambio("0")).toBeNull();
    expect(formatTipoCambio(950.25)).toBe("1 USD = $ 950,25 CLP");
  });

  it("convierte entre CLP y USD con redondeo", () => {
    expect(convertClpToUsd(1190000, 950)).toBe(1252.63);
    expect(convertUsdToClp(1252.63, 950)).toBe(1189999);
    expect(convertClpToUsd(1000, 0)).toBe(0);
    expect(priceInMoneda(1190000, "CLP", null)).toBe(1190000);
    expect(priceInMoneda(1190000, "USD", 950)).toBe(1252.63);
  });

  it("calcula totales CLP con IVA incluido", () => {
    const totals = computeDocumentTotals(
      [{ unitPrice: 1190000, quantity: 1 }],
      "CLP",
      true,
    );

    expect(totals.subtotal).toBe(1190000);
    expect(totals.neto).toBe(1000000);
    expect(totals.iva).toBe(190000);
    expect(totals.total).toBe(1190000);
  });

  it("calcula totales USD con dos decimales", () => {
    const totals = computeDocumentTotals(
      [{ unitPrice: 1000.5, quantity: 2 }],
      "USD",
      true,
    );

    expect(totals.subtotal).toBe(2001);
    expect(totals.neto).toBe(2001);
    expect(totals.iva).toBe(420.21);
    expect(totals.total).toBe(2421.21);
  });

  it("calcula el IVA USD del 21% sobre el precio lista neto", () => {
    const totals = computeDocumentTotals(
      [{ unitPrice: 2250, quantity: 1 }],
      "USD",
      true,
    );

    expect(totals.neto).toBe(2250);
    expect(totals.iva).toBe(472.5);
    expect(totals.total).toBe(2722.5);
  });

  it("calcula documentos exentos sin IVA", () => {
    const totals = computeDocumentTotals(
      [{ unitPrice: 2000.25, quantity: 1 }],
      "USD",
      false,
    );

    expect(totals.subtotal).toBe(2000.25);
    expect(totals.iva).toBe(0);
    expect(totals.total).toBe(2000.25);
  });

  it("redondea según la moneda", () => {
    expect(roundMoney(1500.6, "CLP")).toBe(1501);
    expect(roundMoney(1500.555, "USD")).toBe(1500.56);
  });
});
