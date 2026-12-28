import { documentFecha, formatIsoDate } from "./document-date";
import type { FilaResumenCorreo } from "./correo-html";
import type { SolicitudRemota } from "./web-api";

/** Datos del documento que se destacan en el correo al cliente. Sin precios: están en el PDF. */
export function resumenCorreoDocumento(item: SolicitudRemota, fileName: string): FilaResumenCorreo[] {
  const nombres = (Array.isArray(item.products) ? item.products : [])
    .map((producto) => {
      const { name, productName, modelo } = (producto ?? {}) as Record<string, unknown>;
      return String(name ?? productName ?? modelo ?? "").replace(/\s+/g, " ").trim();
    })
    .filter(Boolean)
    .map((nombre) => (nombre.length > 90 ? `${nombre.slice(0, 89).trimEnd()}…` : nombre));
  const productos = nombres.length > 3 ? `${nombres.slice(0, 3).join(", ")} y ${nombres.length - 3} más` : nombres.join(", ");
  return [
    { etiqueta: "Documento", valor: fileName.replace(/\.pdf$/i, "") },
    { etiqueta: "Fecha", valor: formatIsoDate(documentFecha(item)) },
    { etiqueta: nombres.length === 1 ? "Producto" : "Productos", valor: productos },
  ].filter((fila) => fila.valor);
}
