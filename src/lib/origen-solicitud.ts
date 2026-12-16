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

export function origenLabel(origen: OrigenSolicitud): string {
  return origen === "app" ? "App" : "Web";
}
