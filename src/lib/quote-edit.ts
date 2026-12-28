import { roundMoney, type Moneda } from "./currency";

export interface QuoteCurrencySnapshot {
  moneda?: unknown;
  aplicaIva?: unknown;
  tipoCambio?: unknown;
}

export interface QuoteCurrencyDefaults {
  moneda: Moneda;
  aplicaIva: boolean;
  /** Tipo de cambio listo para el input, o null si no es válido. */
  tipoCambio: string | null;
}

/**
 * Restaura la moneda, el IVA y el tipo de cambio de una cotización guardada.
 * Evita que editar un documento USD lo convierta a CLP sin avisar.
 */
export function quoteCurrencyFromDocument(
  doc: QuoteCurrencySnapshot,
): QuoteCurrencyDefaults {
  const tipo = Number(doc.tipoCambio);

  return {
    moneda: doc.moneda === "USD" ? "USD" : "CLP",
    aplicaIva: doc.aplicaIva !== false,
    tipoCambio: Number.isFinite(tipo) && tipo > 0 ? String(tipo) : null,
  };
}

export interface StoredQuoteLine {
  unitPrice?: unknown;
  unitPriceClp?: unknown;
}

export interface StoredLinePrices {
  storedUnitPriceClp?: number;
  precioManualUsd?: number;
}

/**
 * Congela los importes de una línea existente para que editar la cotización no
 * los recalcule con el catálogo o el tipo de cambio actuales.
 */
export function storedPricesFromLine(
  line: StoredQuoteLine,
  moneda: Moneda,
): StoredLinePrices {
  const usd = Number(line.unitPrice);
  // En un documento en pesos `unitPrice` ya es el precio acordado.
  const clp =
    moneda === "CLP" && Number.isFinite(usd) && usd > 0 ? usd : Number(line.unitPriceClp);
  const prices: StoredLinePrices = {};

  if (Number.isFinite(clp) && clp > 0) {
    prices.storedUnitPriceClp = clp;
  }

  if (moneda === "USD" && Number.isFinite(usd) && usd > 0) {
    prices.precioManualUsd = roundMoney(usd, "USD");
  }

  return prices;
}
