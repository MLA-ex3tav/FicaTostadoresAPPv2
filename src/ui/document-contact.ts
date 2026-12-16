import type { SolicitudRemota } from "../lib/web-api";
import { normalizePhoneKey } from "../lib/clientes-groups";
import { abrirExterno, enviarWhatsAppMensaje } from "../lib/contact";
import type { ContextMenuItem } from "./context-menu";
import { showToast } from "./toast";
import { toastEmailError } from "./toast-messages";

export function documentContactItems(item: SolicitudRemota, subjectText: string): ContextMenuItem[] {
  const phone = normalizePhoneKey(item.clientPhone);
  const email = String(item.clientEmail ?? "").trim();
  const name = String(item.clientName ?? "").trim();
  const message = `Hola${name ? " " + name : ""}, te contactamos desde Empresas FICA.`;
  const contacts: ContextMenuItem[] = [];
  if (phone) {
    contacts.push({
      label: "Escribir por WhatsApp · " + item.clientPhone,
      icon: "messageCircle",
      onClick: () => void enviarWhatsAppMensaje(phone, message).catch(() =>
        showToast({ title: "No se pudo abrir WhatsApp", tone: "error" })),
    });
  }
  if (email) {
    contacts.push({
      label: "Enviar correo · " + email,
      icon: "mail",
      onClick: () => {
        const recipient = encodeURIComponent(email).replace("%40", "@");
        const subject = encodeURIComponent(subjectText);
        void abrirExterno(`mailto:${recipient}?subject=${subject}&body=${encodeURIComponent(message)}`)
          .catch(() => toastEmailError("No se pudo abrir la aplicación de correo."));
      },
    });
  }
  return contacts.length > 1
    ? [{ label: "Contactar", icon: "messageCircle", children: contacts }]
    : contacts;
}
