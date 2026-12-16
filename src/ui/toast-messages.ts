import { showToast } from "./toast";

/** Aviso único para cualquier fallo al generar un PDF. */
export function toastPdfError(detalle?: string): void {
  showToast({
    title: "No se pudo generar el PDF",
    message:
      detalle?.trim() ||
      "No se pudo crear el documento. Inténtalo de nuevo.",
    tone: "error",
    icon: "close",
  });
}

/** Aviso único para cualquier fallo al enviar un correo. */
export function toastEmailError(detalle?: string): void {
  showToast({
    title: "No se pudo enviar el correo",
    message:
      detalle?.trim() ||
      "Revisa la conexión o la configuración de Gmail e inténtalo de nuevo.",
    tone: "error",
    icon: "close",
    durationMs: 8000,
  });
}
