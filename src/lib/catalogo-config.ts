import type { CatalogConfigData, CatalogDefinition, CategoryDefinition } from "./web-api";
import { normalizeText } from "./normalize-text";

/** Campos del producto que dicen dónde está ubicado (web antigua y actual). */
export interface UbicacionProducto {
  catalog?: unknown;
  catalogo?: unknown;
  catalogue?: unknown;
  category?: unknown;
  categoria?: unknown;
}

export interface GrupoCatalogo {
  catalogo: CatalogDefinition;
  categorias: CategoryDefinition[];
}

const texto = (valor: unknown): string => (typeof valor === "string" ? valor.trim() : "");

/** Id legible para la web a partir de un nombre: "Línea TLC" → "linea-tlc". */
export function slugify(nombre: string): string {
  return nombre
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

/** Primer id sin usar: "industrial", "industrial-2"… */
export function idLibre(base: string, usados: string[]): string {
  let id = base;
  for (let n = 2; usados.includes(id); n += 1) id = `${base}-${n}`;
  return id;
}

export function catalogoDeProducto(producto: UbicacionProducto): string {
  return texto(producto.catalog ?? producto.catalogo ?? producto.catalogue);
}

export function categoriaDeProducto(producto: UbicacionProducto): string {
  return texto(producto.category ?? producto.categoria);
}

export function productosDeCatalogo<T extends UbicacionProducto>(productos: T[], catalogo: CatalogDefinition): T[] {
  return productos.filter((producto) => {
    const raw = catalogoDeProducto(producto);
    return raw !== "" && (raw === catalogo.id || raw === catalogo.label);
  });
}

/**
 * La categoría vive dentro de un catálogo: no cuenta productos de otra línea
 * que reutilice el mismo id (p. ej. "industrial" o "cafe").
 */
export function productosDeCategoria<T extends UbicacionProducto>(
  productos: T[],
  categoria: CategoryDefinition,
  config: CatalogConfigData,
): T[] {
  const catalogo = config.catalogs.find((entry) => entry.id === categoria.catalogId);
  return productos.filter((producto) => {
    const raw = categoriaDeProducto(producto);
    if (raw === "" || (raw !== categoria.id && raw !== categoria.label)) return false;
    const rawCatalogo = catalogoDeProducto(producto);
    return rawCatalogo === "" || rawCatalogo === categoria.catalogId || rawCatalogo === catalogo?.label;
  });
}

/**
 * Productos del catálogo que no están en ninguna de sus categorías: los que no
 * tienen y los que apuntan a una que se eliminó o se movió a otro catálogo.
 */
export function productosSinCategoria<T extends UbicacionProducto>(
  productos: T[],
  catalogo: CatalogDefinition,
  config: CatalogConfigData,
): T[] {
  const validas = new Set(
    config.categories.filter((c) => c.catalogId === catalogo.id).flatMap((c) => [c.id, c.label]),
  );
  return productosDeCatalogo(productos, catalogo).filter((producto) => !validas.has(categoriaDeProducto(producto)));
}

/**
 * Dónde está hoy un producto: "Molinos · Línea MK", o solo "Molinos" si va
 * directo en el catálogo (la categoría es opcional).
 */
export function ubicacionProducto(producto: UbicacionProducto, config: CatalogConfigData): string {
  const rawCatalogo = catalogoDeProducto(producto);
  if (!rawCatalogo) return "Sin catálogo";
  const catalogo = config.catalogs.find((c) => c.id === rawCatalogo || c.label === rawCatalogo);
  const rawCategoria = categoriaDeProducto(producto);
  const categoria = config.categories.find(
    (c) => (c.id === rawCategoria || c.label === rawCategoria) && (!catalogo || c.catalogId === catalogo.id),
  );
  return [catalogo?.label ?? rawCatalogo, categoria?.label].filter(Boolean).join(" · ");
}

/**
 * Catálogos con sus categorías, según la búsqueda. Si coincide el catálogo se
 * muestra entero; si solo coincide una categoría, aparece dentro del suyo.
 */
export function agruparCatalogos(config: CatalogConfigData, busqueda = ""): GrupoCatalogo[] {
  const query = normalizeText(busqueda.trim());
  const coincide = (...campos: string[]): boolean => normalizeText(campos.join(" ")).includes(query);

  return config.catalogs.flatMap((catalogo) => {
    const categorias = config.categories.filter((c) => c.catalogId === catalogo.id);
    if (!query || coincide(catalogo.label, catalogo.id)) return [{ catalogo, categorias }];
    const encontradas = categorias.filter((c) => coincide(c.label, c.description ?? "", c.id));
    return encontradas.length > 0 ? [{ catalogo, categorias: encontradas }] : [];
  });
}
