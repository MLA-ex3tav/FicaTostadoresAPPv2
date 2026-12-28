import { check, type Update } from "@tauri-apps/plugin-updater";
import { showToast } from "../ui/toast";
import { openUpdateModal, type UpdateModalHandle } from "../ui/update-modal";
import { APP_VERSION, getAppVersion } from "../lib/config";
import { kvGet, kvSet } from "../lib/kv";
import { getEffectiveSecret } from "../lib/secret";
import { isDevEnvironment } from "../lib/dev-mode";
import {
  anotarPendiente,
  descargada,
  descargarEnSilencio,
  hayInstalacionPendiente,
} from "./actualizacion-silenciosa";

export { APP_VERSION };

const CHECK_WINDOW_KEY = "updater:last-check-window";
const AUTO_CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;
const MANUAL_CHECK_INTERVAL_MS = 5 * 60 * 1000;
const ERROR_BACKOFF_MS = 30 * 60 * 1000;

interface CheckWindow {
  lastAttemptAt: number;
  retryUntil: number;
  succeeded: boolean;
}

let checkInFlight: Promise<void> | null = null;

async function readCheckWindow(): Promise<CheckWindow | null> {
  try {
    const raw = await kvGet(CHECK_WINDOW_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<CheckWindow>;
    if (
      !Number.isFinite(value.lastAttemptAt) ||
      !Number.isFinite(value.retryUntil) ||
      typeof value.succeeded !== "boolean"
    ) return null;
    return {
      lastAttemptAt: value.lastAttemptAt!,
      retryUntil: value.retryUntil!,
      succeeded: value.succeeded,
    };
  } catch {
    return null;
  }
}

async function writeCheckWindow(value: CheckWindow): Promise<void> {
  try {
    await kvSet(CHECK_WINDOW_KEY, JSON.stringify(value));
  } catch {
    /* El chequeo sigue funcionando si el almacenamiento local no está disponible. */
  }
}

function intervaloLegible(milliseconds: number): string {
  const minutes = Math.max(1, Math.ceil(milliseconds / 60_000));
  return `${minutes} min`;
}

/**
 * Comprueba en la web de Fica si hay una actualización disponible usando el
 * plugin nativo de Tauri. El repositorio es privado: la web valida el secreto
 * de la app y entrega un enlace de descarga temporal.
 *
 * La búsqueda automática descarga en segundo plano y deja la instalación para
 * cuando se cierre la ventana. La manual muestra un modal con las novedades.
 */
export function checkAppUpdates(manual = false): Promise<void> {
  if (checkInFlight) return checkInFlight;

  checkInFlight = runUpdateCheck(manual).finally(() => {
    checkInFlight = null;
  });
  return checkInFlight;
}

async function runUpdateCheck(manual: boolean): Promise<void> {
  if (!manual && (descargada() || isDevEnvironment())) return;

  const now = Date.now();
  const window = await readCheckWindow();
  if (window) {
    const minimumInterval = window.succeeded
      ? manual
        ? MANUAL_CHECK_INTERVAL_MS
        : (await hayInstalacionPendiente(APP_VERSION))
          ? 0
          : AUTO_CHECK_INTERVAL_MS
      : 0;
    // Tras un error, una búsqueda manual debe poder reintentarse al instante.
    // El backoff de 30 min queda solo para las comprobaciones automáticas.
    const allowedAt =
      manual && !window.succeeded
        ? 0
        : Math.max(window.retryUntil, window.lastAttemptAt + minimumInterval);
    if (now < allowedAt) {
      if (manual) {
        showToast({
          title: "Búsqueda reciente",
          message: `La última consulta fue reciente. Puedes volver a buscar en ${intervaloLegible(allowedAt - now)}.`,
          tone: "info",
        });
      }
      return;
    }
  }

  // El marcador previo al request también evita repetirlo en bucle si la app
  // se cierra mientras espera la respuesta de la web.
  await writeCheckWindow({ lastAttemptAt: now, retryUntil: now + ERROR_BACKOFF_MS, succeeded: false });

  try {
    const currentVersion = await getAppVersion();
    const update = await check({
      // El plugin reutiliza estas cabeceras al descargar.
      headers: { Authorization: `Bearer ${getEffectiveSecret()}` },
      timeout: 30_000,
    });
    await writeCheckWindow({ lastAttemptAt: Date.now(), retryUntil: 0, succeeded: true });

    if (!update) {
      if (manual) {
        showToast({
          title: "Aplicación actualizada",
          message: `Estás en la versión v${currentVersion}. No hay actualizaciones disponibles.`,
          tone: "success",
          icon: "check",
        });
      }
      return;
    }

    if (!manual && !(await anotarPendiente(update.version))) {
      await descargarEnSilencio(update);
      return;
    }

    let handle: UpdateModalHandle | undefined;
    handle = openUpdateModal({
      version: update.version,
      currentVersion,
      changelog: update.body ?? "",
      onInstall: () => void descargarEInstalar(update, handle),
    });
  } catch (error) {
    console.error("[updater] Error al buscar actualizaciones:", error);
    await writeCheckWindow({
      lastAttemptAt: Date.now(),
      retryUntil: Date.now() + ERROR_BACKOFF_MS,
      succeeded: false,
    });
    if (manual) {
      const detalle =
        error instanceof Error
          ? error.message.trim()
          : typeof error === "string"
            ? error.trim()
            : typeof (error as { message?: unknown })?.message === "string"
              ? String((error as { message: string }).message).trim()
              : "";
      showToast({
        title: "No se pudo buscar actualizaciones",
        message: detalle
          ? `Verifica tu conexión a internet. Detalle: ${detalle}`
          : "Verifica tu conexión a internet e inténtalo de nuevo.",
        tone: "error",
        durationMs: 10000,
        actions: [
          {
            label: "Reintentar",
            primary: true,
            onClick: () => void checkAppUpdates(true),
          },
        ],
      });
    }
  }
}

let downloading = false;

async function descargarEInstalar(update: Update, handle?: UpdateModalHandle): Promise<void> {
  if (downloading) return;
  downloading = true;

  try {
    let downloaded = 0;
    let contentLength = 0;

    await update.download((event) => {
      if (event.event === "Started") {
        contentLength = event.data.contentLength ?? 0;
      } else if (event.event === "Progress") {
        downloaded += event.data.chunkLength;
        if (handle) {
          handle.setProgress(downloaded, contentLength || null);
        }
      }
    });

    // install() ejecuta el instalador y reinicia la app.
    handle?.close();
    showToast({
      title: "Descarga completada",
      message:
        contentLength > 0
          ? `${(downloaded / 1024 / 1024).toFixed(1)} MB descargados. Instalando…`
          : "Instalando la nueva versión…",
      tone: "info",
      durationMs: 4000,
    });

    await update.install();
  } catch (error) {
    console.error("[updater] Error al descargar/instalar:", error);
    handle?.close();
    const detalle = error instanceof Error ? error.message.trim() : "";
    showToast({
      title: "Error al actualizar",
      message: detalle
        ? `No se pudo completar la descarga o la instalación: ${detalle}`
        : "No se pudo completar la descarga o la instalación. Revisa tu conexión e inténtalo de nuevo.",
      tone: "error",
      durationMs: 15000,
      actions: [
        {
          label: "Reintentar",
          primary: true,
          onClick: () => void descargarEInstalar(update),
        },
      ],
    });
  } finally {
    downloading = false;
  }
}
