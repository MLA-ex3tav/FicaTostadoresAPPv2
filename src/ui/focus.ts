import { navigateTo } from "./sidebar";

/**
 * Lleva al usuario a la solicitud que tocó en "Actividad reciente" y resalta
 * su fila en naranja durante unos segundos.
 *
 * Cada vista registra cómo "revelar" una fila que quizá está en otra página o
 * oculta por un filtro. Este módulo navega, reintenta el resaltado durante la
 * ventana de foco (las listas se re-renderizan de forma asíncrona) y lo vuelve
 * a aplicar si un refresco reemplaza las filas.
 */

export type VistaConFoco = "cotizaciones" | "ot" | "soporte";

const CLASE_FOCO = "solicitud-foco";
const CLASE_SALIDA = "solicitud-foco--out";
const DURACION_MS = 3200;
const SALIDA_MS = 560;
const INTERVALO_MS = 150;
const REVELAR_MIN_MS = 450;

const revealers = new Map<VistaConFoco, (id: string) => void>();
const salidas = new WeakMap<HTMLElement, number>();

interface FocoActivo {
  id: string;
  vista: VistaConFoco;
  expiraAt: number;
  ultimoReveal: number;
}

let foco: FocoActivo | null = null;
let intervalo: number | null = null;
let observador: MutationObserver | null = null;

/** Permite que una vista ajuste filtros/página para dejar visible la fila. */
export function registerFocusRevealer(
  vista: VistaConFoco,
  revelar: (id: string) => void,
): void {
  revealers.set(vista, revelar);
}

/** Navega a la vista de la solicitud y resalta su fila por unos segundos. */
export function focusSolicitud(vista: VistaConFoco, id: string): void {
  const solicitudId = String(id ?? "").trim();
  detenerFoco();
  navigateTo(vista);
  if (!solicitudId) return;

  foco = {
    id: solicitudId,
    vista,
    expiraAt: Date.now() + DURACION_MS,
    ultimoReveal: Date.now(),
  };

  revealers.get(vista)?.(solicitudId);
  observarVista(vista);
  intentarResaltar();

  if (intervalo !== null) window.clearInterval(intervalo);
  intervalo = window.setInterval(intentarResaltar, INTERVALO_MS);
}

function detenerFoco(): void {
  if (intervalo !== null) {
    window.clearInterval(intervalo);
    intervalo = null;
  }
  observador?.disconnect();
  observador = null;
  foco = null;
  document
    .querySelectorAll<HTMLElement>(`.${CLASE_FOCO}`)
    .forEach((fila) => desvanecerFoco(fila));
}

/** Quita el resaltado con una transición suave en vez de un corte seco. */
function desvanecerFoco(fila: HTMLElement): void {
  if (fila.classList.contains(CLASE_SALIDA)) return;

  const anterior = salidas.get(fila);
  if (anterior !== undefined) window.clearTimeout(anterior);

  fila.classList.add(CLASE_SALIDA);
  const timer = window.setTimeout(() => {
    salidas.delete(fila);
    fila.classList.remove(CLASE_FOCO, CLASE_SALIDA);
  }, SALIDA_MS);
  salidas.set(fila, timer);
}

function cancelarSalida(fila: HTMLElement): void {
  const timer = salidas.get(fila);
  if (timer !== undefined) {
    window.clearTimeout(timer);
    salidas.delete(fila);
  }
  fila.classList.remove(CLASE_SALIDA);
}

function observarVista(vista: VistaConFoco): void {
  const contenedor = document.querySelector<HTMLElement>(
    `.view[data-view="${vista}"]`,
  );
  if (!contenedor || typeof MutationObserver === "undefined") return;

  observador = new MutationObserver(() => intentarResaltar());
  observador.observe(contenedor, { childList: true, subtree: true });
}

function buscarFila(vista: VistaConFoco, id: string): HTMLElement | null {
  const contenedor = document.querySelector<HTMLElement>(
    `.view[data-view="${vista}"]`,
  );
  if (!contenedor) return null;

  const filas = contenedor.querySelectorAll<HTMLElement>(
    "tr[data-id], tr[data-mantencion-id], tr[data-soporte-app-id]",
  );
  for (const fila of filas) {
    if (
      fila.dataset.id === id ||
      fila.dataset.mantencionId === id ||
      fila.dataset.soporteAppId === id
    ) {
      return fila;
    }
  }
  return null;
}

function intentarResaltar(): void {
  if (!foco) return;
  if (Date.now() > foco.expiraAt) {
    detenerFoco();
    return;
  }

  const fila = buscarFila(foco.vista, foco.id);
  if (fila) {
    if (fila.classList.contains(CLASE_SALIDA)) {
      cancelarSalida(fila);
    }
    if (!fila.classList.contains(CLASE_FOCO)) {
      fila.classList.add(CLASE_FOCO);
      const reduceMotion =
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      fila.scrollIntoView({
        block: "center",
        behavior: reduceMotion ? "auto" : "smooth",
      });
    }
    return;
  }

  // La lista se está re-renderizando o la fila quedó en otra página/filtro.
  if (Date.now() - foco.ultimoReveal >= REVELAR_MIN_MS) {
    foco.ultimoReveal = Date.now();
    revealers.get(foco.vista)?.(foco.id);
  }
}
