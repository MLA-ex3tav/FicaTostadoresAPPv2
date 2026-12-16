import type { SolicitudRemota } from "./web-api";

/**
 * Búsqueda simple de cotizaciones y OT: cliente, contacto, folios y productos.
 * Se usa en los buscadores de Cotizaciones y Órdenes de trabajo.
 */
export function coincideBusquedaSolicitud(
  item: SolicitudRemota,
  term: string,
): boolean {
  const normalizar = (value: unknown): string =>
    String(value ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();

  const buscado = normalizar(term.trim());
  if (!buscado) return true;

  const productos = Array.isArray(item.products)
    ? (item.products as unknown[]).map((product) => {
        if (!product || typeof product !== "object") return "";
        const data = product as Record<string, unknown>;
        return [data.name, data.modelo, data.variacionName]
          .map((value) => String(value ?? ""))
          .join(" ");
      })
    : [];

  return [
    item.clientName,
    item.clientPhone,
    item.clientEmail,
    item.clientRut,
    item.folio,
    item.folioOt,
    item.message,
    ...productos,
  ].some((campo) => normalizar(campo).includes(buscado));
}
