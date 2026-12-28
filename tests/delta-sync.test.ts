import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/config", () => ({
  getConfig: () => ({ webUrl: "https://web.test", appSecret: "secret" }),
}));
vi.mock("../src/lib/secret", () => ({ getEffectiveSecret: () => "secret" }));

describe("delta sync de solicitudes", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: vi.fn(),
      removeItem: vi.fn(),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("reemplaza los documentos modificados y quita los eliminados", async () => {
    const { mergeDeltaList } = await import("../src/services/solicitudes");

    const current = [
      { id: "A", folio: "CO 00001", clientName: "Ana", estado: "pendiente" },
      { id: "B", folio: "CO 00002", clientName: "Beto", estado: "pendiente" },
    ];
    const changed = [
      { id: "A", folio: "CO 00001", clientName: "Ana", estado: "aprobada_ot" },
      { id: "C", folio: "CO 00003", clientName: "Carla", estado: "pendiente" },
    ];

    const result = mergeDeltaList(current, changed, ["B"]);

    expect(result.map((item) => item.id)).toEqual(["A", "C"]);
    expect(result.find((item) => item.id === "A")?.estado).toBe("aprobada_ot");
  });

  it("mantiene un documento recreado aunque exista una tumba con el mismo id", async () => {
    const { mergeDeltaList } = await import("../src/services/solicitudes");

    const result = mergeDeltaList(
      [],
      [{ id: "CO 00010", folio: "CO 00010", clientName: "Recreada" }],
      ["CO 00010"],
    );

    expect(result.map((item) => item.id)).toEqual(["CO 00010"]);
  });

  it("quita por folio visible cuando el id local no coincide con el documento", async () => {
    const { mergeDeltaList } = await import("../src/services/solicitudes");

    const current = [
      { id: "CO 00020", folio: "CO 00020", clientName: "Local" },
    ];

    const result = mergeDeltaList(current, [], ["doc-aleatorio", "CO 00020"]);

    expect(result).toEqual([]);
  });

  it("oculta duplicados legados con el mismo folio al fusionar un delta", async () => {    const { mergeDeltaList } = await import("../src/services/solicitudes");

    const comun = {
      folio: "CO 00030",
      clientName: "Café del Parque",
      clientPhone: "+56911111111",
      products: [{ name: "Tostador", quantity: 1 }],
      createdAt: "2026-05-01T10:00:00.000Z",
    };

    const current = [
      { ...comun, id: "doc-a", estado: "pendiente" },
      { ...comun, id: "CO 00030", estado: "aprobada_ot" },
    ];

    const result = mergeDeltaList(current, [], []);

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("CO 00030");
  });

  it("respeta una eliminación local todavía pendiente de enviar", async () => {
    const { mergeDeltaList } = await import("../src/services/solicitudes");
    const { markPendingDelete, clearPendingDeletes } = await import(
      "../src/lib/pending-deletes"
    );

    markPendingDelete("B");
    try {
      const result = mergeDeltaList(
        [{ id: "A" }, { id: "B" }],
        [{ id: "B" }],
        [],
      );
      expect(result.map((item) => item.id)).toEqual(["A"]);
    } finally {
      clearPendingDeletes();
    }
  });

  it("no reintroduce un borrado pendiente aunque llegue en una carga completa", async () => {
    const { mergeDeltaList } = await import("../src/services/solicitudes");
    const { markPendingDelete, clearPendingDeletes } = await import(
      "../src/lib/pending-deletes"
    );

    markPendingDelete("CO 00040");
    try {
      const result = mergeDeltaList(
        [],
        [{ id: "CO 00040", folio: "CO 00040" }],
        [],
      );
      expect(result).toEqual([]);
    } finally {
      clearPendingDeletes();
    }
  });

  it("mantiene una edición local sin guardar sobre el cambio remoto", async () => {
    const { mergeDeltaList } = await import("../src/services/solicitudes");
    const { stageSolicitudChange, clearPendingSolicitudes } = await import(
      "../src/lib/pending-changes"
    );

    stageSolicitudChange("A", { clientName: "Editado aquí" });
    try {
      const result = mergeDeltaList(
        [{ id: "A", clientName: "Antes" }],
        [{ id: "A", clientName: "Editado en otro PC" }],
        [],
      );
      expect(result[0].clientName).toBe("Editado aquí");
    } finally {
      clearPendingSolicitudes();
    }
  });

  it("una cotización creada sin conexión no queda duplicada al llegar con su folio", async () => {
    const base = { clientName: "Café", estado: "pendiente", createdAt: "2026-12-01T10:00:00.000Z" };
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          ok: true,
          changed: true,
          mode: "full",
          version: 5,
          cotizaciones: {
            solicitudes: [
              { id: "CO 03250", folio: "CO 03250", clienteAppId: "COT-A1B2C3D4E5", ...base },
            ],
          },
          soporte: { solicitudes: [] },
        }),
      ),
    );
    const { refreshSolicitudes, subscribeSolicitudes, upsertLocalSolicitud } = await import(
      "../src/services/solicitudes"
    );

    upsertLocalSolicitud({ id: "COT-A1B2C3D4E5", pendienteSync: true, ...base });
    upsertLocalSolicitud({ id: "COT-SINENVIAR", pendienteSync: true, ...base, clientName: "Otra" });
    await refreshSolicitudes({ silent: true });

    let ids: string[] = [];
    subscribeSolicitudes((state) => {
      ids = state.cotizaciones.map((item) => item.id);
    })();
    expect(ids.sort()).toEqual(["CO 03250", "COT-SINENVIAR"]);
  });
});
