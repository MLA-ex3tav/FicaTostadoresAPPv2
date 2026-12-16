import type { SolicitudRemota } from "../lib/web-api";
import { abrirExterno, enviarWhatsAppMensaje } from "../lib/contact";
import { enviarCorreo } from "../lib/email";
import { isValidEmail } from "../lib/email-format";
import { showToast } from "./toast";
import { siGmail, siWhatsapp } from "simple-icons";

export function supportContactIcon(channel: "gmail" | "whatsapp"): string {
  const icon = channel === "gmail" ? siGmail : siWhatsapp;
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${icon.path}"/></svg>`;
}

export async function openSupportContact(item: SolicitudRemota, channel: "gmail" | "whatsapp"): Promise<void> {
  const name = String(item.clientName ?? "").trim();
  const equipment = String(item.equipmentModel ?? item.modelo ?? "tu equipo");
  const body = `Hola ${name},\n\nNos comunicamos desde FICA Tostadores respecto a tu solicitud de soporte técnico para ${equipment}.\n\nSaludos,\nEquipo FICA Tostadores`;
  if (channel === "whatsapp") {
    const phone = String(item.clientPhone ?? "").trim();
    if (phone.replace(/\D/g, "").length < 8) {
      showToast({
        title: "Teléfono inválido",
        message: "El ticket no tiene un teléfono válido para WhatsApp.",
        tone: "warning",
      });
      return;
    }
    await enviarWhatsAppMensaje(phone, body);
    return;
  }

  const email = String(item.clientEmail ?? "").trim();
  if (!email) {
    showToast({
      title: "Sin correo",
      message: "El ticket no tiene un correo registrado.",
      tone: "warning",
    });
    return;
  }

  if (!isValidEmail(email)) {
    showToast({
      title: "Correo inválido",
      message: "El correo del ticket no es válido. Corrígelo en la solicitud.",
      tone: "warning",
    });
    return;
  }

  const subject = `Soporte técnico FICA · ${equipment}`;

  try {
    await enviarCorreo({ to: email, subject, body });
    showToast({
      title: "Correo enviado",
      message: `El mensaje se envió a ${email}.`,
      tone: "success",
      icon: "check",
    });
    return;
  } catch {
    // Sin SMTP configurado: se abre Gmail para completar el envío.
    const params = new URLSearchParams({ view: "cm", fs: "1", to: email, su: subject, body });
    await abrirExterno(`https://mail.google.com/mail/?${params}`);
    showToast({
      title: "Se abrió Gmail",
      message: "El envío directo no está configurado. Completa el correo en la pestaña de Gmail.",
      tone: "info",
      durationMs: 8000,
    });
  }
}
