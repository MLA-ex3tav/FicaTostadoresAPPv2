import { flushQueue, registerExecutor, type QueueOutcome } from "../lib/offline-queue";
import {
  actualizarEstadoSolicitud,
  actualizarCotizacionSolicitud,
  crearProducto,
  actualizarProducto,
  eliminarProducto,
  eliminarSolicitud,
  crearSolicitudSoporteApp,
  registrarOrdenTrabajo,
  type ApiResult,
  type NuevaSolicitudSoportePayload,
  type ProductoUpdate,
  type RegistroOrdenTrabajoPayload,
} from "../lib/web-api";
import { clearPendingProductEdit, syncAllPreciosToServer } from "./catalog";
import { unmarkPendingDelete } from "../lib/pending-deletes";
import { classifyApiFailure, isDeleteAlreadyGone } from "../lib/queue-policy";
import { refreshSolicitudes, removeLocalSolicitud } from "./solicitudes";

interface SetEstadoPayload {
  id: string;
  estado: string;
}

interface UpdateCotizacionPayload {
  id: string;
  campos: Omit<RegistroOrdenTrabajoPayload, "id"> &
    Partial<{ estado: string; enOT: boolean }>;
}

interface DeleteSolicitudPayload {
  id: string;
}

interface RegistrarOtPayload {
  payload: RegistroOrdenTrabajoPayload;
}

interface ProductoPayload {
  id?: string;
  campos?: ProductoUpdate;
}

/**
 * Traduce la respuesta de la API a un resultado de cola.
 * - Sin red, 429 o 5xx → reintentar.
 * - 4xx → error definitivo: reintentarlo solo bloquearía la cola.
 */
function classify(result: ApiResult<unknown>): QueueOutcome {
  if (result.ok) return { ok: true };
  return classifyApiFailure(result.status, result.error);
}

/**
 * Registra los ejecutores de la cola offline y el flush posterior.
 * Debe llamarse una vez al arrancar (main.ts).
 */
export function registerQueueExecutors(): void {
  registerExecutor("set_estado", async (payload: unknown) => {
    const { id, estado } = payload as SetEstadoPayload;
    return classify(await actualizarEstadoSolicitud(id, estado));
  });

  registerExecutor("update_cotizacion", async (payload: unknown) => {
    const { id, campos } = payload as UpdateCotizacionPayload;
    return classify(await actualizarCotizacionSolicitud(id, campos));
  });

  registerExecutor("registrar_ot", async (payload: unknown) => {
    const { payload: body } = payload as RegistrarOtPayload;
    return classify(await registrarOrdenTrabajo(body));
  });

  registerExecutor("delete_solicitud", async (payload: unknown) => {
    const { id } = payload as DeleteSolicitudPayload;
    const result = await eliminarSolicitud(id);
    // Si ya no existe, se considera enviada (reintento idempotente).
    if (isDeleteAlreadyGone(result.status)) {
      unmarkPendingDelete(id);
      return { ok: true };
    }
    const outcome = classify(result);
    if (outcome.ok || outcome.retry === false) {
      // Con éxito la marca ya no hace falta; con error definitivo se descarta
      // para que el documento vuelva a mostrarse tal como está en el servidor.
      unmarkPendingDelete(id);
    }
    return outcome;
  });

  registerExecutor("crear_soporte", async (payload: unknown) => {
    const { localId, ...apiPayload } = payload as NuevaSolicitudSoportePayload & {
      localId?: string;
    };
    const result = await crearSolicitudSoporteApp(apiPayload);
    const outcome = classify(result);

    if (outcome.ok || outcome.retry === false) {
      // Con éxito se reemplaza por el ticket real en el siguiente refresco; si
      // el error es definitivo, el borrador local no debe quedar como fantasma.
      if (localId) removeLocalSolicitud(localId);
    }

    return outcome;
  });

  registerExecutor("crear_producto", async (payload: unknown) => {
    const { campos } = payload as ProductoPayload;
    return classify(await crearProducto(campos ?? {}));
  });

  registerExecutor("actualizar_producto", async (payload: unknown) => {
    const { id, campos } = payload as ProductoPayload;
    const result = await actualizarProducto(id ?? "", campos ?? {});
    if (result.ok) clearPendingProductEdit(id ?? "");
    return classify(result);
  });

  registerExecutor("eliminar_producto", async (payload: unknown) => {
    const { id } = payload as ProductoPayload;
    const result = await eliminarProducto(id ?? "");
    if (isDeleteAlreadyGone(result.status)) return { ok: true };
    return classify(result);
  });
}

/** Al terminar un flush exitoso: reenvía precios pendientes y recarga datos. */
export async function postFlushSync(): Promise<void> {
  void syncAllPreciosToServer();
  await refreshSolicitudes({ silent: true }).catch(() => {
    /* sin conexión */
  });
}

/**
 * Reenvía la cola. Solo sincroniza precios y recarga cuando de verdad se envió
 * algo y no quedó nada a medias: refrescar tras un fallo haría desaparecer el
 * cambio optimista del usuario aunque siga pendiente.
 */
export async function flushAndSync(): Promise<{
  sent: number;
  failed: number;
  rejected: number;
}> {
  const result = await flushQueue();
  if (result.sent > 0 && result.failed === 0) {
    await postFlushSync();
  }
  return result;
}

/** Útil para acciones manuales de "sincronizar ahora". */
export async function syncNow(): Promise<{
  sent: number;
  failed: number;
  rejected: number;
}> {
  const result = await flushQueue();
  // Un pedido manual siempre refresca, salvo que algo haya quedado bloqueado
  // (refrescar entonces pisaría el cambio local todavía pendiente).
  if (result.failed === 0) {
    await postFlushSync();
  }
  return result;
}
