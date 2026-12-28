import { correoHtml, type FilaResumenCorreo } from "./correo-html";
import { invoke } from "./runtime";
import type { CotizacionPdf } from "../services/cotizacion-pdf";
import {
  obtenerGmailConfigWeb,
  guardarGmailConfigWeb,
  borrarGmailConfigWeb,
} from "./web-api";

export async function getGmailEmail(): Promise<string> {
  return invoke<string>("get_gmail_email");
}

export async function setGmailEmail(email: string): Promise<void> {
  await invoke("set_gmail_email", { email });
}

export async function clearGmailEmail(): Promise<void> {
  await invoke("clear_gmail_email");
}

export async function getGmailPassword(): Promise<string> {
  return invoke<string>("get_gmail_password");
}

export async function setGmailPassword(secret: string): Promise<void> {
  await invoke("set_gmail_password", { secret });
}

export async function clearGmailPassword(): Promise<void> {
  await invoke("clear_gmail_password");
}

/**
 * Descarga la configuración Gmail guardada en la nube (compartida entre PCs)
 * y la cachea en el llavero local. Se llama al iniciar la app.
 */
export async function sincronizarGmailDesdeWeb(): Promise<void> {
  try {
    const res = await obtenerGmailConfigWeb(true);
    if (!res.ok || !res.data?.configured || !res.data.email) return;

    await setGmailEmail(res.data.email);
    if (res.data.password) {
      await setGmailPassword(res.data.password);
    }
  } catch {
    // sin conexión o sin respuesta: se usa lo que haya en el llavero local.
  }
}

/** Guarda la configuración Gmail también en la nube (para el resto de PCs). */
export async function guardarGmailEnNube(email: string, password: string): Promise<void> {
  await guardarGmailConfigWeb({ email, password });
}

/** Elimina la configuración Gmail de la nube. */
export async function borrarGmailEnNube(): Promise<void> {
  await borrarGmailConfigWeb();
}

/**
 * Convierte un Blob a base64 SIN bloquear el hilo de la UI. El bucle síncrono
 * anterior (`String.fromCharCode` + `btoa`) congelaba la webview en PDFs
 * grandes, dando la sensación de que la app se colgaba o crasheaba.
 * `FileReader.readAsDataURL` lee el archivo fuera del hilo principal.
 */
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? "");
      const comma = dataUrl.indexOf(",");
      resolve(comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl);
    };
    reader.onerror = () =>
      reject(reader.error ?? new Error("No se pudo leer el PDF."));
    reader.readAsDataURL(blob);
  });
}

/** Cede al event loop para que el loader/UI puedan pintar entre operaciones pesadas. */
function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export interface EnviarCorreoInput {
  to: string;
  subject: string;
  body: string;
  /** Datos que se destacan en el correo, bajo el texto. */
  resumen?: FilaResumenCorreo[];
  pdf?: CotizacionPdf;
}

/**
 * Envía un correo desde soportefica@gmail.com con el PDF de la cotización
 * adjunto (SMTP Gmail vía Tauri). Solo funciona en la app de escritorio.
 */
/** Guarda el PDF en la carpeta temporal y devuelve su ruta (para revelar/adjuntar). */
export async function guardarPdfTemp(pdf: CotizacionPdf): Promise<string> {
  const base64 = await blobToBase64(pdf.blob);
  return invoke<string>("save_export_temp", {
    fileName: pdf.fileName,
    base64Data: base64,
  });
}

/** Guard de envío en curso: evita dobles envíos si se pulsa dos veces. */
let enviandoCorreo = false;

export async function enviarCorreo(input: EnviarCorreoInput): Promise<void> {
  if (enviandoCorreo) {
    throw new Error(
      "Ya hay un correo enviándose. Espera a que termine antes de enviar otro.",
    );
  }
  enviandoCorreo = true;
  try {
    // Deja que el aviso de envío se pinte antes del trabajo pesado.
    await yieldToUi();

    let attachmentPath: string | null = null;

    if (input.pdf) {
      attachmentPath = await guardarPdfTemp(input.pdf);
    }

    await yieldToUi();

    const from = await getGmailEmail();
    const password = await getGmailPassword();

    await invoke("send_email", {
      from,
      to: input.to,
      subject: input.subject,
      body: input.body,
      html: correoHtml(input.body, { resumen: input.resumen, adjunto: input.pdf?.fileName }),
      attachmentPath,
      password,
    });
  } finally {
    enviandoCorreo = false;
  }
}
