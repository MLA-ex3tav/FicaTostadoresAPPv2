import { enviarCorreo, getGmailEmail } from "../lib/email";
import { resumenCorreoDocumento } from "../lib/correo-resumen";
import { isValidEmail } from "../lib/email-format";
import { mensajeErrorCorreo } from "../lib/error-texto";
import type { SolicitudRemota } from "../lib/web-api";
import { obtenerCotizacionPdf, type CotizacionPdf } from "../services/cotizacion-pdf";
import { enviarConAvion } from "./correo-vuelo";
import { openNuevaCotizacion } from "./nueva-cotizacion";
import { choosePdfMoneda, documentoAdmiteUsd, type PdfMoneda } from "./pdf-currency";
import { openPdfViewer } from "./pdf-viewer";
import { showToast, type ToastAction } from "./toast";

/** El documento se nombra sin la extensión del archivo. */
export const nombreDocumento = (fileName: string): string => fileName.replace(/\.pdf$/i, "");

/** Asunto y texto para el cliente al adjuntarle un documento. */
export function textoCorreoDocumento(item: SolicitudRemota, tipo: string, fileName: string, firma: string) {
  const documento = nombreDocumento(fileName);
  const nombre = String(item.clientName ?? "").trim();
  return {
    subject: `${tipo.charAt(0).toUpperCase()}${tipo.slice(1)} ${documento} · Empresas Fica`,
    body: `Hola${nombre ? ` ${nombre}` : ""},\n\nTe adjuntamos la ${tipo} ${documento}.\n\nSaludos,\nEmpresas Fica\n${firma}`.trimEnd(),
    resumen: resumenCorreoDocumento(item, fileName),
  };
}

const correoDe = (item: SolicitudRemota): string => String(item.clientEmail ?? "").trim();
const clienteDe = (item: SolicitudRemota): string => String(item.clientName ?? "").trim() || "Sin nombre";

// `isValidEmail` acepta el campo vacío (es opcional en los formularios).
export const tieneCorreoValido = (item: SolicitudRemota): boolean =>
  correoDe(item) !== "" && isValidEmail(correoDe(item));

async function enviarAprobada(item: SolicitudRemota, pdf: CotizacionPdf): Promise<void> {
  await enviarCorreo({
    to: correoDe(item),
    ...textoCorreoDocumento(item, "cotización aprobada", pdf.fileName, await getGmailEmail()),
    pdf,
  });
}

/**
 * Envía al cliente la cotización recién aprobada. La aprobación ya está hecha:
 * si el correo no sale, se avisa y se ofrece cómo resolverlo.
 */
export async function enviarCorreoAprobacion(item: SolicitudRemota, moneda?: PdfMoneda): Promise<void> {
  const destino = correoDe(item);
  const cliente = clienteDe(item);

  const monedaPdf = moneda ?? (await choosePdfMoneda(item));
  if (!monedaPdf) {
    showToast({
      title: "Aprobada, correo sin enviar",
      message: `Falta elegir la moneda del PDF para ${cliente}.`,
      tone: "warning",
      durationMs: 0,
      actions: [{ label: "Elegir moneda", primary: true, onClick: () => void enviarCorreoAprobacion(item) }],
    });
    return;
  }

  const reintentar: ToastAction = {
    label: "Reintentar",
    primary: true,
    onClick: () => void enviarCorreoAprobacion(item, monedaPdf),
  };

  let pdf: CotizacionPdf;
  try {
    ({ pdf } = await obtenerCotizacionPdf(item, monedaPdf));
  } catch (error) {
    console.error("No se pudo generar el PDF de la cotización aprobada", error);
    showToast({
      title: "Aprobada, correo no enviado",
      message: `No se pudo generar el PDF de ${cliente}.`,
      tone: "error",
      durationMs: 0,
      actions: [reintentar],
    });
    return;
  }

  const verPdf: ToastAction = {
    label: "Ver PDF",
    onClick: () => openPdfViewer(pdf, { onEdit: () => openNuevaCotizacion(item) }),
  };

  if (!tieneCorreoValido(item)) {
    showToast({
      title: "Aprobada, sin enviar correo",
      message: destino ? `El correo de ${cliente} no es válido: ${destino}` : `${cliente} no tiene correo registrado.`,
      tone: "warning",
      actions: [verPdf],
    });
    return;
  }

  try {
    await enviarConAvion(destino, () => enviarAprobada(item, pdf));
    showToast({
      title: "Cotización aprobada",
      message: cliente,
      tone: "success",
      icon: "check",
      durationMs: 8000,
      actions: [verPdf],
    });
  } catch (error) {
    // Queda hasta que se reintente o se cierre: es la única pista de que faltó.
    showToast({
      title: "Aprobada, correo no enviado",
      message: `${cliente}: ${mensajeErrorCorreo(error)}`,
      tone: "error",
      durationMs: 0,
      actions: [reintentar, verPdf],
    });
  }
}

export function resumirNombres(items: SolicitudRemota[]): string {
  const lista = items.map(clienteDe);
  return lista.length > 3 ? `${lista.slice(0, 3).join(", ")} y ${lista.length - 3} más` : lista.join(", ");
}

/**
 * Envía los correos de varias cotizaciones aprobadas, de a uno y cada una en
 * su propia moneda. «Reintentar» repite únicamente los que fallaron.
 */
export async function enviarCorreosAprobacion(items: SolicitudRemota[]): Promise<void> {
  const conCorreo = items.filter(tieneCorreoValido);
  const sinCorreo = items.filter((item) => !tieneCorreoValido(item));

  if (sinCorreo.length > 0) {
    showToast({
      title: `${sinCorreo.length} sin enviar correo`,
      message: `Sin correo válido: ${resumirNombres(sinCorreo)}.`,
      tone: "warning",
    });
  }
  if (conCorreo.length === 0) return;

  const fallidos: SolicitudRemota[] = [];
  let ultimoError = "";
  const enviarTodos = async (): Promise<{ ok: boolean }> => {
    for (const item of conCorreo) {
      try {
        const usd = item.moneda === "USD" && (await documentoAdmiteUsd(item));
        const { pdf } = await obtenerCotizacionPdf(item, usd ? "USD" : "CLP");
        await enviarAprobada(item, pdf);
      } catch (error) {
        console.error("No se pudo enviar el correo de aprobación", error);
        ultimoError = mensajeErrorCorreo(error);
        fallidos.push(item);
      }
    }
    return { ok: fallidos.length === 0 };
  };
  await enviarConAvion(
    conCorreo.length === 1 ? correoDe(conCorreo[0]) : `A ${conCorreo.length} clientes`,
    enviarTodos,
    conCorreo.length,
  );

  // Si salieron todos, ya lo dijo el avión.
  if (fallidos.length === 0) return;

  showToast({
    title: `${fallidos.length} de ${conCorreo.length} correos no enviados`,
    message: `${resumirNombres(fallidos)}. ${ultimoError}`,
    tone: "error",
    durationMs: 0,
    actions: [{ label: "Reintentar", primary: true, onClick: () => void enviarCorreosAprobacion(fallidos) }],
  });
}
