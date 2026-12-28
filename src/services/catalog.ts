import { devStorageKey } from "../lib/dev-mode";
import {
  debounceSave,
  loadCatalogoSnapshot,
  saveCatalogoSnapshot,
  type CatalogoSnapshot,
} from "./offline-snapshot";
import {
  collection,
  getDocs,
  limit,
  query,
} from "firebase/firestore";
import { getDb } from "../lib/firebase";
import { getConfig } from "../lib/config";
import { isMockActive } from "../lib/dev-mode";
import { getEffectiveSecret } from "../lib/secret";
import { enqueueOp } from "../lib/offline-queue";
import { getNetworkState, reportFailure } from "../lib/network";
import { parseTimestampMs, sortNewestFirst } from "../lib/recency";
import {
  actualizarProducto,
  crearProducto as crearProductoApi,
  eliminarProducto,
  fetchCatalogoProductos,
  fetchPreciosCatalogo,
  type PrecioProductoRemoto,
} from "../lib/web-api";
import {
  borrarHistorialProducto,
  recordProductChange,
  snapshotProducto,
} from "./product-history";

export interface ProductoVariacion {
  id: string;
  name: string;
  description?: string;
  price?: number;
  priceUsd?: number;
}

export interface ProductoCatalogo {
  id: string;
  name?: string;
  modelo?: string;
  catalog?: string;
  catalogo?: string;
  category?: string;
  categoria?: string;
  capacity?: string;
  listPrice?: number;
  price?: number;
  precio?: number;
  priceUsd?: number;
  listPriceUsd?: number;
  precioUsd?: number;
  unitPriceUsd?: number;
  variaciones?: ProductoVariacion[];
  [key: string]: unknown;
}

/**
 * El precio vive en Firestore (campos listPrice/price/precio), que es la fuente
 * de verdad compartida con la app móvil y la web. Esta app solo mantiene una
 * cola local de escrituras pendientes (offline) que se reenvía al servidor.
 */
const LOCAL_PRICES_KEY = devStorageKey("fica-product-prices");
const LOCAL_PRICES_USD_KEY = devStorageKey("fica-product-prices-usd");

let catalogo: ProductoCatalogo[] = [];
let catalogoVersion: string | null = null;
let unsubscribeSnapshot: (() => void) | null = null;

type CatalogoListener = (productos: ProductoCatalogo[]) => void;
const listeners = new Set<CatalogoListener>();

const persistCatalogo = debounceSave(
  (snapshot: CatalogoSnapshot) => void saveCatalogoSnapshot(snapshot),
);

function emit(): void {
  const snapshot = getCatalogo();
  listeners.forEach((listener) => listener(snapshot));
  // Evita sobrescribir la caché con un catálogo vacío antes de cargarlo.
  if (snapshot.length > 0) {
    persistCatalogo({
      productos: snapshot,
      version: catalogoVersion,
      savedAt: Date.now(),
    });
  }
}

/** Hidrata el catálogo desde el snapshot guardado, antes de consultar el servidor. */
export async function hydrateCatalogoSnapshot(): Promise<boolean> {
  const snapshot = await loadCatalogoSnapshot();
  if (!snapshot || snapshot.productos.length === 0) return false;
  catalogo = snapshot.productos;
  productosBase = snapshot.productos;
  catalogoVersion = snapshot.version ?? null;
  emit();
  return true;
}

function readLocalPrices(): Record<string, number> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(LOCAL_PRICES_KEY) ?? "{}");
    if (!value || typeof value !== "object") return {};

    return Object.fromEntries(
      Object.entries(value).filter(
        ([, price]) => typeof price === "number" && Number.isFinite(price) && price >= 0,
      ),
    );
  } catch {
    return {};
  }
}

function writeLocalPrices(prices: Record<string, number>): void {
  localStorage.setItem(LOCAL_PRICES_KEY, JSON.stringify(prices));
}

function readLocalPricesUsd(): Record<string, number> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(LOCAL_PRICES_USD_KEY) ?? "{}");
    if (!value || typeof value !== "object") return {};

    return Object.fromEntries(
      Object.entries(value).filter(
        ([, price]) => typeof price === "number" && Number.isFinite(price) && price >= 0,
      ),
    );
  } catch {
    return {};
  }
}

function writeLocalPricesUsd(prices: Record<string, number>): void {
  localStorage.setItem(LOCAL_PRICES_USD_KEY, JSON.stringify(prices));
}

import { parseNumber } from "../lib/number";

function numberValue(...values: unknown[]): number | null {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== "") {
      const parsed = parseNumber(value, NaN);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

/**
 * Superpone los precios pendientes de sincronizar sobre el catálogo que llega
 * de Firestore. Así una edición hecha sin conexión (o antes de desplegar la API
 * que acepta `priceUsd`) sigue visible en este dispositivo hasta que se envíe.
 */
function aplicarPreciosPendientes(productos: ProductoCatalogo[]): ProductoCatalogo[] {
  const prices = readLocalPrices();
  const pricesUsd = readLocalPricesUsd();

  return productos.map((product) => {
    const copy = { ...product };
    const pending = prices[product.id];
    if (typeof pending === "number" && Number.isFinite(pending)) {
      copy.listPrice = pending;
    }
    const pendingUsd = pricesUsd[product.id];
    if (typeof pendingUsd === "number" && Number.isFinite(pendingUsd)) {
      copy.priceUsd = pendingUsd;
    }
    return copy;
  });
}

/**
 * Ediciones de producto en vuelo. Se superponen a lo que llega de Firestore
 * para que un snapshot antiguo no revierta el formulario mientras se guarda.
 */
const pendingProductEdits = new Map<string, Partial<ProductoCatalogo>>();

function aplicarEdicionesPendientes(
  productos: ProductoCatalogo[],
): ProductoCatalogo[] {
  if (pendingProductEdits.size === 0) return productos;

  return productos.map((product) => {
    const pending = pendingProductEdits.get(product.id);
    return pending ? { ...product, ...pending } : product;
  });
}

function prepararCatalogo(productos: ProductoCatalogo[]): ProductoCatalogo[] {
  return aplicarEdicionesPendientes(aplicarPreciosPendientes(productos));
}

/**
 * Precios privados que llegan de la API. El documento público de Firestore ya
 * no contiene precios; se combinan aquí antes de aplicar los pendientes locales.
 */
const SERVER_PRICES_CACHE_KEY = "fica-catalogo-precios-servidor";

function readCachedServerPrices(): Record<string, PrecioProductoRemoto> {
  try {
    const raw = localStorage.getItem(SERVER_PRICES_CACHE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, PrecioProductoRemoto>)
      : {};
  } catch {
    return {};
  }
}

function writeCachedServerPrices(
  prices: Record<string, PrecioProductoRemoto>,
): void {
  try {
    localStorage.setItem(SERVER_PRICES_CACHE_KEY, JSON.stringify(prices));
  } catch {
    /* almacenamiento no disponible */
  }
}

let preciosServidor: Record<string, PrecioProductoRemoto> =
  readCachedServerPrices();
let productosBase: ProductoCatalogo[] = [];

function aplicarPreciosServidor(
  productos: ProductoCatalogo[],
): ProductoCatalogo[] {
  if (isMockActive() || Object.keys(preciosServidor).length === 0) {
    return productos;
  }

  return productos.map((product) => {
    const extra = preciosServidor[product.id];

    if (!extra) {
      return product;
    }

    const copy: ProductoCatalogo = { ...product };

    if (typeof extra.listPrice === "number") {
      copy.listPrice = extra.listPrice;
    }

    if (typeof extra.priceUsd === "number") {
      copy.priceUsd = extra.priceUsd;
    }

    if (extra.variaciones && Array.isArray(copy.variaciones)) {
      copy.variaciones = copy.variaciones.map((variacion) => {
        const price = extra.variaciones?.[variacion.id];

        if (!price) {
          return variacion;
        }

        return {
          ...variacion,
          ...(typeof price.price === "number" ? { price: price.price } : {}),
          ...(typeof price.priceUsd === "number"
            ? { priceUsd: price.priceUsd }
            : {}),
        };
      });
    }

    return copy;
  });
}

export function getProductDateMs(producto: ProductoCatalogo): number {
  return parseTimestampMs(producto.createdAt);
}

function ordenarCatalogoRecientes(productos: ProductoCatalogo[]): ProductoCatalogo[] {
  return sortNewestFirst(productos, getProductDateMs);
}

function recomputarCatalogo(): void {
  if (productosBase.length === 0) {
    return;
  }

  catalogo = ordenarCatalogoRecientes(
    prepararCatalogo(aplicarPreciosServidor(productosBase)),
  );
  emit();
}

const SERVER_CATALOG_REFRESH_MIN_GAP_MS = 5 * 60 * 1000;
const SERVER_CATALOG_POLL_INTERVAL_MS = 30 * 60 * 1000;

let refreshPreciosInFlight: Promise<void> | null = null;
let lastPreciosRefreshAt = 0;
let refreshCatalogoInFlight: Promise<void> | null = null;
let lastCatalogoRefreshAt = 0;

async function refreshCatalogoServidor(force = false): Promise<void> {
  if (isMockActive()) {
    return;
  }

  if (refreshCatalogoInFlight) {
    return refreshCatalogoInFlight;
  }

  if (!force && Date.now() - lastCatalogoRefreshAt < SERVER_CATALOG_REFRESH_MIN_GAP_MS) {
    return;
  }

  refreshCatalogoInFlight = (async () => {
    try {
      const result = await fetchCatalogoProductos(force ? null : catalogoVersion);

      if (result.ok && result.data) {
        lastCatalogoRefreshAt = Date.now();
        if (result.data.changed === false) {
          return;
        }
        if (Array.isArray(result.data.productos)) {
          productosBase = result.data.productos as ProductoCatalogo[];
          catalogoVersion = result.data.version ?? null;
          recomputarCatalogo();
          return;
        }
      }

      // Respaldo: si la API web no responde y todavía no tenemos catálogo local,
      // leemos una sola vez desde Firestore cliente.
      if (productosBase.length === 0) {
        try {
          const snapshot = await getDocs(
            query(collection(getDb(), "productos"), limit(200)),
          );
          productosBase = snapshot.docs.map(
            (doc) => ({ id: doc.id, ...doc.data() }) as ProductoCatalogo,
          );
          lastCatalogoRefreshAt = Date.now();
          recomputarCatalogo();
        } catch (error) {
          console.warn("[catalog] No se pudo leer el catálogo de respaldo", error);
          if (!navigator.onLine) {
            reportFailure();
          }
        }
      }
    } finally {
      refreshCatalogoInFlight = null;
    }
  })();

  return refreshCatalogoInFlight;
}

let knownPreciosVersion: string | null = null;

async function refreshPreciosServidor(force = false): Promise<void> {
  if (isMockActive()) {
    return;
  }

  if (refreshPreciosInFlight) {
    return refreshPreciosInFlight;
  }

  if (!force && Date.now() - lastPreciosRefreshAt < SERVER_CATALOG_REFRESH_MIN_GAP_MS) {
    return;
  }

  refreshPreciosInFlight = (async () => {
    try {
      const result = await fetchPreciosCatalogo(
        force ? null : knownPreciosVersion,
      );

      if (result.ok && result.data) {
        if (typeof result.data.version === "string" && result.data.version) {
          knownPreciosVersion = result.data.version;
        }
        lastPreciosRefreshAt = Date.now();
        if (result.data.changed !== false && result.data.prices) {
          preciosServidor = result.data.prices;
          writeCachedServerPrices(preciosServidor);
          recomputarCatalogo();
        }
      }
    } finally {
      refreshPreciosInFlight = null;
    }
  })();

  return refreshPreciosInFlight;
}

/** Refresca catálogo y precios una sola vez tras operaciones en lote. */
export async function refreshCatalogoYPreciosServidor(force = true): Promise<void> {
  await Promise.all([
    refreshCatalogoServidor(force),
    refreshPreciosServidor(force),
  ]);
}

export function getCatalogo(): ProductoCatalogo[] {
  return [...catalogo];
}

/** Precio vigente del catálogo en tiempo real (listPrice > price > precio). */
export function getPrecioLocal(producto: ProductoCatalogo): number {
  return (
    numberValue(producto.listPrice, producto.price, producto.precio, producto.unitPrice) ?? 0
  );
}

/** Variaciones válidas de un producto (con nombre no vacío). */
export function getVariaciones(producto: ProductoCatalogo | null | undefined): ProductoVariacion[] {
  const raw = producto?.variaciones;
  if (!Array.isArray(raw)) return [];

  return raw.filter(
    (variacion): variacion is ProductoVariacion =>
      Boolean(
        variacion &&
        typeof variacion === "object" &&
        typeof variacion.name === "string" &&
        variacion.name.trim().length > 0,
      ),
  );
}

/** Busca una variación por su id dentro de un producto. */
export function getVariacionById(
  producto: ProductoCatalogo | null | undefined,
  variacionId: string | null | undefined,
): ProductoVariacion | null {
  if (!variacionId) return null;
  return getVariaciones(producto).find((variacion) => variacion.id === variacionId) ?? null;
}

/** Nombre de la variación seleccionada (o la del producto si no se eligió ninguna). */
export function getNombreVariacion(
  producto: ProductoCatalogo | null | undefined,
  variacionId: string | null | undefined,
): string {
  return getVariacionById(producto, variacionId)?.name ?? "";
}

/**
 * Precio efectivo de un producto considerando la variación seleccionada.
 * Si la variación define su propio precio, se usa ese; si no, el del producto.
 */
export function getPrecioVariacion(
  producto: ProductoCatalogo | null | undefined,
  variacionId: string | null | undefined,
): number {
  const variacion = getVariacionById(producto, variacionId);
  if (variacion) {
    const precioVariacion = numberValue(variacion.price);
    if (precioVariacion !== null) return precioVariacion;
  }
  return producto ? getPrecioLocal(producto) : 0;
}

/** Precio vigente en USD del catálogo (priceUsd > listPriceUsd > precioUsd). */
export function getPrecioUsdLocal(producto: ProductoCatalogo): number {
  return (
    numberValue(
      producto.priceUsd,
      producto.listPriceUsd,
      producto.precioUsd,
      producto.unitPriceUsd,
    ) ?? 0
  );
}

/** Precio USD efectivo de una variación (hereda el del producto si no tiene). */
export function getPrecioUsdVariacion(
  producto: ProductoCatalogo | null | undefined,
  variacionId: string | null | undefined,
): number {
  const variacion = getVariacionById(producto, variacionId);
  if (variacion) {
    const precioUsd = numberValue(variacion.priceUsd);
    if (precioUsd !== null && precioUsd > 0) return precioUsd;
  }
  return producto ? getPrecioUsdLocal(producto) : 0;
}

export interface PriceSyncResult {
  ok: boolean;
  error: string | null;
}

async function priceSyncError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown };
    if (typeof body.error === "string" && body.error.trim()) return body.error;
  } catch {
    /* respuesta sin JSON */
  }
  return `HTTP ${res.status}`;
}

async function syncPriceToServer(
  productId: string,
  price: number,
): Promise<PriceSyncResult> {
  const { webUrl } = getConfig();
  const appSecret = getEffectiveSecret();

  if (!webUrl || !appSecret) {
    return { ok: false, error: "Sin conexión configurada para sincronizar." };
  }

  try {
    const res = await fetch(
      `${webUrl}/api/electron/productos/${encodeURIComponent(productId)}/precio`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${appSecret}`,
        },
        body: JSON.stringify({ price }),
      },
    );

    if (!res.ok) {
      return { ok: false, error: await priceSyncError(res) };
    }

    const prices = readLocalPrices();
    if (prices[productId] !== undefined) {
      delete prices[productId];
      writeLocalPrices(prices);
    }

    return { ok: true, error: null };
  } catch (error) {
    console.warn("[catalog] No se pudo sincronizar el precio con el servidor", error);
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function syncPriceUsdToServer(
  productId: string,
  priceUsd: number,
): Promise<PriceSyncResult> {
  const { webUrl } = getConfig();
  const appSecret = getEffectiveSecret();

  if (!webUrl || !appSecret) {
    return { ok: false, error: "Sin conexión configurada para sincronizar." };
  }

  try {
    const res = await fetch(
      `${webUrl}/api/electron/productos/${encodeURIComponent(productId)}/precio`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${appSecret}`,
        },
        body: JSON.stringify({ priceUsd }),
      },
    );

    if (!res.ok) {
      return { ok: false, error: await priceSyncError(res) };
    }

    const prices = readLocalPricesUsd();
    if (prices[productId] !== undefined) {
      delete prices[productId];
      writeLocalPricesUsd(prices);
    }

    return { ok: true, error: null };
  } catch (error) {
    console.warn("[catalog] No se pudo sincronizar el precio USD con el servidor", error);
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Guarda un precio y lo sincroniza con Firestore (vía la API protegida), para
 * que quede disponible en tiempo real en cualquier otra instalación. Registra
 * el cambio en el historial del producto.
 */
export function setPrecioLocal(
  productId: string,
  price: number,
  origen: "manual" | "restauracion" = "manual",
): Promise<PriceSyncResult> {
  const clean = Math.max(0, Number.isFinite(price) ? price : 0);

  const product = catalogo.find((entry) => entry.id === productId);
  const before = snapshotProducto(product);
  const previous = before.precio;

  const prices = readLocalPrices();
  prices[productId] = clean;
  writeLocalPrices(prices);

  preciosServidor[productId] = {
    ...(preciosServidor[productId] ?? {}),
    listPrice: clean,
  };

  if (product) {
    product.listPrice = clean;
  }
  emit();

  if (previous !== clean) {
    const after = snapshotProducto(product);
    void recordProductChange(
      productId,
      before,
      after,
      origen === "restauracion" ? "restauracion" : "precio",
    );
  }

  return syncPriceToServer(productId, clean);
}

/** Guarda el precio USD y lo sincroniza con Firestore. */
export async function setPrecioUsdLocal(
  productId: string,
  priceUsd: number,
): Promise<PriceSyncResult> {
  const clean = Math.max(0, Number.isFinite(priceUsd) ? priceUsd : 0);

  const prices = readLocalPricesUsd();
  prices[productId] = clean;
  writeLocalPricesUsd(prices);

  preciosServidor[productId] = {
    ...(preciosServidor[productId] ?? {}),
    priceUsd: clean,
  };

  const product = catalogo.find((entry) => entry.id === productId);
  if (product) {
    product.priceUsd = clean;
  }
  emit();

  return syncPriceUsdToServer(productId, clean);
}

export interface SyncResult {
  ok: boolean;
  total: number;
  failed: { id: string; reason: string }[];
}

/** Reenvía al servidor los precios pendientes (editados sin conexión). */
export async function syncAllPreciosToServer(): Promise<SyncResult> {
  const { webUrl } = getConfig();
  const appSecret = getEffectiveSecret();
  const prices = readLocalPrices();
  const pricesUsd = readLocalPricesUsd();
  const ids = Object.keys(prices);
  const idsUsd = Object.keys(pricesUsd);
  const total = ids.length + idsUsd.length;

  if (!webUrl || !appSecret) {
    return {
      ok: false,
      total,
      failed: [...ids, ...idsUsd].map((id) => ({
        id,
        reason: "webUrl o appSecret no configurados (revisa .env)",
      })),
    };
  }

  const failed: SyncResult["failed"] = [];

  for (const id of ids) {
    try {
      const res = await fetch(
        `${webUrl}/api/electron/productos/${encodeURIComponent(id)}/precio`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${appSecret}`,
          },
          body: JSON.stringify({ price: prices[id] }),
        },
      );

      if (res.ok) {
        const pending = readLocalPrices();
        if (pending[id] !== undefined) {
          delete pending[id];
          writeLocalPrices(pending);
        }
      } else {
        failed.push({ id, reason: `HTTP ${res.status}` });
      }
    } catch (error) {
      failed.push({
        id,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  for (const id of idsUsd) {
    try {
      const res = await fetch(
        `${webUrl}/api/electron/productos/${encodeURIComponent(id)}/precio`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${appSecret}`,
          },
          body: JSON.stringify({ priceUsd: pricesUsd[id] }),
        },
      );

      if (res.ok) {
        const pending = readLocalPricesUsd();
        if (pending[id] !== undefined) {
          delete pending[id];
          writeLocalPricesUsd(pending);
        }
      } else {
        failed.push({ id, reason: `HTTP ${res.status}` });
      }
    } catch (error) {
      failed.push({
        id,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // No recargamos aquí todos los precios: este reenvío corre cada 60 s y
  // `refreshPreciosServidor` ya tiene su propio timer (5 min). Tras editar un
  // precio se refresca explícitamente en los puntos de creación/actualización.
  return { ok: failed.length === 0, total, failed };
}

/**
 * Elimina un producto del catálogo en Firestore (vía la API protegida de la web).
 * Optimista: si la API confirma, se descarta del estado local al instante.
 */
export async function eliminarProductoCatalogo(
  id: string,
): Promise<{ ok: boolean; error: string | null }> {
  if (getNetworkState() === "offline") {
    await enqueueOp("eliminar_producto", { id });
    return { ok: true, error: null };
  }

  const result = await eliminarProducto(id);

  if (!result.ok && result.status === null) {
    await enqueueOp("eliminar_producto", { id });
    return { ok: true, error: null };
  }

  if (result.ok) {
    const wasPresent = catalogo.some((product) => product.id === id);
    productosBase = productosBase.filter((product) => product.id !== id);
    catalogo = catalogo.filter((product) => product.id !== id);

    if (wasPresent) {
      emit();
    }

    void borrarHistorialProducto(id);
    delete preciosServidor[id];
    void refreshCatalogoServidor(true);

    return { ok: true, error: null };
  }

  return {
    ok: false,
    error: result.error ?? "No se pudo eliminar el producto.",
  };
}

import type { ProductoUpdate } from "../lib/web-api";

export interface ProductoUpdateLocal extends ProductoUpdate {}

/**
 * Crea un producto nuevo en Firestore (vía la API protegida de la web).
 * El catálogo local se actualiza solo (Firestore onSnapshot).
 */
export async function crearProductoCatalogo(
  campos: ProductoUpdateLocal,
  options?: { skipRefresh?: boolean },
): Promise<{ ok: boolean; id: string | null; error: string | null }> {
  if (getNetworkState() === "offline") {
    await enqueueOp("crear_producto", { campos });
    return { ok: true, id: null, error: null };
  }

  const result = await crearProductoApi(campos);

  if (!result.ok && result.status === null) {
    await enqueueOp("crear_producto", { campos });
    return { ok: true, id: null, error: null };
  }

  if (result.ok && result.data) {
    if (!options?.skipRefresh) {
      void refreshCatalogoServidor(true);
      void refreshPreciosServidor(true);
    }
    return { ok: true, id: result.data.id, error: null };
  }

  return { ok: false, id: null, error: result.error ?? "No se pudo crear el producto." };
}

/**
 * Actualiza campos editables de un producto en Firestore (vía la API protegida
 * de la web) y refleja el cambio en el catálogo local en tiempo real.
 */
export async function actualizarProductoCatalogo(
  id: string,
  campos: ProductoUpdateLocal,
  options?: { skipRefresh?: boolean },
): Promise<{ ok: boolean; error: string | null }> {
  const product = catalogo.find((entry) => entry.id === id);
  const before = snapshotProducto(product);
  const original = product ? { ...product } : null;

  // Optimista: el formulario no parpadea si llega un snapshot antiguo mientras
  // la API guarda. Los campos pendientes se superponen hasta confirmar.
  if (product) {
    pendingProductEdits.set(id, {
      ...(pendingProductEdits.get(id) ?? {}),
      ...campos,
    });
    Object.assign(product, campos);
    emit();
  }

  const result = await actualizarProducto(id, campos);

  if (!result.ok) {
    if (result.status === null) {
      await enqueueOp("actualizar_producto", { id, campos });
      return { ok: true, error: null };
    }
    pendingProductEdits.delete(id);
    if (product && original) {
      Object.assign(product, original);
      emit();
    }
    return {
      ok: false,
      error: result.error ?? "No se pudo actualizar el producto.",
    };
  }

  pendingProductEdits.delete(id);

  if (product) {
    for (const [key, value] of Object.entries(campos)) {
      product[key] = value;
    }
    emit();

    const after = snapshotProducto(product);
    void recordProductChange(id, before, after, "edicion");
  }

  if (!options?.skipRefresh) {
    void refreshCatalogoServidor(true);
    void refreshPreciosServidor(true);
  }

  return { ok: true, error: null };
}

/** Limpia la edición pendiente cuando la cola offline logra sincronizarla. */
export function clearPendingProductEdit(id: string): void {
  pendingProductEdits.delete(id);
}

export function findProducto(productId: unknown, name: unknown): ProductoCatalogo | null {  const id = typeof productId === "string" ? productId : "";
  const productName = typeof name === "string" ? name.trim().toLowerCase() : "";

  return (
    catalogo.find((product) => product.id === id) ??
    catalogo.find((product) => product.name?.trim().toLowerCase() === productName) ??
    null
  );
}

let inFlightLoad: Promise<ProductoCatalogo[]> | null = null;

/** ¿Ya respondió el servidor? Distingue «no hay productos» de «no se pudo cargar». */
export function catalogoRecibido(): boolean {
  return isMockActive() || lastCatalogoRefreshAt > 0;
}

/**
 * Carga el catálogo desde Firestore. Optimizado para no leer el servidor en
 * cada llamada: si ya hay datos en memoria (de `onSnapshot` o de una carga
 * previa) se devuelven sin hacer `getDocs`, y las llamadas concurrentes se
 * deduplican. `force: true` fuerza una lectura fresca.
 */
export async function loadCatalogo(options?: {
  force?: boolean;
}): Promise<ProductoCatalogo[]> {
  if (isMockActive()) {
    const { getDevProductos } = await import("../lib/dev-backend");
    catalogo = ordenarCatalogoRecientes(
      prepararCatalogo(getDevProductos() as ProductoCatalogo[]),
    );
    emit();
    return getCatalogo();
  }

  if (catalogo.length > 0 && !options?.force) {
    return getCatalogo();
  }

  if (inFlightLoad) {
    return inFlightLoad;
  }

  inFlightLoad = (async () => {
    try {
      await Promise.all([
        refreshCatalogoServidor(Boolean(options?.force)),
        refreshPreciosServidor(Boolean(options?.force)),
      ]);
      return getCatalogo();
    } finally {
      inFlightLoad = null;
    }
  })();

  return inFlightLoad;
}

/**
 * Mantiene el catálogo sincronizado vía API web cacheada (Redis/Next con
 * versión), evitando lecturas completas a Firestore en cada arranque tras >30 min.
 */
export function startCatalogoLive(): () => void {
  if (unsubscribeSnapshot) {
    return unsubscribeSnapshot;
  }

  // Modo dev simulado: el catálogo vive en el almacén local (sin Firestore).
  if (isMockActive()) {
    let cleanup: () => void = () => {};
    void import("../lib/dev-backend").then(({ getDevProductos, subscribeDevProductos }) => {
      catalogo = ordenarCatalogoRecientes(
        prepararCatalogo(getDevProductos() as ProductoCatalogo[]),
      );
      emit();
      cleanup = subscribeDevProductos((productos) => {
        catalogo = ordenarCatalogoRecientes(
          prepararCatalogo(productos as ProductoCatalogo[]),
        );
        emit();
      });
    });

    const unsubscribe = (): void => {
      cleanup();
      unsubscribeSnapshot = null;
    };
    unsubscribeSnapshot = unsubscribe;
    return unsubscribe;
  }

  const refreshIfVisible = (): void => {
    if (document.visibilityState !== "hidden") {
      void refreshCatalogoServidor();
      void refreshPreciosServidor();
    }
  };
  void refreshCatalogoServidor();
  void refreshPreciosServidor();
  const syncTimer = window.setInterval(
    refreshIfVisible,
    SERVER_CATALOG_POLL_INTERVAL_MS,
  );
  document.addEventListener("visibilitychange", refreshIfVisible);

  const cleanup = (): void => {
    window.clearInterval(syncTimer);
    document.removeEventListener("visibilitychange", refreshIfVisible);
    unsubscribeSnapshot = null;
  };

  unsubscribeSnapshot = cleanup;
  return cleanup;
}

export function subscribeCatalogo(listener: CatalogoListener): () => void {
  listeners.add(listener);
  listener(getCatalogo());

  return () => {
    listeners.delete(listener);
  };
}
