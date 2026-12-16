import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { isTauri } from "./runtime";
import { guardarPdfTemp } from "./email";
import type { CotizacionPdf } from "../services/cotizacion-pdf";

/** Abre una URL externa (Tauri o navegador). */
export async function abrirExterno(url: string): Promise<void> {
  if (isTauri()) {
    try {
      await openUrl(url);
      return;
    } catch {
      // fallback al navegador
    }
  }
  window.open(url, "_blank");
}

/** Abre WhatsApp con un mensaje (sin adjunto). */
export async function enviarWhatsAppMensaje(phone: string, texto: string): Promise<void> {
  const clean = phone.replace(/[^0-9+]/g, "").replace(/^\+/, "");
  if (!clean) return;
  await abrirExterno(`https://wa.me/${clean}?text=${encodeURIComponent(texto)}`);
}

/** Abre WhatsApp con el mensaje y revela el PDF en su carpeta para adjuntarlo. */
export async function enviarWhatsAppPdf(
  phone: string,
  pdf: CotizacionPdf,
  texto: string,
): Promise<void> {
  const clean = phone.replace(/[^0-9+]/g, "").replace(/^\+/, "");
  if (!clean) return;

  let ruta: string | null = null;
  try {
    ruta = await guardarPdfTemp(pdf);
  } catch {
    ruta = null;
  }

  await abrirExterno(`https://wa.me/${clean}?text=${encodeURIComponent(texto)}`);

  if (ruta) {
    try {
      await revealItemInDir(ruta);
    } catch {
      // sin soporte del plugin
    }
  }
}
