import { describe, expect, it } from "vitest";
import {
  agruparCatalogos,
  idLibre,
  productosDeCategoria,
  productosSinCategoria,
  slugify,
  ubicacionProducto,
} from "../src/lib/catalogo-config";

const config = {
  catalogs: [
    { id: "cafe", label: "Tostadores de café" },
    { id: "frutos", label: "Frutos secos" },
  ],
  categories: [
    { id: "industrial", catalogId: "cafe", label: "Industrial", description: "" },
    { id: "industrial", catalogId: "frutos", label: "Industrial", description: "Maní y trigo" },
  ],
};
const productos = [
  { id: "a", catalog: "cafe", category: "industrial" },
  { id: "b", catalogo: "Frutos secos", categoria: "Industrial" },
  { id: "c", catalog: "cafe", category: "" },
  { id: "d", catalog: "cafe", category: "ya-no-existe" },
  { id: "e" },
];
const ids = (items: { id: string }[]): string[] => items.map((item) => item.id);

describe("catálogos y categorías", () => {
  it("no mezcla categorías con el mismo id en catálogos distintos", () => {
    expect(ids(productosDeCategoria(productos, config.categories[0], config))).toEqual(["a"]);
    expect(ids(productosDeCategoria(productos, config.categories[1], config))).toEqual(["b"]);
  });

  it("muestra como sin categoría los que apuntan a una que ya no existe", () => {
    expect(ids(productosSinCategoria(productos, config.catalogs[0], config))).toEqual(["c", "d"]);
  });

  it("dice dónde está un producto", () => {
    expect(productos.map((p) => ubicacionProducto(p, config))).toEqual([
      "Tostadores de café · Industrial",
      "Frutos secos · Industrial",
      "Tostadores de café",
      "Tostadores de café",
      "Sin catálogo",
    ]);
  });

  it("al buscar una categoría la muestra dentro de su catálogo", () => {
    expect(agruparCatalogos(config, "mani")).toEqual([
      { catalogo: config.catalogs[1], categorias: [config.categories[1]] },
    ]);
    expect(agruparCatalogos(config, "CAFE")[0].categorias).toHaveLength(1);
    expect(agruparCatalogos(config, "zzz")).toEqual([]);
  });

  it("arma ids legibles y sin repetir", () => {
    expect(slugify("  Línea TLC (café) ")).toBe("linea-tlc-cafe");
    expect(idLibre("industrial", ["industrial", "industrial-2"])).toBe("industrial-3");
  });
});
