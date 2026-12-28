import type { SolicitudRemota } from "../lib/web-api";
import { avanzarEstadoSolicitud, rechazarCotizacion } from "../services/solicitudes";
import { showToast, type ToastOptions } from "./toast";

let cerrarAnterior: (() => void) | null = null;

/**
 * Aviso con «Deshacer». Solo queda uno a la vez, para no acumular botones que
 * revierten cosas distintas.
 */
export function avisarConDeshacer(
  options: Pick<ToastOptions, "title" | "message" | "tone">,
  deshacer: () => void,
): void {
  cerrarAnterior?.();
  cerrarAnterior = showToast({
    ...options,
    durationMs: 8000,
    actions: [{ label: "Deshacer", onClick: deshacer }],
  });
}

/** Rechaza una o varias cotizaciones y permite devolverlas a como estaban. */
export async function rechazarConDeshacer(items: SolicitudRemota[]): Promise<void> {
  if (items.length === 0) return;

  // Se copia el estado antes: el rechazo modifica la lista local.
  const previas = items.map((item) => ({
    id: String(item.id ?? ""),
    cliente: String(item.clientName ?? "").trim() || "La cotización",
    estado: String(item.estado ?? "").trim() || "pendiente",
  }));
  const resultados = await Promise.all(previas.map(({ id }) => rechazarCotizacion(id)));
  const rechazadas = previas.filter((_, index) => resultados[index].ok);
  const fallo = resultados.find((resultado) => !resultado.ok);

  if (fallo) {
    const total = previas.length - rechazadas.length;
    showToast({
      title: total === 1 ? "No se pudo rechazar" : `${total} sin rechazar`,
      message: fallo.error ?? "Inténtalo de nuevo.",
      tone: "error",
    });
  }
  if (rechazadas.length === 0) return;

  avisarConDeshacer(
    {
      title: rechazadas.length === 1 ? "Cotización rechazada" : `${rechazadas.length} cotizaciones rechazadas`,
      message: rechazadas.length === 1 ? rechazadas[0].cliente : undefined,
      tone: "info",
    },
    () => {
      void Promise.all(rechazadas.map(({ id, estado }) => avanzarEstadoSolicitud(id, estado))).then((vueltas) => {
        const error = vueltas.find((vuelta) => !vuelta.ok);
        showToast(
          error
            ? { title: "No se pudo deshacer", message: error.error ?? "Inténtalo de nuevo.", tone: "error" }
            : { title: "Rechazo deshecho", tone: "success", durationMs: 4000 },
        );
      });
    },
  );
}
