import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ native: true, invoke: vi.fn(), toast: vi.fn() }));
vi.mock("../src/lib/runtime", () => ({ isTauri: () => mocks.native, invoke: mocks.invoke }));
vi.mock("../src/services/document-storage", () => ({ blobToBase64: async () => "JVBERi0=" }));
vi.mock("../src/ui/toast", () => ({ showToast: mocks.toast }));
import { compartirPdf } from "../src/ui/pdf-share";
import type { CotizacionPdf } from "../src/services/cotizacion-pdf";
const pdf = { fileName: "CO 00001.pdf", blob: new Blob(["%PDF-"]), url: "blob:test" } as CotizacionPdf;
beforeEach(() => { vi.clearAllMocks(); mocks.native = true; mocks.invoke.mockResolvedValue(undefined); });
it("abre el selector de Windows con el archivo adjunto sin descargar", async () => {
  await compartirPdf(pdf.item, pdf);
  expect(mocks.invoke).toHaveBeenCalledWith("share_pdf", { fileName: "CO 00001.pdf", base64Data: "JVBERi0=" });
  expect(mocks.toast).not.toHaveBeenCalled();
});
it("informa fallos nativos sin sustituir compartir por una descarga", async () => {
  mocks.invoke.mockRejectedValue(new Error("No disponible"));
  await compartirPdf(pdf.item, pdf);
  expect(mocks.invoke).toHaveBeenCalledTimes(1);
  expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ tone: "error" }));
});

it("comparte el archivo en navegador y respeta la cancelación", async () => {
  mocks.native = false;
  const share = vi.fn().mockRejectedValue(new DOMException("Cancelado", "AbortError"));
  vi.stubGlobal("navigator", { canShare: () => true, share });
  await compartirPdf(pdf.item, pdf);
  expect(share).toHaveBeenCalledWith({ title: pdf.fileName, files: [expect.any(File)] });
  expect(mocks.toast).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});
