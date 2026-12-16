import { describe, expect, it } from "vitest";
import { escalaImagen } from "../src/lib/pdf-image";

describe("imágenes incrustadas en los PDF", () => {
  it("reduce el lado mayor al máximo indicado", () => {
    expect(escalaImagen(2000, 1000, 720)).toEqual({ width: 720, height: 360 });
    expect(escalaImagen(1000, 2000, 720)).toEqual({ width: 360, height: 720 });
  });

  it("no amplía imágenes pequeñas", () => {
    expect(escalaImagen(400, 300, 720)).toEqual({ width: 400, height: 300 });
  });

  it("mantiene una proporción mínima de 1 px", () => {
    expect(escalaImagen(5000, 10, 720).height).toBe(1);
    expect(escalaImagen(1, 1, 720)).toEqual({ width: 1, height: 1 });
  });

  it("tolera dimensiones inválidas", () => {
    expect(escalaImagen(0, 0, 720)).toEqual({ width: 1, height: 1 });
    expect(escalaImagen(Number.NaN, Number.NaN, 720)).toEqual({ width: 1, height: 1 });
  });
});
