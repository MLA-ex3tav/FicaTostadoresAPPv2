import { devStorageKey } from "./dev-mode";
/**
 * Cambios pendientes de guardar (Fase 1 del guardado por lotes).
 *
 * Cuando se edita una solicitud (OT/cotización) los cambios NO se envían a la
 * web al instante: se acumulan aquí (fusionando campos) y se aplican a la vista
 * de forma optimista. El usuario los envía todos de una vez con la barra
 * "Guardar cambios", que hace un solo refresco al final en vez de uno por
 * cambio.
 *
 * El store vive en memoria (lecturas síncronas y rápidas para superponer sobre
 * la lista) y se persiste en localStorage para sobrevivir a cierres de la app.
 */

export interface PendingSolicitudChange {
  docId: string;
  campos: Record<string, unknown>;
  updatedAt: number;
}

const STORAGE_KEY = devStorageKey("fica:pending:solicitudes");

const listeners = new Set<(count: number) => void>();

function loadFromStorage(): Record<string, PendingSolicitudChange> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, PendingSolicitudChange>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

let store: Record<string, PendingSolicitudChange> = loadFromStorage();

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    /* cuota o almacenamiento no disponible: los cambios siguen en memoria */
  }
  emit();
}

function emit(): void {
  const count = Object.keys(store).length;
  listeners.forEach((listener) => listener(count));
}

export function onPendingCount(listener: (count: number) => void): () => void {
  listeners.add(listener);
  listener(Object.keys(store).length);
  return () => {
    listeners.delete(listener);
  };
}

export function pendingSolicitudesCount(): number {
  return Object.keys(store).length;
}

export function getPendingSolicitud(docId: string): PendingSolicitudChange | null {
  return store[docId] ?? null;
}

/**
 * Acumula cambios para una solicitud, fusionando campos (último valor gana por
 * campo). `undefined` se ignora para no borrar un campo ya preparado.
 */
export function stageSolicitudChange(
  docId: string,
  campos: Record<string, unknown>,
): void {
  if (!docId) return;

  const existing = store[docId];
  const merged: Record<string, unknown> = { ...(existing?.campos ?? {}) };

  for (const [key, value] of Object.entries(campos)) {
    if (value === undefined) continue;
    merged[key] = value;
  }

  store[docId] = { docId, campos: merged, updatedAt: Date.now() };
  persist();
}

export function stageSolicitudEstado(docId: string, estado: string): void {
  stageSolicitudChange(docId, { estado });
}

export function listPendingSolicitudes(): PendingSolicitudChange[] {
  return Object.values(store).sort((a, b) => a.updatedAt - b.updatedAt);
}

export function removePendingSolicitud(docId: string): void {
  if (store[docId]) {
    delete store[docId];
    persist();
  }
}

export function clearPendingSolicitudes(): void {
  store = {};
  persist();
}

/**
 * Superpone los cambios pendientes sobre una solicitud recibida del servidor,
 * para que un refresco no pise la edición optimista del usuario.
 */
export function applyPendingToItem<T extends { id: string }>(item: T): T {
  const pending = store[item.id];
  if (!pending) return item;

  return { ...(item as Record<string, unknown>), ...pending.campos } as T;
}
