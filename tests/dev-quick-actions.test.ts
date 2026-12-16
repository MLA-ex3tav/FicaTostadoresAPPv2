import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
  vi.stubGlobal("window", { location: { origin: "http://localhost" } });
});
afterEach(() => vi.unstubAllGlobals());

describe("acciones rápidas DEV", () => {
  it("no permite crear registros con la simulación desactivada", async () => {
    const { createDevSolicitud, getDevStoreStats } = await import("../src/lib/dev-backend");
    const before = getDevStoreStats();
    expect(() => createDevSolicitud("cotizacion")).toThrow(/Activa/);
    expect(getDevStoreStats()).toEqual(before);
  });

  it("agrega registros únicos y los clasifica sin reemplazar datos", async () => {
    const { setDevModeConfig } = await import("../src/lib/dev-mode");
    setDevModeConfig({ enabled: true });
    const { createDevSolicitud, handleDevRequest, getDevStoreStats } = await import("../src/lib/dev-backend");
    const before = getDevStoreStats().solicitudes;
    const cot = createDevSolicitud("cotizacion");
    const another = createDevSolicitud("cotizacion");
    const sop = createDevSolicitud("soporte");
    expect(new Set([cot, another, sop]).size).toBe(3);
    expect(getDevStoreStats().solicitudes).toBe(before + 3);
    const quotes = await (await handleDevRequest("/api/electron/solicitudes?tipo=cotizaciones")).json();
    const support = await (await handleDevRequest("/api/electron/solicitudes?tipo=soporte")).json();
    expect(quotes.solicitudes.find((s: {id: string}) => s.id === cot)).toMatchObject({ estado: "pendiente", products: [{ productId: "TLC-5", quantity: 1 }] });
    expect(quotes.solicitudes.some((s: {id: string}) => s.id === sop)).toBe(false);
    expect(support.solicitudes.find((s: {id: string}) => s.id === sop)).toMatchObject({ equipmentModel: "TLC-5", issueCategory: "falla_mecanica" });
    vi.resetModules();
    const reloaded = await import("../src/lib/dev-backend");
    expect(reloaded.getDevStoreStats().solicitudes).toBe(before + 3);
  });
});

it("usa el contador configurado, lo persiste y no lo consume para soporte", async () => {
  const { setDevModeConfig } = await import("../src/lib/dev-mode");
  setDevModeConfig({ enabled: true });
  const { createDevSolicitud, handleDevRequest } = await import("../src/lib/dev-backend");
  const configured = await handleDevRequest("/api/electron/folios", {
    method: "POST", body: JSON.stringify({ cotizacion: "CO 04500" }),
  });
  expect(configured.ok).toBe(true);
  const first = createDevSolicitud("cotizacion");
  createDevSolicitud("soporte");
  const second = createDevSolicitud("cotizacion");
  const quotes = await (await handleDevRequest("/api/electron/solicitudes?tipo=cotizaciones")).json();
  expect(quotes.solicitudes.find((item: { id: string }) => item.id === first).folio).toBe("CO 04500");
  expect(quotes.solicitudes.find((item: { id: string }) => item.id === second).folio).toBe("CO 04501");
  vi.resetModules();
  const reloaded = await import("../src/lib/dev-backend");
  const counters = await (await reloaded.handleDevRequest("/api/electron/folios")).json();
  expect(counters.cotizacion.next).toBe(4502);
});
