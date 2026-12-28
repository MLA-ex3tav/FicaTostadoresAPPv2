import type { Moneda } from "./currency";
import { parseNumber } from "./number";

function primerPrecio(...values: unknown[]): number | null {
  for (const value of values) {
    const precio = parseNumber(value, 0);
    if (precio > 0) return precio;
  }
  return null;
}

/**
 * Precio unitario acordado que quedó guardado en la línea de un documento.
 * Manda sobre el catálogo: si un producto cambia de precio, las cotizaciones y
 * OT ya emitidas conservan el suyo. Devuelve null si la línea no guarda un
 * precio en la moneda pedida; solo entonces corresponde usar el catálogo.
 */
export function precioGuardado(
  linea: unknown,
  monedaDocumento: unknown,
  moneda: Moneda,
): number | null {
  if (!linea || typeof linea !== "object") return null;
  const record = linea as Record<string, unknown>;
  const documentoUsd = monedaDocumento === "USD";

  // `unitPrice` está en la moneda del documento.
  if (documentoUsd === (moneda === "USD")) {
    const precio = primerPrecio(record.unitPrice, record.price, record.precio);
    if (precio !== null) return precio;
    if (record.precioManual === true) return 0;
  }

  return moneda === "USD"
    ? primerPrecio(record.unitPriceUsd, record.priceUsd, record.precioUsd)
    : primerPrecio(record.unitPriceClp);
}
