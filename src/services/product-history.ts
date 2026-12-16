import { kvGet, kvSet } from "../lib/kv";

/**
 * Historial de cambios de un producto (nombres, precios, catálogo, categoría,
 * capacidad y estados). Se persiste en el store durable (SQLite vía Tauri, con
 * fallback a localStorage) para poder ver precios/nombres anteriores y
 * restaurar un precio si se cambió por error.
 *
 * Nota: el historial es local a esta app de escritorio. Los cambios de precio
 * hechos desde la web o la app móvil no se registran aquí (la API protegida no
 * devuelve historia previa), pero cualquier cambio hecho desde este panel sí.
 */

export type CampoHistoricoTipo = "texto" | "precio" | "booleano";

export interface CambioHistorico {
  campo: string;
  etiqueta: string;
  tipo: CampoHistoricoTipo;
  anterior: string | null;
  nuevo: string | null;
}

export interface ProductHistoryEntry {
  ts: number;
  tipo: "precio" | "edicion" | "restauracion";
  cambios: CambioHistorico[];
}

export interface ProductoSnapshot {
  name: string;
  modelo: string;
  serie: string;
  precio: number;
  catalog: string;
  category: string;
  capacity: string;
  isOutOfStock: boolean;
  isFeatured: boolean;
  variaciones: string;
}

const HISTORIAL_PREFIX = "product-history:";
const MAX_ENTRIES = 100;

interface ProductoPrecioLike {
  listPrice?: unknown;
  price?: unknown;
  precio?: unknown;
  unitPrice?: unknown;
}

function precioDe(product: ProductoPrecioLike | null | undefined): number {
  if (!product) return 0;
  for (const value of [product.listPrice, product.price, product.precio, product.unitPrice]) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return 0;
}

function textoDe(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

/** Resumen legible de las variaciones de un producto para el historial. */
function variacionesDe(
  product: Record<string, unknown> | null | undefined,
): string {
  const raw = product?.variaciones;
  if (!Array.isArray(raw)) return "";
  return raw
    .filter(
      (variacion): variacion is Record<string, unknown> =>
        Boolean(variacion && typeof variacion === "object"),
    )
    .map((variacion) => {
      const name = textoDe(variacion.name).trim();
      if (!name) return "";
      const price = Number(variacion.price);
      if (Number.isFinite(price) && price > 0) {
        return `${name} ($${Math.round(price).toLocaleString("es-CL")})`;
      }
      return name;
    })
    .filter(Boolean)
    .join(", ");
}

/** Captura el estado actual de un producto para comparar antes/después. */
export function snapshotProducto(
  product: Record<string, unknown> | null | undefined,
): ProductoSnapshot {
  if (!product) return snapshotVacio();

  return {
    name: textoDe(product.name),
    modelo: textoDe(product.modelo),
    serie: textoDe(product.serie),
    precio: precioDe(product as ProductoPrecioLike),
    catalog: textoDe(product.catalog ?? product.catalogo),
    category: textoDe(product.category ?? product.categoria),
    capacity: textoDe(product.capacity),
    isOutOfStock: Boolean(product.isOutOfStock),
    isFeatured: Boolean(product.isFeatured),
    variaciones: variacionesDe(product),
  };
}

function snapshotVacio(): ProductoSnapshot {
  return {
    name: "",
    modelo: "",
    serie: "",
    precio: 0,
    catalog: "",
    category: "",
    capacity: "",
    isOutOfStock: false,
    isFeatured: false,
    variaciones: "",
  };
}

function formatValor(tipo: CampoHistoricoTipo, value: string | number | boolean): string | null {
  if (tipo === "precio") {
    const num = typeof value === "number" ? value : Number(String(value));
    return Number.isFinite(num) ? String(Math.max(0, num)) : null;
  }
  if (tipo === "booleano") return Boolean(value) ? "Sí" : "No";
  return String(value);
}

const CAMPOS_TRAZABLES: {
  key: keyof ProductoSnapshot;
  etiqueta: string;
  tipo: CampoHistoricoTipo;
}[] = [
  { key: "name", etiqueta: "Nombre", tipo: "texto" },
  { key: "modelo", etiqueta: "Modelo", tipo: "texto" },
  { key: "serie", etiqueta: "Serie", tipo: "texto" },
  { key: "precio", etiqueta: "Precio", tipo: "precio" },
  { key: "catalog", etiqueta: "Catálogo", tipo: "texto" },
  { key: "category", etiqueta: "Categoría", tipo: "texto" },
  { key: "capacity", etiqueta: "Capacidad", tipo: "texto" },
  { key: "isOutOfStock", etiqueta: "Agotado", tipo: "booleano" },
  { key: "isFeatured", etiqueta: "Destacado", tipo: "booleano" },
  { key: "variaciones", etiqueta: "Variaciones", tipo: "texto" },
];

function diffSnapshots(
  before: ProductoSnapshot,
  after: ProductoSnapshot,
): CambioHistorico[] {
  const cambios: CambioHistorico[] = [];
  for (const campo of CAMPOS_TRAZABLES) {
    const anterior = before[campo.key];
    const nuevo = after[campo.key];
    if (anterior === nuevo) continue;

    cambios.push({
      campo: campo.key,
      etiqueta: campo.etiqueta,
      tipo: campo.tipo,
      anterior: formatValor(campo.tipo, anterior),
      nuevo: formatValor(campo.tipo, nuevo),
    });
  }
  return cambios;
}

function keyFor(productId: string): string {
  return `${HISTORIAL_PREFIX}${productId}`;
}

function isEntry(value: unknown): value is ProductHistoryEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.ts === "number" &&
    Number.isFinite(entry.ts) &&
    (entry.tipo === "precio" ||
      entry.tipo === "edicion" ||
      entry.tipo === "restauracion") &&
    Array.isArray(entry.cambios)
  );
}

/** Historial de un producto, ordenado del más reciente al más antiguo. */
export async function getProductHistory(productId: string): Promise<ProductHistoryEntry[]> {
  try {
    const raw = await kvGet(keyFor(productId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isEntry).sort((a, b) => b.ts - a.ts);
  } catch {
    return [];
  }
}

/** Registra un cambio detectado entre dos snapshots del producto. */
export async function recordProductChange(
  productId: string,
  before: ProductoSnapshot,
  after: ProductoSnapshot,
  tipo: ProductHistoryEntry["tipo"] = "edicion",
): Promise<void> {
  const cambios = diffSnapshots(before, after);
  if (cambios.length === 0) return;

  const entries = await getProductHistory(productId);
  const updated = [{ ts: Date.now(), tipo, cambios }, ...entries].slice(0, MAX_ENTRIES);
  await kvSet(keyFor(productId), JSON.stringify(updated));
}

/** Elimina todo el historial de un producto (p. ej. al borrar el producto). */
export async function borrarHistorialProducto(productId: string): Promise<void> {
  try {
    await kvSet(keyFor(productId), "[]");
  } catch {
    /* sin almacenamiento disponible */
  }
}