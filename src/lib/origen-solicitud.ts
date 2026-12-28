import type { SolicitudRemota } from "./web-api";

export type OrigenSolicitud = "app" | "web";

/**
 * Origen de una solicitud sin consultar Firestore: usa `source` y, en registros
 * antiguos, `clienteAppId`/id local. Las solicitudes creadas antes de que
 * existiera `source` se consideran web si no tienen marca de app.
 */
export function origenSolicitud(item: SolicitudRemota): OrigenSolicitud {
  const source = String(item.source ?? "").trim().toLowerCase();
  if (source === "web") return "web";
  if (source === "app" || source === "movil" || source === "mobile") return "app";
  if (typeof item.clienteAppId === "string" && item.clienteAppId.trim()) return "app";
  if (/^COT-/i.test(String(item.id ?? ""))) return "app";
  return "web";
}

/**
 * Falso en las OT creadas directamente: su folio es el propio número de OT y no
 * hay una cotización que mostrar.
 */
export function tieneCotizacion(item: SolicitudRemota): boolean {
  return !/^OT\b/i.test(String(item.folio ?? "").trim());
}

export function origenLabel(origen: OrigenSolicitud): string {
  return origen === "app" ? "App" : "Web";
}

/**
 * Id con el que esta app crea una cotización u OT. El servidor lo guarda en
 * `clienteAppId`: un reintento con el mismo id actualiza el mismo documento, por
 * lo que debe ser único y mantenerse mientras se reintenta el mismo formulario.
 */
export function crearIdOrigen(): string {
  return `COT-${crypto.randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase()}`;
}
