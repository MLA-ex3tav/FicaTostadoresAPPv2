import { formatMoney } from "../lib/currency";
import { normalizeText } from "../lib/normalize-text";
import { parseNumber } from "../lib/number";
import type { ProductoCatalogo } from "../services/catalog";

export function escapeHtml(value: unknown): string {
  const entities: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };
  return String(value ?? "").replace(/[&<>"']/g, (char) => entities[char] ?? char);
}

export function formatPrecio(valor: number): string {
  return new Intl.NumberFormat("es-CL", {
    style: "currency",
    currency: "CLP",
    maximumFractionDigits: 0,
  }).format(valor);
}

export function formatPrecioUsd(valor: number): string {
  return formatMoney(valor, "USD");
}

export function formatUsdInput(valor: number): string {
  return Number.isFinite(valor) ? valor.toFixed(2) : "";
}

export function parseUsdInput(value: string): number {
  const cleaned = String(value ?? "").replace(/[^0-9.,-]/g, "").trim();
  if (!cleaned) return 0;

  // "1,500" / "1,234,567": comas de miles, sin decimales.
  const parsed = /^\d{1,3}(,\d{3})+$/.test(cleaned)
    ? Number(cleaned.replace(/,/g, ""))
    : parseNumber(cleaned, NaN);

  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed * 100) / 100) : 0;
}

export function catalogoLabel(product: ProductoCatalogo): string {
  const raw = product.catalog ?? product.catalogo ?? product.catalogue;
  if (typeof raw === "string" && raw.trim()) {
    return raw.trim();
  }
  return "—";
}

export function matchesQuery(product: ProductoCatalogo, query: string): boolean {
  if (!query) return true;

  const term = normalizeText(query);
  const haystack = [
    product.name,
    product.modelo,
    product.serie,
    product.catalog,
    product.catalogo,
    product.categoria,
    product.category,
    product.id,
  ]
    .map((value) => normalizeText(String(value ?? "")))
    .join(" ");

  return haystack.includes(term);
}

export function productName(p: ProductoCatalogo): string {
  return p.name ?? p.modelo ?? "Sin nombre";
}

/**
 * Muestra el nombre con solo la primera letra en mayúscula (visualización).
 * No modifica el dato original.
 */
export function capitalizeFirst(texto: string): string {
  const lower = texto.trim().toLowerCase();
  return lower ? lower.charAt(0).toUpperCase() + lower.slice(1) : texto;
}

/** Limpia slugs para presentación; conserva intactos los valores del catálogo. */
export function formatVisualLabel(texto: string): string {
  return capitalizeFirst(texto.replace(/[-_]+/g, " ").replace(/\s+/g, " "));
}

export function productCatalog(p: ProductoCatalogo): string {
  return catalogoLabel(p);
}

export const SIN_CATEGORIA_LABEL = "Sin categoría";

/** Valor crudo de la categoría (vacío cuando el producto no tiene). */
export function productCategoryRaw(p: ProductoCatalogo): string {
  return String(p.categoria ?? p.category ?? "").trim();
}

/**
 * Etiqueta de categoría para mostrar. Los productos con catálogo pero sin
 * categoría caen en el bucket "Sin categoría" en lugar de quedar en blanco.
 */
export function productCategory(p: ProductoCatalogo): string {
  return productCategoryRaw(p) || SIN_CATEGORIA_LABEL;
}
