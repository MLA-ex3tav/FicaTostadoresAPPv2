import { describe, expect, it } from "vitest";
import {
  quoteCurrencyFromDocument,
  storedPricesFromLine,
} from "../src/lib/quote-edit";

describe("edición de cotizaciones", () => {
  it("restaura moneda, IVA y tipo de cambio de un documento USD", () => {
    expect(
      quoteCurrencyFromDocument({ moneda: "USD", aplicaIva: false, tipoCambio: 950 }),
    ).toEqual({ moneda: "USD", aplicaIva: false, tipoCambio: "950" });
  });

  it("usa CLP e IVA por defecto en documentos antiguos", () => {
    expect(quoteCurrencyFromDocument({})).toEqual({
      moneda: "CLP",
      aplicaIva: true,
      tipoCambio: null,
    });
    expect(
      quoteCurrencyFromDocument({ moneda: "CLP", tipoCambio: 0 }),
    ).toEqual({ moneda: "CLP", aplicaIva: true, tipoCambio: null });
  });

  it("congela el precio CLP guardado", () => {
    expect(storedPricesFromLine({ unitPriceClp: 1_190_000 }, "CLP")).toEqual({
      storedUnitPriceClp: 1_190_000,
    });
  });

  it("en pesos manda el precio acordado sobre el equivalente guardado", () => {
    expect(
      storedPricesFromLine({ unitPrice: 1_000_000, unitPriceClp: 1_190_000 }, "CLP"),
    ).toEqual({ storedUnitPriceClp: 1_000_000 });
    expect(storedPricesFromLine({ unitPrice: 1_000_000 }, "CLP")).toEqual({
      storedUnitPriceClp: 1_000_000,
    });
  });

  it("congela el precio USD y el CLP equivalente", () => {
    expect(
      storedPricesFromLine(
        { unitPrice: 1252.63, unitPriceClp: 1_190_000 },
        "USD",
      ),
    ).toEqual({
      storedUnitPriceClp: 1_190_000,
      precioManualUsd: 1252.63,
    });
  });

  it("ignora importes vacíos o inválidos", () => {
    expect(storedPricesFromLine({}, "USD")).toEqual({});
    expect(
      storedPricesFromLine({ unitPrice: 0, unitPriceClp: -5 }, "USD"),
    ).toEqual({});
    expect(
      storedPricesFromLine({ unitPrice: "no", unitPriceClp: null }, "CLP"),
    ).toEqual({});
  });
});
