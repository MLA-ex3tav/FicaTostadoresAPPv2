import { afterEach, describe, expect, it, vi } from "vitest";
import {
  extractErrorDetails,
  reportClientError,
  resetCrashReporterForTests,
} from "../src/services/crash-reporter";
import { clearSafeLocalCache } from "../src/ui/crash-recovery";

vi.mock("../src/lib/config", () => ({
  APP_VERSION: "1.0.9",
  getConfig: () => ({
    webUrl: "https://ficatostadores.vercel.app",
  }),
}));

vi.mock("../src/lib/secret", () => ({
  getEffectiveSecret: () => "test-secret",
}));

vi.mock("../src/lib/dev-mode", () => ({
  isMockActive: () => false,
}));

describe("crash-reporter y recuperación (PC)", () => {
  afterEach(() => {
    resetCrashReporterForTests();
    vi.restoreAllMocks();
  });

  it("extrae detalles de error correctamente", () => {
    const d = extractErrorDetails(new RangeError("Fuera de rango"));
    expect(d.name).toBe("RangeError");
    expect(d.message).toBe("Fuera de rango");
  });

  it("envía el reporte a /api/electron/client-errors y deduplica", () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);

    reportClientError({ source: "startup", error: new Error("Init failed"), fatal: true });
    reportClientError({ source: "startup", error: new Error("Init failed"), fatal: true });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://ficatostadores.vercel.app/api/electron/client-errors");
    const body = JSON.parse(init.body);
    expect(body.app).toBe("appv2");
    expect(body.fatal).toBe(true);
    expect(body.message).toBe("Init failed");
  });

  it("clearSafeLocalCache limpia cachés pero protege borradores y cola offline", () => {
    const store = new Map<string, string>([
      ["fica_solicitudes_snapshot_v1", "{}"],
      ["fica_pdf_cache_v1", "{}"],
      ["fica_offline_queue_v1", "[1]"],
      ["fica_draft_cotizacion", "{}"],
      ["fica_operador_activo", "Juan"],
    ]);
    vi.stubGlobal("localStorage", {
      get length() {
        return store.size;
      },
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      removeItem: (k: string) => store.delete(k),
    });

    const removed = clearSafeLocalCache();
    expect(removed).toBe(2);
    expect(store.has("fica_solicitudes_snapshot_v1")).toBe(false);
    expect(store.has("fica_pdf_cache_v1")).toBe(false);
    expect(store.has("fica_offline_queue_v1")).toBe(true);
    expect(store.has("fica_draft_cotizacion")).toBe(true);
    expect(store.has("fica_operador_activo")).toBe(true);
  });
});
