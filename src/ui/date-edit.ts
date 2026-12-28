import type { SolicitudRemota } from "../lib/web-api";
import { formatIsoDate, toIsoDate } from "../lib/document-date";
import { actualizarCotizacionRemota } from "../services/solicitudes";
import { showPromptDialog } from "./confirm-dialog";
import { showToast } from "./toast";

/**
 * Pide una nueva fecha de creación y actualiza createdAt + fechaEmision.
 * En APPv2 la fecha visible y del PDF es `fechaEmision`; `createdAt` mantiene
 * el registro y el orden de respaldo.
 */
export async function editarFechaCreacion(item: SolicitudRemota): Promise<void> {
  const id = String(item.id ?? "");
  if (!id) return;

  const fechaActual = toIsoDate(item.createdAt);
  const valor = await showPromptDialog({
    title: "Cambiar fecha de creación",
    fieldLabel: "Fecha",
    message: "Selecciona la nueva fecha. También se usará como fecha del documento.",
    defaultValue: fechaActual,
    confirmText: "Guardar fecha",
    cancelText: "Cancelar",
    tone: "info",
    icon: "calendar",
    multiline: false,
    date: true,
  });
  if (valor === null) return;

  const fecha = toIsoDate(valor);
  if (!fecha) {
    showToast({
      title: "Fecha inválida",
      message: "Selecciona una fecha válida.",
      tone: "warning",
    });
    return;
  }

  // Mediodía local: evita que la zona horaria cambie el día visible.
  const createdAt = new Date(`${fecha}T12:00:00`).toISOString();
  const result = await actualizarCotizacionRemota(id, {
    createdAt,
    fechaEmision: fecha,
  });

  if (!result.ok) {
    showToast({
      title: "No se pudo cambiar la fecha",
      message: result.error ?? "Inténtalo de nuevo.",
      tone: "error",
    });
    return;
  }

  showToast({
    title: result.queued ? "Fecha guardada sin conexión" : "Fecha actualizada",
    message: result.queued
      ? "Se enviará al reconectar."
      : `${item.clientName ?? "La solicitud"} quedó con fecha ${formatIsoDate(fecha)}.`,
    tone: result.queued ? "info" : "success",
    icon: result.queued ? "information" : "check",
  });
}
