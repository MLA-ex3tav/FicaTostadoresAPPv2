import "./styles.css";
import "./minimal-ui.css";
import "./ui/sidebar.css";
import { finishStartup } from "./ui/startup";
import { installDevFetchMock, isMockActive } from "./lib/dev-mode";
import { ensureFirestorePersistence } from "./lib/firebase";
import { hydrateSecret } from "./lib/secure-store";
import { hydrateLocalData } from "./bootstrap/data";
import { initNavigation } from "./bootstrap/navigation";
import { initNetworkLayer } from "./bootstrap/network";
import { initBackgroundServices } from "./bootstrap/services";
import { initUi, initUiViews } from "./bootstrap/ui";
import { APP_VERSION } from "./lib/config";
import { reportClientError } from "./services/crash-reporter";
// Al final: iguala las ventanas sobre los estilos de cada vista.
import "./ui/ventana-comun.css";

/* ── Observabilidad: errores no controlados ── */
window.addEventListener("error", (event) => {
  console.error("[app] Error no controlado:", event.error ?? event.message);
  reportClientError({
    source: "window.error",
    error: event.error ?? event.message,
    fatal: false,
  });
});

window.addEventListener("unhandledrejection", (event) => {
  console.error("[app] Promesa rechazada sin manejar:", event.reason);
  reportClientError({
    source: "unhandledrejection",
    error: event.reason,
    fatal: false,
  });
});

/**
 * Arranque por fases: entorno, almacenamiento, interfaz, datos locales,
 * navegación, red y servicios en segundo plano.
 */
async function initApp(): Promise<void> {
  // Modo dev: desvía las llamadas a la API hacia un backend simulado.
  installDevFetchMock();

  // Persistencia offline de Firestore: debe habilitarse antes de la primera
  // operación para que el catálogo funcione sin internet. En modo dev simulado
  // se omite para no abrir conexión con Firebase.
  if (!isMockActive()) {
    await ensureFirestorePersistence();
  }

  // Secreto desde el llavero del sistema (si está configurado).
  await hydrateSecret();

  initUi();
  await hydrateLocalData();
  await initUiViews();

  initNavigation();
  initNetworkLayer();
  initBackgroundServices();
}

window.addEventListener("DOMContentLoaded", () => {
  const inicio = performance.now();
  void finishStartup(async () => {
    await initApp();
    console.info(
      `[app] v${APP_VERSION} lista en ${Math.round(performance.now() - inicio)} ms`,
    );
  });
});
