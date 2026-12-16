import { enqueueOp } from "../lib/offline-queue";
import { getNetworkState } from "../lib/network";
import { actualizarCotizacionSolicitud } from "../lib/web-api";
import {
  listPendingSolicitudes,
  removePendingSolicitud,
} from "../lib/pending-changes";
import { refreshSolicitudes } from "./solicitudes";

export interface PendingSaveResult {
  ok: boolean;
  sent: number;
  failed: number;
  /** true si parte se encoló por falta de conexión (se enviará al reconectar). */
  queued: boolean;
}

function esErrorDeRed(status: number | null): boolean {
  return status === null || getNetworkState() === "offline";
}

/**
 * Envía de una sola vez todos los cambios pendientes.
 *
 * - Cada solicitud se guarda con **un** PATCH (campos fusionados), así que si se
 *   editó varias veces solo se escribe una vez.
 * - Si no hay red (o falla por red), la operación se encola en la cola offline
 *   durable y se envía al reconectar.
 * - Al terminar se hace **un único** refresco (no uno por cambio).
 */
export async function flushPendingSolicitudes(): Promise<PendingSaveResult> {
  const pendientes = listPendingSolicitudes();
  if (pendientes.length === 0) {
    return { ok: true, sent: 0, failed: 0, queued: false };
  }

  let sent = 0;
  let failed = 0;
  let queued = false;
  const offline = getNetworkState() === "offline";

  for (const change of pendientes) {
    const payload = { ...change.campos };

    if (offline) {
      await enqueueOp("update_cotizacion", { id: change.docId, campos: payload });
      removePendingSolicitud(change.docId);
      sent += 1;
      queued = true;
      continue;
    }

    try {
      const result = await actualizarCotizacionSolicitud(change.docId, payload as never);

      if (esErrorDeRed(result.status)) {
        await enqueueOp("update_cotizacion", { id: change.docId, campos: payload });
        removePendingSolicitud(change.docId);
        sent += 1;
        queued = true;
      } else if (result.ok) {
        removePendingSolicitud(change.docId);
        sent += 1;
      } else if (result.status !== null && result.status >= 400 && result.status < 500) {
        // Error definitivo (el documento cambió o ya no existe): reintentarlo
        // en cada arranque no ayuda y dejaría la migración eternamente pendiente.
        removePendingSolicitud(change.docId);
        failed += 1;
      } else {
        failed += 1;
      }
    } catch {
      failed += 1;
    }
  }

  // Un solo refresco para todos los cambios del lote, y solo si no quedó nada
  // a medias: refrescar tras un fallo pisaría los cambios locales.
  if (failed === 0) {
    await refreshSolicitudes({ silent: true }).catch(() => {
      /* sin conexión */
    });
  }

  return { ok: failed === 0, sent, failed, queued };
}
