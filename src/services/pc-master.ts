import { invoke, isTauri } from "../lib/runtime";
import { subscribeSolicitudes } from "./solicitudes";
import { getCatalogo } from "./catalog";
import type { SolicitudRemota } from "../lib/web-api";
import { fetchBackupDatabase } from "../lib/web-api";
import { isMockActive } from "../lib/dev-mode";
import { exportPdfCache } from "./pdf-cache";
import { showToast } from "../ui/toast";

export interface HistorialBackupStats {
  total: number;
  lastBackupAt: number | null;
  /** Tamaño aproximado del SQLite local (incluye historial y documentos). */
  sizeBytes?: number | null;
}

/** Activa o desactiva este PC como PC Master (persistente en SQLite local). */
export async function setPcMaster(enabled: boolean): Promise<void> {
  if (!isTauri()) return;
  await invoke<void>("set_pc_master", { enabled });
}

/** Indica si este PC está activado como PC Master. */
export async function getPcMaster(): Promise<boolean> {
  if (!isTauri()) return false;
  try {
    return await invoke<boolean>("get_pc_master");
  } catch {
    return false;
  }
}

/**
 * PC Master: guarda todos los datos remotos y locales de la app. Devuelve el timestamp del backup.
 */
export async function hacerBackupHistorial(source: "local" | "cloud" = "local"): Promise<number> {
  if (!isTauri()) {
    throw new Error("El respaldo local solo está disponible en la app de escritorio.");
  }
  if (isMockActive()) throw new Error("Sal de DEV para respaldar los datos reales de la app.");
  const startedAt = new Date().toISOString();
  let lastSyncAt: number | null = null;
  const documents: Record<string, unknown> = {};
  const unsubscribe = subscribeSolicitudes(state => {
    lastSyncAt = state.lastSuccessfulSyncAt;
    for (const item of state.cotizaciones) documents[`solicitudes_cotizacion/${item.id}`] = item;
    for (const item of state.soporte) documents[`solicitudes_soporte_tecnico/${item.id}`] = item;
  });
  unsubscribe();
  for (const item of getCatalogo()) documents[`productos/${item.id}`] = item;
  const database = source === "cloud" ? await fetchBackupDatabase() : { documents, assets: [] };
  const pdfCache = await exportPdfCache();
  const preferences: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key !== null) preferences[key] = localStorage.getItem(key) ?? "";
  }
  return invoke<number>("full_backup_save", { payload: {
    schemaVersion: 1, source, lastSyncAt, startedAt, completedAt: new Date().toISOString(), database, preferences, pdfCache,
  } });
}

export async function getBackupStats(): Promise<HistorialBackupStats> {
  if (!isTauri()) {
    return { total: 0, lastBackupAt: null };
  }
  try {
    return await invoke<HistorialBackupStats>("historial_backup_stats");
  } catch {
    return { total: 0, lastBackupAt: null };
  }
}

export async function limpiarBackupHistorial(): Promise<void> {
  if (!isTauri()) return;
  await invoke<void>("historial_backup_clear");
}

/** Lee todos los registros del backup local (SQLite). */
export async function leerBackupHistorial(): Promise<SolicitudRemota[]> {
  if (!isTauri()) return [];
  try {
    const items = await invoke<unknown[]>("historial_backup_get");
    return items
      .map((item) => {
        if (item && typeof item === "object") {
          return item as SolicitudRemota;
        }
        return null;
      })
      .filter((item): item is SolicitudRemota => item !== null);
  } catch {
    return [];
  }
}

/**
 * Restaura un respaldo JSON en el SQLite local. Por defecto fusiona por ID;
 * con `replace` vacía el respaldo anterior antes de importar.
 */
export async function restaurarBackupHistorial(
  items: unknown[],
  mode: "merge" | "replace" = "merge",
): Promise<number> {
  if (!isTauri()) {
    throw new Error("La restauración solo está disponible en la aplicación de escritorio.");
  }

  const validos = items.filter(
    (item) => item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string",
  );
  if (validos.length === 0) return 0;

  if (mode === "replace") {
    await invoke<void>("historial_backup_clear");
  }

  return invoke<number>("historial_backup_save", { items: validos });
}

/** Genera un CSV del historial respaldado (separado por `;`, decimales con coma). */
function itemsToCsv(items: SolicitudRemota[]): string {
  const headers = [
    "ID",
    "Folio",
    "Cliente",
    "Telefono",
    "Email",
    "RUT",
    "Comuna",
    "Direccion",
    "Productos",
    "Estado",
    "Tipo",
    "Fecha",
  ];

  const esc = (value: unknown): string => {
    const text = String(value ?? "").replace(/"/g, '""');
    return `"${text}"`;
  };

  const rows = items.map((item) => {
    const estado = typeof item.estado === "string" ? item.estado : "";
    const esSoporte =
      estado === "resuelta" ||
      estado === "cerrada" ||
      Boolean(item.equipmentModel || item.issueCategory);
    const productos = Array.isArray(item.products)
      ? item.products
          .map((p) =>
            p && typeof p === "object"
              ? String((p as { name?: unknown }).name ?? "").trim()
              : "",
          )
          .filter(Boolean)
          .join(" + ")
      : "";

    const fecha = (() => {
      const value = typeof item.createdAt === "string" ? item.createdAt : "";
      const date = value ? new Date(value) : null;
      return date && !Number.isNaN(date.getTime())
        ? date.toISOString()
        : "";
    })();

    return [
      item.id,
      item.folio ?? item.id,
      item.clientName,
      item.clientPhone,
      item.clientEmail,
      item.clientRut,
      item.clientComuna,
      item.clientAddress,
      productos,
      estado,
      esSoporte ? "Soporte" : "Cotizacion/OT",
      fecha,
    ]
      .map(esc)
      .join(";");
  });

  return [headers.map(esc).join(";"), ...rows].join("\r\n");
}

function itemsToJson(items: SolicitudRemota[]): string {
  return JSON.stringify(items, null, 2);
}

async function base64FromString(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const chunks: string[] = [];
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(chunks.join(""));
}

/**
 * Exporta el historial respaldado a un archivo (CSV o JSON) y lo deja en la
 * carpeta temporal del PC. Devuelve la ruta del archivo.
 */
export async function exportarBackupHistorial(
  formato: "csv" | "json",
): Promise<string> {
  if (!isTauri()) {
    throw new Error("La exportación solo está disponible en la app de escritorio.");
  }
  const items = await leerBackupHistorial();
  if (items.length === 0) {
    throw new Error("No hay respaldo local para exportar.");
  }

  const fecha = new Date().toISOString().slice(0, 10);
  const fileName = `fica-historial-${fecha}.${formato}`;
  const content = formato === "csv" ? itemsToCsv(items) : itemsToJson(items);
  const base64Data = await base64FromString(content);

  return invoke<string>("save_export_temp", { fileName, base64Data });
}

/** Abre el explorador mostrando el archivo exportado. */
export async function revelarExportacion(ruta: string): Promise<void> {
  if (!isTauri()) return;
  await invoke("reveal_in_folder", { path: ruta });
}

/** Abre la carpeta del backup local en el explorador de archivos. */
export async function revelarCarpetaBackup(): Promise<void> {
  if (!isTauri()) return;
  const dir = await invoke<string>("get_full_backup_dir");
  await invoke("open_folder", { path: dir });
}

/* ── Backup automático ── */

const AUTO_BACKUP_INTERVAL_MS = 15 * 60_000; // cada 15 min
const AUTO_BACKUP_MIN_GAP_MS = 60_000; // mínimo entre copias consecutivas

let autoTimer: number | null = null;
let lastAutoBackupAt = 0;
let autoBusy = false;
let autoFailures = 0;
let autoAvisado = false;

/** Ejecuta el backup solo si este PC es Master, pasó el mínimo de tiempo. */
async function maybeAutoBackup(): Promise<void> {
  if (autoBusy) return;
  if (Date.now() - lastAutoBackupAt < AUTO_BACKUP_MIN_GAP_MS) return;

  let isMaster = false;
  try {
    isMaster = await getPcMaster();
  } catch {
    return;
  }
  if (!isMaster) return;

  autoBusy = true;
  try {
    // El respaldo automático es local y funciona sin conexión.
    await hacerBackupHistorial();
    lastAutoBackupAt = Date.now();
    autoFailures = 0;
    autoAvisado = false;
  } catch (error) {
    autoFailures += 1;
    // Un fallo aislado se reintenta en el próximo tick; si se repite, se avisa
    // una sola vez para no llenar la pantalla de toasts.
    if (autoFailures >= 3 && !autoAvisado) {
      autoAvisado = true;
      showToast({
        title: "El respaldo automático está fallando",
        message: `${error instanceof Error ? error.message : String(error)}. Revisa Ajustes → Respaldos.`,
        tone: "warning",
        icon: "alertCircle",
        durationMs: 12000,
      });
    }
  } finally {
    autoBusy = false;
  }
}

/**
 * Inicia el respaldo automático del historial. Solo corre en la app de
 * escritorio y únicamente si el PC está activado como PC Master.
 */
export function startAutomaticBackup(): void {
  if (!isTauri() || autoTimer !== null) return;
  // Primer intento poco después de arrancar (cuando ya cargó el historial).
  window.setTimeout(() => void maybeAutoBackup(), 30_000);
  autoTimer = window.setInterval(() => void maybeAutoBackup(), AUTO_BACKUP_INTERVAL_MS);
}

export function stopAutomaticBackup(): void {
  if (autoTimer !== null) {
    window.clearInterval(autoTimer);
    autoTimer = null;
  }
}
