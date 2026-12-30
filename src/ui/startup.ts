import { reportClientError } from "../services/crash-reporter";
import { showCrashRecoveryOverlay } from "./crash-recovery";

/** Mantiene el inicio visible hasta terminar la carga inicial, sin bloquear el uso offline. */
export async function finishStartup(load: () => Promise<unknown>): Promise<void> {
  const splash = document.getElementById("app-splash");
  const button = splash?.querySelector<HTMLButtonElement>(".app-splash__continue");
  const status = splash?.querySelector<HTMLElement>(".app-splash__status");
  const hide = () => splash?.classList.add("is-hidden");
  button?.addEventListener("click", hide, { once: true });
  const timer = window.setTimeout(() => {
    if (button) button.hidden = false;
  }, 15000);

  try {
    await load();
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    hide();
  } catch (error) {
    // El arranque no debe dejar la app bloqueada: se muestra el motivo y se
    // permite continuar con los datos locales.
    console.error("[inicio] La carga inicial falló:", error);
    reportClientError({
      source: "startup",
      error,
      fatal: true,
    });

    const detail =
      error instanceof Error && error.message
        ? error.message
        : String(error ?? "error desconocido");

    if (status) {
      status.hidden = false;
      status.textContent = `No se pudo completar el inicio: ${detail}. Puedes continuar y reintentar la conexión desde Ajustes › Conexiones.`;
    } else {
      showCrashRecoveryOverlay(detail);
    }

    if (button) {
      button.hidden = false;
      button.textContent = "Continuar con los datos locales";
    }
  } finally {
    window.clearTimeout(timer);
  }
}
