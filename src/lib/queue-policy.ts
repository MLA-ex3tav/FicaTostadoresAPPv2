import type { QueueOutcome } from "./offline-queue";

/**
 * Decide si un fallo de la API debe reintentarse desde la cola offline.
 *
 * - Sin respuesta (timeout/DNS), 429 o 5xx: reintentar.
 * - 4xx: el servidor entendió la petición y la rechazó; reintentarla solo
 *   bloquearía la cola. Se aparta y se avisa al usuario.
 */
export function classifyApiFailure(
  status: number | null,
  error: string | null,
): QueueOutcome {
  const retry = status === null || status === 429 || status >= 500;
  const mensaje =
    error?.trim() ||
    (status === null ? "Sin respuesta del servidor." : `Error HTTP ${status}.`);

  return { ok: false, retry, error: mensaje };
}

/** Un 404 al eliminar cuenta como éxito: el documento ya no existe. */
export function isDeleteAlreadyGone(status: number | null): boolean {
  return status === 404;
}
