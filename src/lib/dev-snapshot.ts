import { devStorageKey, readDevSnapshotResource, isMockActive } from "./dev-mode";
import { hasDevSnapshot, saveDevSnapshot } from "./dev-backend";
import type { AllSolicitudesResponse, CatalogConfigData, OperadorPublico } from "./web-api";

/** Contadores privados, calculados solo sobre los registros de esta copia. */
export function localSnapshotFolios(items: Record<string, unknown>[]): { cotizacion: number; ot: number } {
  let cotizacion = 1;
  let ot = 1;
  for (const item of items) {
    for (const value of [item.folio, item.id]) {
      const match = String(value ?? "").trim().match(/^(?:CO|CT)[\s-]*(\d{1,9})$/i);
      if (match) cotizacion = Math.max(cotizacion, Number(match[1]) + 1);
    }
    const match = String(item.folioOt ?? "").trim().match(/^OT[\s-]*(\d{1,9})$/i);
    if (match) ot = Math.max(ot, Number(match[1]) + 1);
  }
  return { cotizacion, ot };
}

async function readCatalogConfig(): Promise<CatalogConfigData> {
  try {
    return (await readDevSnapshotResource("/api/catalog-config")) as CatalogConfigData;
  } catch {
    throw new Error("No se pudo leer la configuración del catálogo desde la web. Revisa la conexión.");
  }
}

async function readProducts(): Promise<Record<string, unknown>[]> {
  try {
    const response = (await readDevSnapshotResource("/api/electron/productos")) as {
      ok?: boolean;
      productos?: Record<string, unknown>[];
    };
    if (!response?.ok || !Array.isArray(response.productos)) {
      throw new Error("Respuesta incompleta");
    }
    return response.productos;
  } catch {
    throw new Error("No se pudo leer los productos desde la web. Revisa la conexión.");
  }
}

/** Descarga de solo lectura. Sin `force` reutiliza la copia y sus cambios locales. */
export async function prepareDevSnapshot(options?: { force?: boolean }): Promise<void> {
  if (!isMockActive()) throw new Error("Activa DEV antes de copiar datos.");
  if (hasDevSnapshot() && !options?.force) return;
  const [solicitudes, perfiles, config, productos] = await Promise.all([
    readDevSnapshotResource("/api/electron/solicitudes?tipo=all") as Promise<AllSolicitudesResponse>,
    readDevSnapshotResource("/api/electron/operadores") as Promise<{ ok: boolean; operadores: OperadorPublico[] }>,
    readCatalogConfig(),
    readProducts(),
  ]);
  if (!solicitudes?.ok) {
    throw new Error("La web no confirmó la lectura de solicitudes. No se ha cambiado tu copia local.");
  }
  for (const tipo of ["cotizaciones", "soporte"] as const) {
    const grupo = solicitudes[tipo];
    if (grupo?.ok === false || !Array.isArray(grupo?.solicitudes) ||
        !grupo.solicitudes.every((item) => item && typeof item.id === "string" && item.id.trim())) {
      throw new Error(`La respuesta de ${tipo} está incompleta o contiene registros sin ID. No se ha cambiado tu copia local.`);
    }
  }
  if (!perfiles?.ok || !Array.isArray(perfiles.operadores) ||
      !perfiles.operadores.every((op) => op && typeof op.id === "string" && op.id.trim() && typeof op.nombre === "string")) {
    throw new Error("La respuesta de perfiles está incompleta. No se ha cambiado tu copia local.");
  }
  if (!Array.isArray(config?.catalogs) || !Array.isArray(config?.categories)) {
    throw new Error("La configuración de catálogos y categorías está incompleta. No se ha cambiado tu copia local.");
  }
  const records = [
    ...(solicitudes.cotizaciones?.solicitudes ?? []),
    ...(solicitudes.soporte?.solicitudes ?? []),
  ];
  saveDevSnapshot({
    solicitudes: records,
    productos: productos,
    operadores: perfiles.operadores,
    catalogConfig: config,
    ...localSnapshotFolios(records),
  }, { overwrite: options?.force });
  if (options?.force) {
    localStorage.removeItem(devStorageKey("fica-product-prices"));
    localStorage.removeItem(devStorageKey("fica-product-prices-usd"));
  }
}
