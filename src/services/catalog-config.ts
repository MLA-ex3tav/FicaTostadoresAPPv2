import { doc, getDoc } from "firebase/firestore";
import { getDb } from "../lib/firebase";
import { getConfig } from "../lib/config";
import { isMockActive } from "../lib/dev-mode";
import { getEffectiveSecret } from "../lib/secret";
import { fetchCatalogConfig, defaultCatalogConfig, type CatalogConfigData } from "../lib/web-api";

const CATALOGO_CONFIG_COLLECTION = "catalogo_config";
const CATALOGO_CONFIG_DEFAULT_DOC_ID = "default";
const CONFIG_CACHE_KEY = "fica:catalogo-config-cache:v2";
const CONFIG_CACHE_TTL_MS = 15 * 60 * 1000;

let configMemory: { data: CatalogConfigData; at: number } | null = null;

function readConfigCache(): CatalogConfigData | null {
  if (configMemory && Date.now() - configMemory.at < CONFIG_CACHE_TTL_MS) {
    return configMemory.data;
  }
  try {
    const raw = localStorage.getItem(CONFIG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { at?: unknown; data?: unknown };
    if (
      typeof parsed.at !== "number" ||
      Date.now() - parsed.at >= CONFIG_CACHE_TTL_MS ||
      !parsed.data ||
      typeof parsed.data !== "object"
    ) {
      return null;
    }
    const data = parsed.data as CatalogConfigData;
    if (!Array.isArray(data.catalogs) || !Array.isArray(data.categories)) {
      return null;
    }
    configMemory = { data, at: parsed.at };
    return data;
  } catch {
    return null;
  }
}

function writeConfigCache(data: CatalogConfigData): void {
  configMemory = { data, at: Date.now() };
  try {
    localStorage.setItem(
      CONFIG_CACHE_KEY,
      JSON.stringify({ at: Date.now(), data }),
    );
  } catch {
    /* almacenamiento no disponible */
  }
}

/**
 * Trae la configuración de catálogos y categorías directamente desde Firestore
 * (documento `catalogo_config/default`, la misma fuente que usa la web).
 * Si Firestore no responde, intenta la API de la web y, como último recurso,
 * usa la configuración por defecto.
 */
export async function loadCatalogConfig(): Promise<CatalogConfigData> {
  if (isMockActive()) {
    const { getDevCatalogConfig } = await import("../lib/dev-backend");
    return getDevCatalogConfig();
  }

  const cached = readConfigCache();
  if (cached) return cached;

  try {
    const snapshot = await getDoc(
      doc(getDb(), CATALOGO_CONFIG_COLLECTION, CATALOGO_CONFIG_DEFAULT_DOC_ID),
    );

    if (snapshot.exists()) {
      const data = snapshot.data();
      if (data && Array.isArray(data.catalogs) && Array.isArray(data.categories)) {
        const config = {
          catalogs: data.catalogs,
          categories: data.categories,
        } satisfies CatalogConfigData;
        writeConfigCache(config);
        return config;
      }
    }
  } catch (error) {
    console.warn("[catalog-config] No se pudo leer catalogo_config desde Firestore", error);
  }

  try {
    const result = await fetchCatalogConfig();
    if (result.ok && result.data) {
      writeConfigCache(result.data);
      return result.data;
    }
  } catch (error) {
    console.warn("[catalog-config] No se pudo leer catalog-config desde la web", error);
  }

  return defaultCatalogConfig;
}

/**
 * Guarda la configuración de catálogos y categorías en Firestore vía la API
 * protegida de la web (PUT /api/electron/catalog-config). Retorna el mismo
 * resultado, listo para reflejarlo en la UI.
 */
export async function saveCatalogConfig(
  config: CatalogConfigData,
): Promise<{ ok: boolean; data: CatalogConfigData | null; error: string | null }> {
  const { webUrl } = getConfig();
  const appSecret = getEffectiveSecret();

  if (!webUrl || !appSecret) {
    return {
      ok: false,
      data: null,
      error: "webUrl o appSecret no configurados (revisa .env).",
    };
  }

  try {
    const res = await fetch(`${webUrl}/api/electron/catalog-config`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${appSecret}`,
      },
      body: JSON.stringify(config),
    });

    if (!res.ok) {
      let message = `HTTP ${res.status}`;
      try {
        const body = (await res.json()) as { error?: unknown };
        if (typeof body.error === "string" && body.error) {
          message = body.error;
        }
      } catch {
        /* sin cuerpo JSON legible */
      }
      return { ok: false, data: null, error: message };
    }

    const data = (await res.json()) as CatalogConfigData;
    writeConfigCache(data);
    return { ok: true, data, error: null };
  } catch (error) {
    return {
      ok: false,
      data: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
