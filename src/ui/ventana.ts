import "./ventana.css";
import { renderIcon } from "./icons";
import { animateModalIn, animateModalOut } from "./motion";
import { trapFocus } from "./focus-trap";

const esc = (value: unknown): string =>
  String(value ?? "").replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!,
  );

export interface OpcionesVentana {
  titulo: string;
  /** Texto bajo el título. */
  detalle?: string;
  /** HTML ya armado que va junto a la X. */
  accionesHtml?: string;
  /** HTML ya armado del cuerpo y, si hace falta, del pie (`ventana__pie`). */
  cuerpoHtml: string;
  tamano?: "chica" | "media" | "grande";
  /** Se llama una sola vez, sea cual sea la forma de cerrar. */
  alCerrar?: () => void;
}

export interface Ventana {
  overlay: HTMLElement;
  panel: HTMLElement;
  setCabecera: (titulo: string, detalle?: string) => void;
  cerrar: () => void;
}

/**
 * Ventana estándar: título, cuerpo y pie. Se cierra con la X, Escape, el fondo
 * o cualquier botón `data-cerrar`. Con varias abiertas, Escape cierra solo la
 * de encima.
 */
export function abrirVentana(opciones: OpcionesVentana): Ventana {
  const overlay = document.createElement("div");
  overlay.className = "ventana";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.innerHTML = `
    <div class="ventana__panel ventana__panel--${opciones.tamano ?? "chica"}">
      <header class="ventana__cabecera">
        <div class="ventana__textos">
          <h3 class="ventana__title"></h3>
          <p class="ventana__detalle"></p>
        </div>
        <div class="ventana__acciones">
          ${opciones.accionesHtml ?? ""}
          <button type="button" class="app-close-btn" data-cerrar aria-label="Cerrar" title="Cerrar">${renderIcon("x", { size: 18 })}</button>
        </div>
      </header>
      ${opciones.cuerpoHtml}
    </div>`;
  const panel = overlay.querySelector<HTMLElement>(".ventana__panel")!;

  const setCabecera = (titulo: string, detalle = ""): void => {
    overlay.setAttribute("aria-label", titulo);
    overlay.querySelector(".ventana__title")!.innerHTML = esc(titulo);
    const p = overlay.querySelector<HTMLElement>(".ventana__detalle")!;
    p.textContent = detalle;
    p.hidden = !detalle;
  };
  setCabecera(opciones.titulo, opciones.detalle);

  let cerrada = false;
  let soltarFoco: (() => void) | null = null;
  const cerrar = (): void => {
    if (cerrada) return;
    cerrada = true;
    document.removeEventListener("keydown", onKey, true);
    // Mientras se desvanece ya no cuenta como la ventana de encima.
    overlay.removeAttribute("aria-modal");
    overlay.style.pointerEvents = "none";
    soltarFoco?.();
    void animateModalOut(overlay, ".ventana__panel").then(() => overlay.remove());
    opciones.alCerrar?.();
  };

  const onKey = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") return;
    const abiertas = document.querySelectorAll('[aria-modal="true"]');
    if (abiertas[abiertas.length - 1] !== overlay) return;
    // Primero se cierra lo que flota: una lista desplegada o un menú.
    if (overlay.querySelector(".custom-select.is-open") || document.querySelector(".context-menu")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    cerrar();
  };
  document.addEventListener("keydown", onKey, true);

  let presionoFondo = false;
  overlay.addEventListener("pointerdown", (event) => {
    presionoFondo = event.target === overlay;
  });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay ? presionoFondo : (event.target as Element).closest("[data-cerrar]")) cerrar();
  });

  document.body.appendChild(overlay);
  animateModalIn(overlay, ".ventana__panel");
  soltarFoco = trapFocus(overlay);
  return { overlay, panel, setCabecera, cerrar };
}

/** Muestra u oculta el error de un campo, junto al propio campo. */
export function marcarError(campo: HTMLElement, mensaje: string | null): void {
  const nota = campo.querySelector<HTMLElement>(".ventana__error");
  const input = campo.querySelector<HTMLElement>("input, textarea");
  if (nota) {
    nota.textContent = mensaje ?? "";
    nota.hidden = !mensaje;
  }
  if (mensaje) {
    input?.setAttribute("aria-invalid", "true");
    input?.focus();
  } else {
    input?.removeAttribute("aria-invalid");
  }
}
