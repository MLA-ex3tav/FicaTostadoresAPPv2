import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const config = {
  catalogs: [{ id: "cafe", label: "Café" }],
  categories: [{ id: "industrial", label: "Industrial", catalogId: "cafe" }],
};

beforeEach(() => {
  vi.resetModules();
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
  vi.stubGlobal("window", {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("guardado de catálogos", () => {
  it("envía la configuración y actualiza la caché local", async () => {
    vi.doMock("../src/lib/config", () => ({
      getConfig: () => ({ webUrl: "https://web.test" }),
    }));
    vi.doMock("../src/lib/secret", () => ({
      getEffectiveSecret: () => "secreto",
    }));
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(config), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { saveCatalogConfig } = await import("../src/services/catalog-config");
    const result = await saveCatalogConfig(config);

    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://web.test/api/electron/catalog-config",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify(config),
      }),
    );
    expect(localStorage.getItem("fica:catalogo-config-cache:v2")).toContain(
      "industrial",
    );
  });

  it("no actualiza la caché si la web rechaza el cambio", async () => {
    vi.doMock("../src/lib/config", () => ({
      getConfig: () => ({ webUrl: "https://web.test" }),
    }));
    vi.doMock("../src/lib/secret", () => ({
      getEffectiveSecret: () => "secreto",
    }));
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: "Sin permisos" }), {
          status: 403,
        }),
      ),
    );

    const { saveCatalogConfig } = await import("../src/services/catalog-config");
    const result = await saveCatalogConfig(config);

    expect(result.ok).toBe(false);
    expect(result.error).toBe("Sin permisos");
    expect(localStorage.getItem("fica:catalogo-config-cache:v2")).toBeNull();
  });
});
