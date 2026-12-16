import type { SolicitudRemota } from "../lib/web-api";
import type { ProductoCatalogo } from "./catalog";
import { kvGet, kvSet } from "../lib/kv";

export interface SolicitudesSnapshot {
  cotizaciones: SolicitudRemota[];
  soporte: SolicitudRemota[];
  version: number | null;
  /** Cursor del delta sync (hora del servidor en ms). */
  since?: number | null;
  /** Última sincronización real contra el servidor (ms). */
  syncedAt?: number | null;
  savedAt: number;
}

export interface CatalogoSnapshot {
  productos: ProductoCatalogo[];
  version?: string | null;
  savedAt: number;
}

const KEY_SOLICITUDES = "snapshot:solicitudes";
const KEY_CATALOGO = "snapshot:catalogo";

/**
 * Pasado este tiempo el snapshot se sigue mostrando (modo offline) pero se
 * fuerza una carga completa: las tumbas de eliminación pudieron expirar.
 */
export const MAX_SNAPSHOT_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** ¿El snapshot sirve como base para un delta sync? */
export function isSnapshotFresh(
  syncedAt: number | null | undefined,
  now: number = Date.now(),
  maxAgeMs: number = MAX_SNAPSHOT_AGE_MS,
): boolean {
  return typeof syncedAt === "number" && syncedAt > 0 && now - syncedAt < maxAgeMs;
}

function esRegistro(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export async function loadSolicitudesSnapshot(): Promise<SolicitudesSnapshot | null> {
  try {
    const raw = await kvGet(KEY_SOLICITUDES);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      !esRegistro(parsed) ||
      !Array.isArray(parsed.cotizaciones) ||
      !Array.isArray(parsed.soporte)
    ) {
      return null;
    }
    return {
      cotizaciones: parsed.cotizaciones as SolicitudRemota[],
      soporte: parsed.soporte as SolicitudRemota[],
      version:
        typeof parsed.version === "number" && Number.isFinite(parsed.version)
          ? parsed.version
          : null,
      ...(typeof parsed.since === "number" && Number.isFinite(parsed.since)
        ? { since: parsed.since }
        : {}),
      syncedAt:
        typeof parsed.syncedAt === "number" && Number.isFinite(parsed.syncedAt)
          ? parsed.syncedAt
          : undefined,
      savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : 0,
    };
  } catch {
    return null;
  }
}

export async function saveSolicitudesSnapshot(
  snapshot: SolicitudesSnapshot,
): Promise<void> {
  try {
    await kvSet(KEY_SOLICITUDES, JSON.stringify(snapshot));
  } catch {
    /* almacenamiento no disponible: se reintenta en el próximo emit */
  }
}

export async function loadCatalogoSnapshot(): Promise<CatalogoSnapshot | null> {
  try {
    const raw = await kvGet(KEY_CATALOGO);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!esRegistro(parsed) || !Array.isArray(parsed.productos)) return null;
    return {
      productos: parsed.productos as ProductoCatalogo[],
      ...(typeof parsed.version === "string" && parsed.version.trim()
        ? { version: parsed.version.trim() }
        : {}),
      savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : 0,
    };
  } catch {
    return null;
  }
}

export async function saveCatalogoSnapshot(
  snapshot: CatalogoSnapshot,
): Promise<void> {
  try {
    await kvSet(KEY_CATALOGO, JSON.stringify(snapshot));
  } catch {
    /* almacenamiento no disponible: se reintenta en el próximo emit */
  }
}

/** Agrupa escrituras consecutivas para no persistir en cada evento de la UI. */
export function debounceSave<T>(
  save: (value: T) => void,
  delayMs = 300,
): (value: T) => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let latest: T;
  return (value: T): void => {
    latest = value;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      save(latest);
    }, delayMs);
  };
}
