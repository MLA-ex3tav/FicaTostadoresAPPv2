import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/config", () => ({ getConfig: () => ({ webUrl: "https://fica.test" }) }));
vi.mock("../src/lib/secret", () => ({ getEffectiveSecret: () => "test-secret" }));

beforeEach(() => {
  vi.resetModules();
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() { return values.size; },
  });
  vi.stubGlobal("window", { location: { origin: "http://localhost" }, fetch: vi.fn() });
});
afterEach(() => vi.unstubAllGlobals());

const snapshot = {
  solicitudes: [{ id: "real-1", clientName: "Cliente de producción", estado: "pendiente" }],
  productos: [{ id: "real-product", name: "Tostador" }],
  operadores: [{ id: "ana", nombre: "Ana", color: "#123456" }],
  catalogConfig: { catalogs: [], categories: [] }, cotizacion: 9000, ot: 500,
};

describe("copia privada de datos reales", () => {
  it("importa el formato real de tipo=all sin ok anidado y conserva la copia", async () => {
    const mode = await import("../src/lib/dev-mode");
    mode.setDevModeConfig({ enabled: true });
    const remote = vi.fn(async (url: string) => {
      if (url.includes("/folios")) throw new TypeError("Failed to fetch");
      const payload = url.includes("solicitudes") ? {
        ok: true, tipo: "all",
        cotizaciones: { count: 1, solicitudes: snapshot.solicitudes },
        soporte: { count: 0, solicitudes: [] },
      } : url.includes("operadores") ? { ok: true, operadores: snapshot.operadores }
        : url.includes("/productos") ? { ok: true, productos: snapshot.productos }
        : snapshot.catalogConfig;
      return new Response(JSON.stringify(payload));
    });
    window.fetch = remote;
    mode.installDevFetchMock();
    const { prepareDevSnapshot } = await import("../src/lib/dev-snapshot");
    await prepareDevSnapshot();
    const saved = JSON.parse(localStorage.getItem("fica:dev:real-snapshot")!);
    expect(saved.productos["real-product"].name).toBe("Tostador");
    expect(saved.solicitudes["real-1"].clientName).toBe("Cliente de producción");
    expect(remote).toHaveBeenCalledTimes(4);
    expect(remote.mock.calls.every(([url]) => !url.includes("/folios"))).toBe(true);
    await prepareDevSnapshot();
    expect(remote).toHaveBeenCalledTimes(4);
  });

  it("vuelve a leer los datos reales y reemplaza la copia al forzar la actualización", async () => {
    const mode = await import("../src/lib/dev-mode");
    mode.setDevModeConfig({ enabled: true });
    let clientName = "Cliente de producción";
    const remote = vi.fn(async (url: string) => {
      const payload = url.includes("solicitudes") ? {
        ok: true, tipo: "all",
        cotizaciones: { count: 1, solicitudes: [{ ...snapshot.solicitudes[0], clientName }] },
        soporte: { count: 0, solicitudes: [] },
      } : url.includes("operadores") ? { ok: true, operadores: snapshot.operadores }
        : url.includes("/productos") ? { ok: true, productos: snapshot.productos }
        : snapshot.catalogConfig;
      return new Response(JSON.stringify(payload));
    });
    window.fetch = remote;
    mode.installDevFetchMock();
    const { prepareDevSnapshot } = await import("../src/lib/dev-snapshot");
    await prepareDevSnapshot();
    expect(JSON.parse(localStorage.getItem("fica:dev:real-snapshot")!).solicitudes["real-1"].clientName)
      .toBe("Cliente de producción");
    mode.setDevModeConfig({ source: "snapshot" });
    localStorage.setItem("fica:dev:snapshot:fica-product-prices", '{"real-product":1}');
    localStorage.setItem("fica:dev:snapshot:fica-product-prices-usd", '{"real-product":2}');
    clientName = "Cliente actualizado";
    await prepareDevSnapshot({ force: true });
    expect(JSON.parse(localStorage.getItem("fica:dev:real-snapshot")!).solicitudes["real-1"].clientName)
      .toBe("Cliente actualizado");
    expect(localStorage.getItem("fica:dev:snapshot:fica-product-prices")).toBeNull();
    expect(localStorage.getItem("fica:dev:snapshot:fica-product-prices-usd")).toBeNull();
    expect(remote).toHaveBeenCalledTimes(8);
  });

  it("rechaza una colección ausente aunque la respuesta general tenga ok", async () => {
    const mode = await import("../src/lib/dev-mode");
    mode.setDevModeConfig({ enabled: true });
    window.fetch = vi.fn(async (input) => {
      const url = String(input);
      const payload = url.includes("solicitudes")
        ? { ok: true, cotizaciones: { count: 1, solicitudes: snapshot.solicitudes } }
        : url.includes("operadores")
          ? { ok: true, operadores: snapshot.operadores }
          : url.includes("/productos")
            ? { ok: true, productos: snapshot.productos }
            : snapshot.catalogConfig;
      return new Response(JSON.stringify(payload));
    });
    mode.installDevFetchMock();
    const { prepareDevSnapshot } = await import("../src/lib/dev-snapshot");
    await expect(prepareDevSnapshot()).rejects.toThrow(/respuesta de soporte/);
    expect(localStorage.getItem("fica:dev:real-snapshot")).toBeNull();
  });

  it("calcula numeración local sin confundir IDs de soporte o UUID con folios", async () => {
    const { localSnapshotFolios } = await import("../src/lib/dev-snapshot");
    expect(localSnapshotFolios([
      { id: "document-id", folio: "CO 03240", folioOt: "OT 1286" },
      { id: "CT3245", folioOt: "OT-1300" },
      { id: "SOP-999999", folio: "COT-DEV-987654" },
    ])).toEqual({ cotizacion: 3246, ot: 1301 });
    expect(localSnapshotFolios([])).toEqual({ cotizacion: 1, ot: 1 });
  });

  it("no guarda una copia parcial cuando falla una lectura", async () => {
    const mode = await import("../src/lib/dev-mode");
    mode.setDevModeConfig({ enabled: true });
    window.fetch = vi.fn().mockResolvedValue(new Response("Sin acceso", { status: 403 }));
    mode.installDevFetchMock();
    const { prepareDevSnapshot } = await import("../src/lib/dev-snapshot");
    await expect(prepareDevSnapshot()).rejects.toThrow(/403/);
    expect(localStorage.getItem("fica:dev:real-snapshot")).toBeNull();
    expect(mode.getDevModeConfig().source).toBe("demo");
  });

  it("identifica la lectura que falla en lugar de mostrar Failed to fetch", async () => {
    const mode = await import("../src/lib/dev-mode");
    mode.setDevModeConfig({ enabled: true });
    window.fetch = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    mode.installDevFetchMock();
    await expect(mode.readDevSnapshotResource("/api/electron/operadores"))
      .rejects.toThrow(/leer perfiles/);
    expect(localStorage.getItem("fica:dev:real-snapshot")).toBeNull();
  });

  it("identifica errores al leer la configuración y no guarda una copia incompleta", async () => {
    const mode = await import("../src/lib/dev-mode");
    mode.setDevModeConfig({ enabled: true });
    window.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url.includes("solicitudes")) {
        return new Response(JSON.stringify({
          ok: true,
          cotizaciones: { count: 1, solicitudes: snapshot.solicitudes },
          soporte: { count: 0, solicitudes: [] },
        }));
      }
      if (url.includes("operadores")) {
        return new Response(JSON.stringify({ ok: true, operadores: snapshot.operadores }));
      }
      if (url.includes("/productos")) {
        return new Response(JSON.stringify({ ok: true, productos: snapshot.productos }));
      }
      return new Response("Sin acceso", { status: 500 });
    });
    mode.installDevFetchMock();
    const { prepareDevSnapshot } = await import("../src/lib/dev-snapshot");
    await expect(prepareDevSnapshot()).rejects.toThrow(/configuración del catálogo/);
    expect(localStorage.getItem("fica:dev:real-snapshot")).toBeNull();
  });

  it("conserva la copia editada y no modifica los datos de origen ni los demo", async () => {
    const { setDevModeConfig } = await import("../src/lib/dev-mode");
    setDevModeConfig({ enabled: true });
    const { saveDevSnapshot } = await import("../src/lib/dev-backend");
    localStorage.setItem("fica:dev:store", "demo intacto");
    saveDevSnapshot(snapshot);
    setDevModeConfig({ source: "snapshot" });
    vi.resetModules();
    const backend = await import("../src/lib/dev-backend");
    await backend.handleDevRequest("/api/electron/solicitudes/real-1", {
      method: "PATCH", body: JSON.stringify({ clientName: "Cambio privado" }),
    });
    backend.saveDevSnapshot(snapshot);
    vi.resetModules();
    const reloaded = await import("../src/lib/dev-backend");
    const list = await (await reloaded.handleDevRequest("/api/electron/solicitudes?tipo=all")).json();
    expect(list.cotizaciones.solicitudes[0].clientName).toBe("Cambio privado");
    expect(snapshot.solicitudes[0].clientName).toBe("Cliente de producción");
    expect(localStorage.getItem("fica:dev:store")).toBe("demo intacto");
  });

  it("intercepta escrituras y Requests sin enviar nada a producción, incluso al salir", async () => {
    const mode = await import("../src/lib/dev-mode");
    mode.setDevModeConfig({ enabled: true });
    const remote = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true })));
    window.fetch = remote;
    mode.installDevFetchMock();
    const request = new Request("https://fica.test/api/electron/solicitudes", {
      method: "POST", body: JSON.stringify({ clientName: "Solo local", estado: "pendiente" }),
    });
    expect((await window.fetch(request)).ok).toBe(true);
    expect((await window.fetch("https://fica.test/api/electron/desconocido", { method: "DELETE" })).status).toBe(404);
    mode.setDevModeConfig({ enabled: false });
    await window.fetch("https://fica.test/api/electron/solicitudes/COT-100001", { method: "DELETE" });
    expect(remote).not.toHaveBeenCalled();
  });

  it("solo permite las lecturas explícitas de importación", async () => {
    const mode = await import("../src/lib/dev-mode");
    mode.setDevModeConfig({ enabled: true });
    const remote = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true })));
    window.fetch = remote;
    mode.installDevFetchMock();
    await mode.readDevSnapshotResource("/api/electron/operadores");
    expect(remote).toHaveBeenCalledWith("https://fica.test/api/electron/operadores", expect.objectContaining({ method: "GET" }));
    await expect(mode.readDevSnapshotResource("/api/electron/operadores/session")).rejects.toThrow(/permitida/);
    expect(remote).toHaveBeenCalledTimes(1);
  });

  it("separa la cola y borradores DEV de producción al recargar", async () => {
    let kv = await import("../src/lib/kv");
    await kv.kvSet("queue:real", "pendiente real");
    const mode = await import("../src/lib/dev-mode");
    mode.setDevModeConfig({ enabled: true, source: "snapshot" });
    vi.resetModules();
    kv = await import("../src/lib/kv");
    expect(await kv.kvList("queue:")).toEqual([]);
    await kv.kvSet("queue:private", "cambio local");
    await kv.kvSet("draft:cotizacion", "borrador local");
    const nextMode = await import("../src/lib/dev-mode");
    nextMode.setDevModeConfig({ enabled: false });
    vi.resetModules();
    kv = await import("../src/lib/kv");
    expect(await kv.kvList("queue:")).toEqual([["queue:real", "pendiente real"]]);
    expect(await kv.kvGet("draft:cotizacion")).toBeNull();
  });

  it("no permite correos ni sobrescribir respaldos reales desde DEV", async () => {
    const mode = await import("../src/lib/dev-mode");
    mode.setDevModeConfig({ enabled: true });
    const { invoke } = await import("../src/lib/runtime");
    for (const command of ["send_email", "historial_backup_save", "save_pdf_document"]) {
      await expect(invoke(command)).rejects.toThrow(/solo locales/);
    }
  });
});
