import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { type Update } from "@tauri-apps/plugin-updater";
import { kvGet, kvSet } from "../lib/kv";
import { invoke } from "../lib/runtime";

/**
 * Instala una actualización ya descargada sin avisos: cuando la ventana se
 * cierra (la app sigue en la bandeja) o al elegir «Salir». Al cerrar la
 * ventana, la app vuelve sola a la bandeja con la versión nueva.
 */

const PENDIENTE_KEY = "updater:pendiente";
/** Margen para volver a abrir la ventana si se cerró sin querer. */
const ESPERA_MS = 15_000;
const REVISION_MS = 60_000;
/** Si en este plazo nunca se cerró la ventana, se vuelve a avisar como antes. */
const PLAZO_AVISO_MS = 3 * 24 * 60 * 60 * 1000;

interface Pendiente {
  version: string;
  desde: number;
}

let lista: Update | null = null;
let instalando = false;
let espera: number | undefined;
let escuchando = false;

async function leerPendiente(): Promise<Pendiente | null> {
  try {
    const valor = JSON.parse((await kvGet(PENDIENTE_KEY)) || "null") as Partial<Pendiente> | null;
    return typeof valor?.version === "string" && Number.isFinite(valor.desde)
      ? { version: valor.version, desde: valor.desde! }
      : null;
  } catch {
    return null;
  }
}

/** Quedó una versión encontrada y sin instalar: hay que volver a bajarla ya. */
export async function hayInstalacionPendiente(versionActual: string): Promise<boolean> {
  const pendiente = await leerPendiente();
  return pendiente !== null && pendiente.version !== versionActual;
}

/** Recuerda la versión encontrada y dice si ya lleva demasiado esperando. */
export async function anotarPendiente(version: string, ahora = Date.now()): Promise<boolean> {
  const pendiente = await leerPendiente();
  if (pendiente?.version === version) return ahora - pendiente.desde >= PLAZO_AVISO_MS;
  try {
    await kvSet(PENDIENTE_KEY, JSON.stringify({ version, desde: ahora }));
  } catch {
    /* sin almacenamiento: se instala igual al cerrar la ventana */
  }
  return false;
}

export function descargada(): Update | null {
  return lista;
}

/**
 * Con un modal abierto o un texto a medio escribir no se reinicia la app. El
 * selector de perfil no cuenta: aparece en cada arranque y no hay nada que perder.
 */
function ocupada(): boolean {
  const foco = document.activeElement;
  return (
    document.body.classList.contains("modal-open") ||
    document.querySelector('[aria-modal="true"]:not(.operador-modal)') !== null ||
    ((foco instanceof HTMLInputElement || foco instanceof HTMLTextAreaElement) && foco.value !== "")
  );
}

async function puedeInstalar(): Promise<boolean> {
  return lista !== null && !instalando && !ocupada() && !(await getCurrentWindow().isVisible());
}

async function instalar(alSalir: boolean): Promise<void> {
  if (!lista || instalando) return;
  instalando = true;
  try {
    await invoke("prepare_silent_install", { hidden: !alSalir });
    // Cierra este proceso; el instalador trabaja sin ventanas.
    await lista.install({ restartAfterInstall: !alSalir });
  } catch (error) {
    console.error("[updater] No se pudo instalar en segundo plano:", error);
    await invoke("cancel_silent_install").catch(() => {});
    instalando = false;
  }
}

/** Instala si la ventana sigue cerrada después del margen. */
function programar(): void {
  window.clearTimeout(espera);
  espera = window.setTimeout(() => {
    void puedeInstalar().then((puede) => (puede ? instalar(false) : undefined));
  }, ESPERA_MS);
}

async function escuchar(): Promise<void> {
  if (escuchando) return;
  escuchando = true;
  await listen("window-hidden", programar);
  await listen("quit-and-install", () => void instalar(true));
  // Respaldo: la descarga pudo terminar con la ventana ya cerrada, o haber
  // algo abierto en el momento de cerrarla.
  window.setInterval(() => {
    void puedeInstalar().then((puede) => {
      if (puede) programar();
    });
  }, REVISION_MS);
}

export async function descargarEnSilencio(update: Update): Promise<void> {
  await update.download();
  lista = update;
  await escuchar();
  await invoke("set_update_ready");
  if (await puedeInstalar()) programar();
}
