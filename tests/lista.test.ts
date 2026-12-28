import { describe, expect, it } from "vitest";
import { resumenProductos, totalConocido, totalHtml } from "../src/ui/lista";
import type { SolicitudRemota } from "../src/lib/web-api";

const item = (data: Record<string, unknown>) => data as unknown as SolicitudRemota;

describe("celdas de las listas", () => {
  it("resume productos con variante, cantidad y cuántos faltan", () => {
    expect(
      resumenProductos(item({ products: [{ name: "TLC 5", variacionName: "Gas", quantity: 2 }, { name: "B" }, { name: "C" }] })),
    ).toEqual({ nombre: "TLC 5", detalle: "Gas · 2 unidades · +2 productos" });
    expect(resumenProductos(item({ products: [] }))).toEqual({ nombre: "—", detalle: "" });
  });

  it("no muestra un total parcial si falta algún precio", () => {
    const products = [{ name: "A", unitPrice: 1000 }, { name: "B" }];
    expect(totalConocido(item({ products }))).toBeNull();
    expect(totalConocido(item({ products, total: 5000 }))).toBe(5000);
    expect(totalConocido(item({ products: [products[0]] }))).toBeGreaterThan(0);
  });

  it("en OT agrega el saldo solo cuando hay abonos", () => {
    const ot = { products: [], total: 10_000 };
    expect(totalHtml(item(ot), true)).not.toContain("Saldo");
    expect(totalHtml(item({ ...ot, pagos: [{ monto: 4000 }] }), true)).toContain("Saldo $ 6.000");
    expect(totalHtml(item({ ...ot, pagos: [{ monto: 10_000 }] }), true)).toContain("Pagada");
    expect(totalHtml(item({ ...ot, pagos: [{ monto: 4000 }] }))).not.toContain("Saldo");
  });

  it("escapa lo que escribe el cliente", () => {
    expect(resumenProductos(item({ products: [{ name: "<b>" }] })).nombre).toBe("<b>");
    expect(totalHtml(item({ total: 0 }))).toContain("—");
  });
});
