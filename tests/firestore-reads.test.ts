import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/config", () => ({
  getConfig: () => ({ webUrl: "https://web.test", appSecret: "secret" }),
}));
vi.mock("../src/lib/secret", () => ({ getEffectiveSecret: () => "secret" }));

const PING_URL = "https://web.test/api/electron/ping";
const HEAVY_URL = "https://web.test/api/electron/solicitudes?tipo=cotizaciones";
const PRICES_URL = "https://web.test/api/electron/productos/precios";

describe("evitar lecturas innecesarias a Firestore", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: vi.fn(),
      removeItem: vi.fn(),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("la sonda usa el ping ligero y solo cae al endpoint pesado si no está desplegado", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);
    const { pingWeb } = await import("../src/lib/web-api");

    const result = await pingWeb();

    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(PING_URL);
    expect(fetchMock.mock.calls.map((call) => String(call[0]))).not.toContain(HEAVY_URL);
  });

  it("si el ping da 404 usa el endpoint anterior como fallback", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 404 })
      .mockResolvedValueOnce({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);
    const { pingWeb } = await import("../src/lib/web-api");

    const result = await pingWeb();

    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([PING_URL, HEAVY_URL]);
  });

  it("sin precios pendientes la sincronización no hace ninguna petición", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);
    const { syncAllPreciosToServer } = await import("../src/services/catalog");

    const result = await syncAllPreciosToServer();

    expect(result).toEqual({ ok: true, total: 0, failed: [] });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.map((call) => String(call[0]))).not.toContain(PRICES_URL);
  });
});
