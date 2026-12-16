import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const checks = [{ id: "red", label: "Red", icon: "plug", status: "ok", detail: "Conectado", latencyMs: 0 }];
const run = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/connections", () => ({
  initialChecks: () => [], runConnectionChecks: run, summarizeChecks: () => "ok",
}));
vi.mock("../src/lib/network", () => ({ getNetworkState: () => "online", onNetworkChange: vi.fn() }));
vi.mock("../src/ui/icons", () => ({ renderIcon: () => "" }));
vi.mock("../src/ui/toast", () => ({ showToast: vi.fn() }));
vi.mock("../src/ui/pagination", () => ({ pageSlice: (_: string, items: unknown[]) => items, renderPagination: vi.fn() }));
beforeEach(() => {
  vi.resetModules();
  run.mockReset().mockResolvedValue(checks);
  vi.stubGlobal("document", { getElementById: () => null, querySelectorAll: () => [] });
});
afterEach(() => vi.unstubAllGlobals());

describe("conexiones al navegar", () => {
  it("reutiliza la comprobación inicial y permite un reintento manual", async () => {
    const { runConexiones, mountConexionesList, reintentarConexiones } = await import("../src/ui/conexiones-view");
    await runConexiones();
    for (let i = 0; i < 3; i++) { mountConexionesList(); await runConexiones(); }
    expect(run).toHaveBeenCalledTimes(1);
    await reintentarConexiones();
    expect(run).toHaveBeenCalledTimes(2);
    await runConexiones();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("no duplica una comprobación pendiente al volver a la sección", async () => {
    let resolve!: (value: typeof checks) => void;
    run.mockImplementation(() => new Promise(done => { resolve = done; }));
    const { runConexiones, mountConexionesList } = await import("../src/ui/conexiones-view");
    const pending = runConexiones();
    mountConexionesList();
    await runConexiones();
    expect(run).toHaveBeenCalledTimes(1);
    resolve(checks);
    await pending;
  });
});
