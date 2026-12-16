import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => new Map<string, string>());
vi.mock("../src/lib/kv", () => ({
  kvGet: async (key: string) => store.get(key) ?? null,
  kvSet: async (key: string, value: string) => {
    store.set(key, value);
  },
}));

describe("snapshot local para trabajar sin Firebase", () => {
  beforeEach(() => store.clear());
  afterEach(() => vi.useRealTimers());

  it("guarda y recupera solicitudes con su versión", async () => {
    const { loadSolicitudesSnapshot, saveSolicitudesSnapshot } = await import(
      "../src/services/offline-snapshot"
    );
    const snapshot = {
      cotizaciones: [{ id: "CO 03240", clientName: "Juan" }],
      soporte: [{ id: "ST 1", clientName: "Ana" }],
      version: 17,
      savedAt: 1234,
    } as never;

    await saveSolicitudesSnapshot(snapshot);
    expect(await loadSolicitudesSnapshot()).toEqual(snapshot);
  });

  it("guarda y recupera el catálogo", async () => {
    const { loadCatalogoSnapshot, saveCatalogoSnapshot } = await import(
      "../src/services/offline-snapshot"
    );
    const snapshot = {
      productos: [{ id: "p1", name: "Tostador" }],
      savedAt: 99,
    } as never;

    await saveCatalogoSnapshot(snapshot);
    expect(await loadCatalogoSnapshot()).toEqual(snapshot);
  });

  it("ignora un snapshot corrupto en vez de romper el arranque", async () => {
    store.set("snapshot:solicitudes", "{no es json");
    const { loadSolicitudesSnapshot } = await import(
      "../src/services/offline-snapshot"
    );
    expect(await loadSolicitudesSnapshot()).toBeNull();
  });

  it("el debounce agrupa varias escrituras en una sola", async () => {
    vi.useFakeTimers();
    const { debounceSave } = await import("../src/services/offline-snapshot");
    const save = vi.fn();
    const persistir = debounceSave(save, 300);

    persistir({ n: 1 });
    persistir({ n: 2 });
    persistir({ n: 3 });
    await vi.advanceTimersByTimeAsync(300);

    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith({ n: 3 });
  });

  it("considera fresco un snapshot sincronizado hace menos de 7 días", async () => {
    const { isSnapshotFresh } = await import("../src/services/offline-snapshot");
    const now = Date.UTC(2026, 5, 1);
    const dia = 24 * 60 * 60 * 1000;

    expect(isSnapshotFresh(now - 6 * dia, now)).toBe(true);
    expect(isSnapshotFresh(now - 8 * dia, now)).toBe(false);
    expect(isSnapshotFresh(null, now)).toBe(false);
    expect(isSnapshotFresh(0, now)).toBe(false);
  });
});
