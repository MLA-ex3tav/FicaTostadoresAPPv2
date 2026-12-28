import { computeDocumentTotals, normalizeMoneda, type Moneda } from "./currency";

type DocumentoOt = Record<string, unknown>;

/** Total de la OT en su propia moneda, igual que el editor y el PDF. */
export function totalOt(item: DocumentoOt): number {
  const total = Number(item.total);
  const guardado = Number.isFinite(total) && total > 0 ? total : 0;
  const moneda = normalizeMoneda(item.moneda);
  // En USD el IVA se suma aparte y hay OT guardadas sin él: se recalcula siempre.
  if (guardado > 0 && (moneda !== "USD" || item.esMantenimiento === true)) return guardado;

  const lineas = (Array.isArray(item.products) ? item.products : []).map((p) => {
    const rec = (p ?? {}) as Record<string, unknown>;
    return {
      quantity: Number(rec.quantity ?? rec.cantidad ?? 1) || 1,
      unitPrice: Number(rec.unitPrice ?? rec.precio ?? rec.price ?? 0) || 0,
    };
  });
  return computeDocumentTotals(lineas, moneda, item.aplicaIva !== false).total || guardado;
}

/** Lo abonado: la suma de los pagos o, sin desglose, el abono guardado. */
export function abonadoOt(item: DocumentoOt): number {
  const pagos = Array.isArray(item.pagos) ? item.pagos : [];
  if (pagos.length === 0) return Number(item.saldoAbonado) || 0;
  return pagos.reduce(
    (sum: number, pago) => sum + (Number((pago as { monto?: unknown } | null)?.monto) || 0),
    0,
  );
}

/**
 * Saldo por cobrar de un grupo de OT, separado por moneda. Se calcula desde el
 * total y los pagos: el `saldoPendiente` guardado puede venir sin IVA o en cero.
 */
export function porCobrarPorMoneda(items: DocumentoOt[]): Record<Moneda, number> {
  const saldos: Record<Moneda, number> = { CLP: 0, USD: 0 };
  for (const item of items) {
    saldos[normalizeMoneda(item.moneda)] += Math.max(0, totalOt(item) - abonadoOt(item));
  }
  return saldos;
}
