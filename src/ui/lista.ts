import "./lista.css";
import { formatMoney, normalizeMoneda } from "../lib/currency";
import { abonadoOt, totalOt } from "../lib/saldo-ot";
import type { SolicitudRemota } from "../lib/web-api";

/** Celdas compartidas por las listas de cotizaciones, OT, mantención y soporte. */

type Registro = Record<string, unknown>;

function escapeHtml(value: unknown): string {
  const entities: Record<string, string> = {
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  };
  return String(value ?? "").replace(/[&<>"']/g, (char) => entities[char] ?? char);
}

/** Dato principal arriba y secundario abajo, ambos en una línea. */
export function dobleLinea(principal: unknown, secundario?: unknown): string {
  const arriba = String(principal ?? "").trim() || "—";
  const abajo = String(secundario ?? "").trim();
  return `<span class="lista__linea" title="${escapeHtml(arriba)}">${escapeHtml(arriba)}</span>${
    abajo ? `<span class="lista__sub" title="${escapeHtml(abajo)}">${escapeHtml(abajo)}</span>` : ""
  }`;
}

function productos(item: SolicitudRemota): Registro[] {
  return (Array.isArray(item.products) ? item.products : []).filter(
    (producto): producto is Registro => Boolean(producto) && typeof producto === "object",
  );
}

/** Primer producto con su variante y cantidad, y cuántos más hay. */
export function resumenProductos(item: SolicitudRemota): { nombre: string; detalle: string } {
  const lista = productos(item);
  if (lista.length === 0) return { nombre: "—", detalle: "" };

  const indice = Math.max(0, lista.findIndex((p) => String(p.name ?? "").trim()));
  const primero = lista[indice];
  const cantidad = Number(primero.quantity ?? primero.cantidad ?? 1) || 1;
  const extra = lista.length - 1;

  return {
    nombre: String(primero.name ?? "").trim() || "Producto sin nombre",
    detalle: [
      String(primero.variacionName ?? "").trim(),
      cantidad > 1 ? `${cantidad} unidades` : "",
      extra > 0 ? `+${extra} ${extra === 1 ? "producto" : "productos"}` : "",
    ].filter(Boolean).join(" · "),
  };
}

export function productosHtml(item: SolicitudRemota): string {
  const { nombre, detalle } = resumenProductos(item);
  return dobleLinea(nombre, detalle);
}

/**
 * Total del documento, o null si no se puede afirmar: una cotización de la web
 * puede llegar con productos sin precio y una suma parcial engañaría.
 */
export function totalConocido(item: SolicitudRemota): number | null {
  const lineas = productos(item);
  const conPrecio =
    item.esMantenimiento !== true &&
    lineas.length > 0 &&
    lineas.every((p) => Number(p.unitPrice ?? p.precio ?? p.price) > 0);
  if (!(Number(item.total) > 0) && !conPrecio) return null;
  return totalOt(item) || null;
}

export function totalHtml(item: SolicitudRemota, conSaldo = false): string {
  const total = totalConocido(item);
  if (total === null) return `<span class="cell-muted">—</span>`;

  const moneda = normalizeMoneda(item.moneda);
  const abonado = conSaldo ? abonadoOt(item) : 0;
  const saldo = Math.max(0, total - abonado);
  const detalle =
    abonado <= 0 ? "" : saldo === 0 ? "Pagada" : `Saldo ${formatMoney(saldo, moneda)}`;
  return dobleLinea(formatMoney(total, moneda), detalle);
}
