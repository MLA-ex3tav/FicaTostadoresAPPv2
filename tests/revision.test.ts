import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/web-api", () => ({ registrarVistaSolicitud: vi.fn() }));
let revision: typeof import("../src/lib/revision");
let api: typeof import("../src/lib/web-api");
const ana = { operadorId: "ana", nombre: "Ana", vistaAt: 1000 };
const sesion = { token: "test-token" };
const response = (vista = ana) => ({ ok: true, status: 200, latencyMs: 1, error: null, data: { primeraVista: vista } });

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  revision = await import("../src/lib/revision");
  api = await import("../src/lib/web-api");
  vi.mocked(api.registrarVistaSolicitud).mockResolvedValue(response());
});
afterEach(() => vi.unstubAllGlobals());

describe("Visto por compartido", () => {
  it("ignora las marcas locales anteriores y no inventa un visor", () => {
    vi.stubGlobal("localStorage", { getItem: () => JSON.stringify(ana) });
    expect(revision.estadoRevisionVisible({ id: "uno" }).etiqueta).toBe("");
  });

  it("una lista desactualizada adopta al ganador del servidor", async () => {
    const item = { id: "uno" };
    await revision.registrarPrimeraRevision(item, { token: "token-de-juan" });
    expect(revision.estadoRevisionVisible(item).etiqueta).toBe("Visto por Ana");
  });

  it("no repite peticiones si la lista ya contiene la marca", async () => {
    const item = { id: "uno", primeraVista: ana };
    expect(await revision.registrarPrimeraRevision(item, sesion)).toEqual(ana);
    expect(revision.estadoRevisionVisible(item).etiqueta).toBe("Visto por Ana");
    expect(api.registrarVistaSolicitud).not.toHaveBeenCalled();
  });

  it("agrupa aperturas simultáneas y conserva la respuesta en memoria", async () => {
    let finish!: (result: ReturnType<typeof response>) => void;
    vi.mocked(api.registrarVistaSolicitud).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const first = revision.registrarPrimeraRevision({ id: "uno" }, sesion);
    const second = revision.registrarPrimeraRevision({ id: "uno" }, sesion);
    expect(revision.estadoRevisionVisible({ id: "uno" }).etiqueta).toBe("");
    finish(response());
    expect(await first).toEqual(ana);
    expect(await second).toEqual(ana);
    await revision.registrarPrimeraRevision({ id: "uno" }, { token: "otro" });
    expect(api.registrarVistaSolicitud).toHaveBeenCalledTimes(1);
  });

  it("usa el documento canónico, no un folio visible compartido", async () => {
    await revision.registrarPrimeraRevision({ id: "CT1", docId: "documento-uno" }, sesion);
    expect(api.registrarVistaSolicitud).toHaveBeenCalledWith("documento-uno", sesion.token);
    expect(revision.estadoRevisionVisible({ id: "CT1", docId: "documento-dos" }).etiqueta).toBe("");
  });

  it("sin red no marca y reintenta solo en una apertura posterior", async () => {
    vi.mocked(api.registrarVistaSolicitud).mockRejectedValueOnce(new Error("offline"));
    expect(await revision.registrarPrimeraRevision({ id: "uno" }, sesion)).toBeNull();
    expect(revision.estadoRevisionVisible({ id: "uno" }).etiqueta).toBe("");
    expect(await revision.registrarPrimeraRevision({ id: "uno" }, sesion)).toEqual(ana);
  });

  it("sin perfil o identificador no envía peticiones", async () => {
    await revision.registrarPrimeraRevision({ id: "uno" }, null);
    await revision.registrarPrimeraRevision({}, sesion);
    expect(api.registrarVistaSolicitud).not.toHaveBeenCalled();
  });

  it("no confirma respuestas fallidas o malformadas", async () => {
    vi.mocked(api.registrarVistaSolicitud).mockResolvedValueOnce({ ...response(), ok: false });
    expect(await revision.registrarPrimeraRevision({ id: "uno" }, sesion)).toBeNull();
    vi.mocked(api.registrarVistaSolicitud).mockResolvedValueOnce({ ...response(), data: { primeraVista: { nombre: "Juan" } } });
    expect(await revision.registrarPrimeraRevision({ id: "uno" }, sesion)).toBeNull();
    expect(revision.estadoRevisionVisible({ id: "uno" }).etiqueta).toBe("");
  });
});
