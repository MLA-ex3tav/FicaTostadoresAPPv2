import { devStorageKey } from "./dev-mode";
import { invoke, isTauri } from "./runtime";

/**
 * Almacén clave/valor durable: SQLite (vía Rust) dentro de Tauri, con
 * fallback a localStorage cuando se ejecuta en navegador (dev sin Tauri).
 * Los datos sobreviven cierres forzosos y borrados del almacén de la webview.
 */

const DATA_PREFIX = devStorageKey("");
const LS_PREFIX = "fica-kv:" + DATA_PREFIX;

function getStorage(): Storage | null {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
    if (typeof window !== "undefined" && window.localStorage) return window.localStorage;
    return null;
  } catch {
    return null;
  }
}

export async function kvGet(key: string): Promise<string | null> {
  if (isTauri()) {
    return (await invoke<string | null>("kv_get", { key: DATA_PREFIX + key })) ?? null;
  }
  const storage = getStorage();
  try {
    return storage ? storage.getItem(LS_PREFIX + key) : null;
  } catch {
    return null;
  }
}

export async function kvSet(key: string, value: string): Promise<void> {
  if (isTauri()) {
    await invoke<void>("kv_set", { key: DATA_PREFIX + key, value });
    return;
  }
  const storage = getStorage();
  try {
    storage?.setItem(LS_PREFIX + key, value);
  } catch {
    /* sin almacenamiento disponible */
  }
}

export async function kvRemove(key: string): Promise<string | null> {
  if (isTauri()) {
    return (await invoke<string | null>("kv_remove", { key: DATA_PREFIX + key })) ?? null;
  }
  const storage = getStorage();
  try {
    if (!storage) return null;
    const value = storage.getItem(LS_PREFIX + key);
    storage.removeItem(LS_PREFIX + key);
    return value;
  } catch {
    return null;
  }
}

export async function kvList(prefix: string): Promise<Array<[string, string]>> {
  if (isTauri()) {
    const rows = await invoke<Array<[string, string]>>("kv_list", { prefix: DATA_PREFIX + prefix });
    return rows.map(([key, value]) => [key.slice(DATA_PREFIX.length), value]);
  }
  const storage = getStorage();
  if (!storage) return [];
  try {
    const out: Array<[string, string]> = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key) continue;
      if (key.startsWith(LS_PREFIX + prefix)) {
        const value = storage.getItem(key);
        if (value !== null) {
          out.push([key.slice(LS_PREFIX.length), value]);
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}
