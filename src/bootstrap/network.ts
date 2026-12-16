import { getNetworkState, initNetwork, onNetworkChange } from "../lib/network";
import { onQueueRejected } from "../lib/offline-queue";
import { flushAndSync, registerQueueExecutors, syncNow } from "../services/queue-executors";
import { refreshSolicitudes } from "../services/solicitudes";
import { showToast } from "../ui/toast";

const OP_LABELS: Record<string, string> = {
  set_estado: "Cambio de estado",
  update_cotizacion: "Edición de cotización/OT",
  registrar_ot: "Cotización/OT nueva",
  delete_solicitud: "Eliminación",
  crear_soporte: "Ticket de soporte",
  crear_producto: "Producto nuevo",
  actualizar_producto: "Edición de producto",
  eliminar_producto: "Producto eliminado",
};

/**
 * Conectividad y cola offline: reintenta lo pendiente al reconectar y cada
 * minuto mientras haya red. También escucha "Sincronizar ahora" del escritorio.
 */
export function initNetworkLayer(): void {
  initNetwork();
  registerQueueExecutors();

  // Una operación que el servidor rechazó (4xx) no se puede reintentar: se
  // avisa y se recargan los datos para que la vista no mienta.
  onQueueRejected((op) => {
    const etiqueta = OP_LABELS[op.type] ?? "Cambio pendiente";
    showToast({
      title: "Cambio no sincronizado",
      message: `${etiqueta}: ${op.error} Se recargarán los datos del servidor.`,
      tone: "error",
      icon: "close",
      durationMs: 9000,
    });
    void refreshSolicitudes({ silent: true });
  });

  onNetworkChange((networkState) => {
    if (networkState === "online") {
      void flushAndSync();
    }
  });

  window.setInterval(() => {
    if (getNetworkState() === "online") {
      void flushAndSync();
    }
  }, 60_000);

  void (async () => {
    try {
      const { listen } = await import("@tauri-apps/api/event");
      await listen("sync-now", () => {
        void syncNow();
      });
    } catch {
      /* navegador (dev sin Tauri) */
    }
  })();
}
