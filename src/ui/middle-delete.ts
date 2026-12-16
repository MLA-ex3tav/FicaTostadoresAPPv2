import { dismissToastElement } from "./toast";

let initialized = false;

/**
 * Borrado rápido con el botón central del ratón.
 * - Sobre una notificación (toast) la cierra.
 * - Las filas de tablas usan `attachMiddleDelete` para borrar el registro.
 */
export function initMiddleDelete(): void {
  if (initialized) return;
  initialized = true;

  document.addEventListener("auxclick", (event) => {
    if (event.button !== 1) return;
    const target = event.target as HTMLElement | null;
    if (!target) return;

    const toast = target.closest<HTMLElement>(".toast");
    if (toast) {
      event.preventDefault();
      dismissToastElement(toast);
    }
  });
}

/** Hace que el botón central del ratón sobre una fila ejecute `onDelete`. */
export function attachMiddleDelete(row: HTMLElement, onDelete: () => void): void {
  row.addEventListener("auxclick", (event) => {
    if (event.button !== 1) return;
    event.preventDefault();
    event.stopPropagation();
    onDelete();
  });
}
