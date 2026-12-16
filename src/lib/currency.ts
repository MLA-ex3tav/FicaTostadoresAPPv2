/**
 * Utilidades de moneda para cotizaciones y órdenes de trabajo.
 *
 * El catálogo siempre está en CLP. Cuando un documento se emite en USD se
 * guarda el tipo de cambio usado (CLP por 1 USD) y los precios unitarios en
 * USD, de modo que el documento histórico no cambie si se mueve el dólar.
 */

import { parseNumber } from "./number";

export type Moneda = "CLP" | "USD";

/** IVA de documentos en CLP. */
export const IVA_RATE = 0.19;
/** IVA de documentos en USD aplicado sobre el precio neto (21%). */
export const IVA_RATE_USD = 0.21;

const TIPO_CAMBIO_KEY = "fica:usd:tipoCambio";

export function normalizeMoneda(value: unknown): Moneda {
  return typeof value === "string" && value.trim().toUpperCase() === "USD"
    ? "USD"
    : "CLP";
}

/** Redondeo monetario: CLP sin decimales, USD con 2 decimales. */
export function roundMoney(value: number, moneda: Moneda = "CLP"): number {
  if (!Number.isFinite(value)) return 0;
  const factor = moneda === "CLP" ? 1 : 100;
  return Math.round(value * factor) / factor;
}

/** Formato visible: CLP "$ 1.500.000", USD "US$ 1,234.56". */
export function formatMoney(value: number, moneda: Moneda = "CLP"): string {
  const safe = Number.isFinite(value) ? value : 0;

  if (moneda === "USD") {
    return `US$ ${new Intl.NumberFormat("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safe)}`;
  }

  return `$ ${Math.round(safe).toLocaleString("es-CL")}`;
}

/** Tipo de cambio legible: "1 USD = $ 950,25 CLP". */
export function formatTipoCambio(tipoCambio: number): string {
  const safe = Number.isFinite(tipoCambio) && tipoCambio > 0 ? tipoCambio : 0;
  const formatted = new Intl.NumberFormat("es-CL", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
  return `1 USD = $ ${formatted} CLP`;
}

/** Lee un tipo de cambio escrito por el operador ("950,25" o "950.25"). */
export function parseTipoCambio(value: unknown): number | null {
  const parsed = parseNumber(value, NaN);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function convertClpToUsd(clp: number, tipoCambio: number): number {
  if (!Number.isFinite(clp) || !Number.isFinite(tipoCambio) || tipoCambio <= 0) {
    return 0;
  }
  return roundMoney(clp / tipoCambio, "USD");
}

export function convertUsdToClp(usd: number, tipoCambio: number): number {
  if (!Number.isFinite(usd) || !Number.isFinite(tipoCambio) || tipoCambio <= 0) {
    return 0;
  }
  return roundMoney(usd * tipoCambio, "CLP");
}

/** Precio efectivo en la moneda del documento a partir del precio CLP. */
export function priceInMoneda(
  clpPrice: number,
  moneda: Moneda,
  tipoCambio: number | null,
): number {
  if (moneda === "USD") {
    return tipoCambio && tipoCambio > 0
      ? convertClpToUsd(clpPrice, tipoCambio)
      : 0;
  }
  return roundMoney(clpPrice, "CLP");
}

export interface LineaMonetaria {
  unitPrice: number;
  quantity: number;
}

export interface TotalesDocumento {
  subtotal: number;
  neto: number;
  iva: number;
  total: number;
}

/** Etiqueta visible del IVA según la moneda del documento. */
export function ivaLabel(moneda: Moneda = "CLP"): string {
  return moneda === "USD" ? "IVA 21%" : "IVA";
}

/**
 * Totales del documento.
 *
 * - CLP: el precio unitario ya incluye IVA (19%); se desglosa neto + IVA.
 * - USD: el precio unitario incluye IVA 21%; se desglosa neto + IVA.
 * - Exento: no se agrega ni desglosa IVA.
 */
export function computeDocumentTotals(
  lines: LineaMonetaria[],
  moneda: Moneda = "CLP",
  aplicaIva = true,
): TotalesDocumento {
  const subtotal = roundMoney(
    lines.reduce(
      (sum, line) => sum + line.quantity * line.unitPrice,
      0,
    ),
    moneda,
  );

  if (!aplicaIva) {
    return { subtotal, neto: subtotal, iva: 0, total: subtotal };
  }

  if (moneda === "USD") {
    const neto = subtotal;
    const iva = roundMoney(subtotal * IVA_RATE_USD, "USD");
    const total = roundMoney(subtotal + iva, "USD");
    return { subtotal, neto, iva, total };
  }

  const neto = roundMoney(subtotal / (1 + IVA_RATE), moneda);
  const iva = roundMoney(subtotal - neto, moneda);

  return { subtotal, neto, iva, total: subtotal };
}

/** Último tipo de cambio usado en este dispositivo (para precargar el campo). */
export function getLastTipoCambio(): number | null {
  try {
    const raw = localStorage.getItem(TIPO_CAMBIO_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function setLastTipoCambio(value: number): void {
  if (!Number.isFinite(value) || value <= 0) return;
  try {
    localStorage.setItem(TIPO_CAMBIO_KEY, String(value));
  } catch {
    /* almacenamiento no disponible */
  }
}
