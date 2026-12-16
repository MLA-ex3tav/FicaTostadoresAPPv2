import { devStorageKey } from "./dev-mode";

/**
 * Eliminaciones pendientes de enviar.
 *
 * Cuando se borra una solicitud sin conexión, el documento sigue existiendo en
 * el servidor hasta que la cola lo elimina. Sin esta marca, cualquier refresco
 * lo volvería a mostrar y la eliminación "reaparecería". Se limpia al
 * confirmarse el borrado (o al rechazarse de forma definitiva).
 */

const STORAGE_KEY = devStorageKey("fica:pending:deletes");

function load(): Set<string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((id): id is string => typeof id === "string" && id.length > 0));
  } catch {
    return new Set();
  }
}

let store = load();

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(store)));
  } catch {
    /* almacenamiento no disponible: la marca sigue en memoria */
  }
}

export function markPendingDelete(id: string): void {
  const value = id.trim();
  if (!value) return;
  store.add(value);
  persist();
}

export function unmarkPendingDelete(id: string): void {
  const value = id.trim();
  if (!value) return;
  if (store.delete(value)) persist();
}

export function isPendingDelete(id: unknown): boolean {
  return typeof id === "string" && store.has(id);
}

/** ¿Alguna de las claves del documento está marcada para borrar? */
export function isPendingDeleteAny(ids: Array<unknown>): boolean {
  return ids.some((id) => isPendingDelete(id));
}

export function listPendingDeletes(): string[] {
  return Array.from(store);
}

export function clearPendingDeletes(): void {
  store = new Set();
  persist();
}
