import { beforeEach, describe, expect, it } from "vitest";
import {
  PAGE_SIZE,
  getPage,
  pageSlice,
  resetPage,
  setPage,
  totalPagesOf,
} from "../src/ui/pagination";

const items = Array.from({ length: 95 }, (_, index) => index + 1);

describe("paginación de listas largas", () => {
  beforeEach(() => resetPage("test"));

  it("calcula el total de páginas", () => {
    expect(totalPagesOf(0)).toBe(1);
    expect(totalPagesOf(1)).toBe(1);
    expect(totalPagesOf(PAGE_SIZE)).toBe(1);
    expect(totalPagesOf(PAGE_SIZE + 1)).toBe(2);
    expect(totalPagesOf(95)).toBe(4);
  });

  it("devuelve el tramo de la página actual", () => {
    expect(pageSlice("test", items)).toHaveLength(PAGE_SIZE);
    setPage("test", 4);
    const ultima = pageSlice("test", items);
    expect(ultima).toHaveLength(95 - PAGE_SIZE * 3);
    expect(ultima[0]).toBe(PAGE_SIZE * 3 + 1);
  });

  it("no permite páginas fuera de rango", () => {
    setPage("test", 99);
    const tramo = pageSlice("test", items);
    expect(getPage("test")).toBe(4);
    expect(tramo[0]).toBe(PAGE_SIZE * 3 + 1);

    setPage("test", -5);
    expect(getPage("test")).toBe(1);
  });

  it("vuelve a la página 1 al reiniciar", () => {
    setPage("test", 3);
    resetPage("test");
    expect(getPage("test")).toBe(1);
  });
});
