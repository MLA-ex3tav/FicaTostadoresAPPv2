import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../src/lib/config", () => ({ getConfig: () => ({ webUrl: "https://fica.example" }) }));
vi.mock("../src/lib/secret", () => ({ getEffectiveSecret: () => "test-secret" }));
vi.mock("../src/services/document-storage", () => ({ blobToBase64: async () => "YQ==" }));
import { fetchBackupDatabase } from "../src/lib/web-api";
const response = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });
beforeEach(() => vi.stubGlobal("fetch", vi.fn()));
afterEach(() => vi.unstubAllGlobals());
it("recorre páginas, subcolecciones y descarga imágenes sin enviarles credenciales", async () => {
  const fetcher = vi.mocked(fetch);
  fetcher.mockResolvedValueOnce(response({ ok: true, collections: ["solicitudes"] }))
    .mockResolvedValueOnce(response({ ok: true, documents: [{ path: "solicitudes/1", data: { estado: "pendiente" }, collections: ["solicitudes/1/notas"] }], next: "1" }))
    .mockResolvedValueOnce(response({ ok: true, documents: [{ path: "solicitudes/2", data: { estado: "cerrada" }, collections: [] }], next: null }))
    .mockResolvedValueOnce(response({ ok: true, documents: [{ path: "solicitudes/1/notas/a", data: { text: "nota" }, collections: [] }], next: null }))
    .mockResolvedValueOnce(response({ ok: true, assets: [{ url: "https://test.public.blob.vercel-storage.com/image.png", name: "image.png", size: 1 }], next: null }))
    .mockResolvedValueOnce(new Response("a"));
  const result = await fetchBackupDatabase();
  expect(Object.keys(result.documents as object)).toHaveLength(3);
  expect(result.assets).toEqual([{ url: "https://test.public.blob.vercel-storage.com/image.png", name: "image.png", base64: "YQ==" }]);
  expect(String(fetcher.mock.calls[2][0])).toContain("after=1");
  expect(fetcher.mock.calls[5][1]?.headers).toBeUndefined();
  expect(fetcher.mock.calls[5][1]?.credentials).toBe("omit");
});
it("falla si una página no puede leerse, en lugar de devolver un respaldo parcial", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(response({ ok: true, collections: ["productos"] }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ error: "Sin conexión" }), { status: 503 }));
  await expect(fetchBackupDatabase()).rejects.toThrow("Sin conexión");
});
it("explica que hace falta actualizar la web si la ruta no existe", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response("", { status: 404 }));
  await expect(fetchBackupDatabase()).rejects.toThrow("necesita actualizarse");
});
it("rechaza imágenes truncadas", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(response({ ok: true, collections: [] }))
    .mockResolvedValueOnce(response({ ok: true, assets: [{ url: "/uploads/products/a.png", name: "a.png", size: 10 }], next: null }))
    .mockResolvedValueOnce(new Response("a"));
  await expect(fetchBackupDatabase()).rejects.toThrow("Descarga incompleta");
});

it("explica el fallo de conexión/CORS sin ocultar que la ruta debe estar publicada", async () => {
  vi.mocked(fetch).mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await expect(fetchBackupDatabase()).rejects.toThrow("publicada la ruta /api/electron/backup");
});
it("rechaza páginas HTML recibidas en lugar de datos", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response("<html>No encontrado</html>"));
  await expect(fetchBackupDatabase()).rejects.toThrow("La web no devolvió datos de respaldo");
});
