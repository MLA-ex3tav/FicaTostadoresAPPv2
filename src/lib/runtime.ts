import { isDevEnvironment, isMockActive } from "./dev-mode";
import { invoke as tauriInvoke } from "@tauri-apps/api/core";

/**
 * Detecta si el código corre dentro de la webview de Tauri (vs. navegador
 * en `npm run dev`). Permite que los módulos usen fallbacks a localStorage
 * cuando no hay backend Rust.
 */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/**
 * ¿Corre con `npm run tauri dev`? (build de desarrollo dentro de la webview
 * Tauri, no en el navegador con `npm run dev` ni en una release).
 */
export function isTauriDev(): boolean {
  return isDevEnvironment() && isTauri();
}

/** Invoca un comando de Rust. Falla con tauri-unavailable si no hay Tauri. */
export async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (isMockActive() && ["full_backup_save", "send_email", "historial_backup_save", "historial_backup_clear", "save_pdf_document"].includes(cmd)) {
    throw new Error("Esta acción no está disponible en DEV: los cambios son solo locales.");
  }
  if (!isTauri()) {
    throw new Error("tauri-unavailable");
  }
  return tauriInvoke<T>(cmd, args);
}
