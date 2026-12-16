import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ invoke: vi.fn(), cloud: vi.fn(), pdf: vi.fn() }));
vi.mock("../src/lib/runtime", () => ({ isTauri: () => true, invoke: mocks.invoke }));
vi.mock("../src/lib/dev-mode", () => ({ isMockActive: () => false }));
vi.mock("../src/lib/web-api", () => ({ fetchBackupDatabase: mocks.cloud }));
vi.mock("../src/services/pdf-cache", () => ({ exportPdfCache: mocks.pdf }));
vi.mock("../src/services/catalog", () => ({ getCatalogo: () => [{ id: "p1" }] }));
vi.mock("../src/services/solicitudes", () => ({ subscribeSolicitudes: (listener: (state: unknown) => void) => {
  listener({ cotizaciones: [{ id: "1", estado: "pendiente" }], soporte: [], lastSuccessfulSyncAt: 1234 });
  return () => {};
} }));
import { hacerBackupHistorial } from "../src/services/pc-master";
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("localStorage", { length: 1, key: () => "theme", getItem: () => "dark" });
  mocks.pdf.mockResolvedValue([]);
  mocks.invoke.mockResolvedValue(42);
});
it("respalda datos locales sin consultar la nube", async () => {
  mocks.cloud.mockRejectedValue(new TypeError("Failed to fetch"));
  expect(await hacerBackupHistorial()).toBe(42);
  expect(mocks.cloud).not.toHaveBeenCalled();
  expect(mocks.invoke).toHaveBeenCalledWith("full_backup_save", { payload: expect.objectContaining({
    source: "local", lastSyncAt: 1234, preferences: { theme: "dark" },
    database: { documents: { "solicitudes_cotizacion/1": { id: "1", estado: "pendiente" }, "productos/p1": { id: "p1" } }, assets: [] },
  }) });
});
it("solo consulta la nube cuando se pide y no guarda si falla", async () => {
  mocks.cloud.mockRejectedValue(new Error("Sin conexión"));
  await expect(hacerBackupHistorial("cloud")).rejects.toThrow("Sin conexión");
  expect(mocks.invoke).not.toHaveBeenCalled();
});
