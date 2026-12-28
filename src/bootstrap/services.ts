import { hydrateInstanceId, updateAppVersionUI } from "../lib/config";
import { sincronizarGmailDesdeWeb } from "../lib/email";
import { invoke } from "../lib/runtime";
import { startCatalogoLive, syncAllPreciosToServer } from "../services/catalog";
import { startHeartbeat } from "../services/heartbeat";
import { initNotifications } from "../services/notifications";
import { startAutomaticBackup } from "../services/pc-master";
import { flushPendingSolicitudes } from "../services/pending-save";
import { flushAndSync } from "../services/queue-executors";
import { startSolicitudesPolling } from "../services/solicitudes";
import { checkAppUpdates } from "../services/updater";
import { ensureOperadorSesion } from "../ui/operador-select-modal";
import { showToast } from "../ui/toast";

/**
 * Servicios en segundo plano: heartbeat, polling, catálogo en vivo, correo,
 * notificaciones, respaldos y actualizaciones.
 */
export function initBackgroundServices(): void {
  void ensureOperadorSesion();

  // Reenvía operaciones pendientes de una sesión anterior al arrancar.
  void flushAndSync();

  // Migración: envía cambios que quedaron acumulados por la antigua barra
  // "Guardar cambios". Ya no se acumulan: cada edición se envía al instante.
  void flushPendingSolicitudes();

  startHeartbeat();
  // El polling hace su propia carga inicial (la UI estaba vacía).
  startSolicitudesPolling();
  startCatalogoLive();
  void syncAllPreciosToServer();

  // Descarga la config de Gmail compartida (correo+clave) al llavero local,
  // para que cualquier PC la use si ya se guardó en la nube.
  void sincronizarGmailDesdeWeb();

  // Notificaciones de escritorio para nuevas solicitudes.
  void initNotifications();

  // PC Master: respaldo automático del historial a SQLite (solo si está activado).
  startAutomaticBackup();

  checkStartupHealth();

  // Sincroniza la versión dinámica en toda la interfaz (sidebar, encabezados).
  void updateAppVersionUI();

  // Clic en la versión del sidebar para buscar actualizaciones manualmente.
  const sidebarVersionEl = document.getElementById("sidebar-version");
  if (sidebarVersionEl) {
    sidebarVersionEl.addEventListener("click", () => {
      void checkAppUpdates(true);
    });
  }

  // Actualizaciones: al abrir y cada hora, porque la app puede pasar días en la
  // bandeja. El updater limita la consulta real a una cada 12 h.
  window.setTimeout(() => {
    void checkAppUpdates(false);
  }, 2500);
  window.setInterval(() => {
    void checkAppUpdates(false);
  }, 60 * 60 * 1000);
}

/** Detección de cierres forzosos + identidad estable (SQLite). */
function checkStartupHealth(): void {
  void (async () => {
    try {
      const health = await invoke<{
        wasCleanExit: boolean;
        instanceId: string;
        secretInKeyring: boolean;
      }>("startup_health");

      hydrateInstanceId(health.instanceId);

      if (!health.wasCleanExit) {
        showToast({
          title: "Cierre inesperado detectado",
          message:
            "La aplicación no se cerró correctamente la última vez. Tus datos locales están a salvo.",
          tone: "warning",
          icon: "information",
          durationMs: 8000,
        });
      }
    } catch {
      /* navegador (dev sin Tauri): sin detección de crash */
    }
  })();
}
