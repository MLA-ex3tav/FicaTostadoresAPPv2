import type { SolicitudRemota } from "../lib/web-api";
import type { CotizacionPdf } from "../services/cotizacion-pdf";
import { invoke, isTauri } from "../lib/runtime";
import { blobToBase64 } from "../services/document-storage";
import { showToast } from "./toast";

/** Abre el selector del sistema con el PDF adjunto. Nunca descarga ni envía automáticamente. */
export async function compartirPdf(_item: SolicitudRemota | null, pdf: CotizacionPdf): Promise<void> {
  try {
    if (isTauri()) {
      await invoke("share_pdf", { fileName: pdf.fileName, base64Data: await blobToBase64(pdf.blob) });
      return;
    }
    const file = new File([pdf.blob], pdf.fileName, { type: "application/pdf" });
    if (!navigator.share || !navigator.canShare?.({ files: [file] })) {
      throw new Error("Este navegador no permite compartir archivos. Abre el documento en APPv2 para usar el panel de compartir de Windows.");
    }
    await navigator.share({ files: [file], title: pdf.fileName });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") return;
    showToast({ title: "No se pudo abrir Compartir", message: error instanceof Error ? error.message : String(error), tone: "error" });
  }
}
