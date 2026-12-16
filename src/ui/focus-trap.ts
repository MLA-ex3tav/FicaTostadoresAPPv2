/**
 * Trampa de foco para modales.
 *
 * Mantiene el Tab dentro del diálogo abierto y, cuando se abren varios (por
 * ejemplo una confirmación sobre el editor), solo el último atrapa el foco.
 * Al cerrar, el foco vuelve al elemento que lo tenía antes de abrir.
 */

interface Trap {
  element: HTMLElement;
  previousFocus: HTMLElement | null;
  onKey: (event: KeyboardEvent) => void;
}

const stack: Trap[] = [];

const FOCUSABLE =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

function focusables(element: HTMLElement): HTMLElement[] {
  return Array.from(element.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (item) => item.offsetParent !== null || item === document.activeElement,
  );
}

/**
 * Activa la trampa de foco dentro de `element`.
 * Devuelve la función para desactivarla y restaurar el foco anterior.
 */
export function trapFocus(element: HTMLElement): () => void {
  const previousFocus = document.activeElement as HTMLElement | null;

  const onKey = (event: KeyboardEvent): void => {
    if (event.key !== "Tab") return;
    // Solo el diálogo superior atrapa el foco.
    if (stack[stack.length - 1]?.element !== element) return;

    const items = focusables(element);
    if (items.length === 0) {
      event.preventDefault();
      element.focus({ preventScroll: true });
      return;
    }

    const first = items[0];
    const last = items[items.length - 1];
    const activo = document.activeElement;
    // Algunos controles viven fuera del modal a propósito (calendario, menús
    // flotantes): se les deja navegar sin devolver el foco al diálogo.
    const fueraPermitido =
      activo instanceof Element && Boolean(activo.closest("[data-focus-allow]"));

    if (fueraPermitido) return;

    if (event.shiftKey) {
      if (activo === first || !element.contains(activo)) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      }
    } else if (activo === last || !element.contains(activo)) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  };

  document.addEventListener("keydown", onKey, true);
  const trap: Trap = { element, previousFocus, onKey };
  stack.push(trap);

  return () => {
    const index = stack.indexOf(trap);
    if (index >= 0) stack.splice(index, 1);
    document.removeEventListener("keydown", onKey, true);
    if (previousFocus?.isConnected) {
      previousFocus.focus({ preventScroll: true });
    }
  };
}

/** Cierra la trampa superior sin restaurar el foco (al reemplazar contenido). */
export function releaseTopFocusTrap(): void {
  const trap = stack.pop();
  if (trap) document.removeEventListener("keydown", trap.onKey, true);
}
