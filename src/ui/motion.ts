import { animate, stagger, type AnimationOptions } from "motion";

/** Si el usuario prefiere menos movimiento, se omiten las transformaciones. */
export function prefiereMenosMovimiento(): boolean {
  return (
    typeof window !== "undefined" &&
    (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false)
  );
}

/** Easing premium minimalista compartido por toda la app. */
export const EASE_OUT = [0.16, 1, 0.3, 1] as const;
export const EASE_IN_OUT = [0.65, 0, 0.35, 1] as const;

export const FAST = { duration: 0.18, ease: EASE_OUT } as const;
export const BASE = { duration: 0.32, ease: EASE_OUT } as const;
export const SLOW = { duration: 0.5, ease: EASE_OUT } as const;

/** Entrada sutil de cualquier elemento (fade + micro deslizamiento). */
export function animateIn(
  element: Element,
  options: AnimationOptions & { distance?: number } = {},
): void {
  const { distance = 12, ...rest } = options;
  animate(
    element,
    {
      opacity: [0, 1],
      transform: prefiereMenosMovimiento() ? ["none", "none"] : [`translateY(${distance}px)`, "none"],
    },
    { ...BASE, ...rest },
  );
}

/** Salida suave de cualquier elemento antes de removerlo. */
export function animateOut(
  element: Element,
  options: AnimationOptions & { distance?: number } = {},
): Promise<void> {
  const { distance = 10, ...rest } = options;
  return new Promise((resolve) => {
    animate(
      element,
      {
        opacity: [1, 0],
        transform: prefiereMenosMovimiento() ? ["none", "none"] : [`none`, `translateY(${distance}px)`],
      },
      {
        ...FAST,
        ...rest,
        onComplete: () => {
          resolve();
        },
      },
    );
  });
}

/** Escala de entrada para modales y popovers. */
export function animateScaleIn(
  element: Element,
  options: AnimationOptions = {},
): void {
  animate(
    element,
    { opacity: [0, 1], scale: prefiereMenosMovimiento() ? [1, 1] : [0.96, 1] },
    { ...BASE, ...options },
  );
}

/** Aparición en cascada de una lista de elementos. */
export function staggerIn(
  elements: Element[],
  options: AnimationOptions & { distance?: number } = {},
): void {
  const { distance = 10, ...rest } = options;
  animate(
    elements,
    {
      opacity: [0, 1],
      transform: prefiereMenosMovimiento() ? ["none", "none"] : [`translateY(${distance}px)`, "none"],
    },
    { ...BASE, delay: stagger(0.05), ...rest },
  );
}

/** Títulos de los distintos tipos de modal de la app. */
const MODAL_TITLE_SELECTOR = [
  ".ventana__title",
  ".precio-dialog__title",
  ".confirm-dialog__title",
  ".operador-modal__title",
  ".soporte-modal__title",
  ".cliente-historial__title",
  ".producto-historial__title",
  ".cotizacion-modal__title",
  ".pdf-modal__title",
  ".update-screen__title",
  "#folios-title",
].join(", ");

// Element.animate usa milisegundos. Motion usa segundos.
const OPEN_MS = 420;
const CLOSE_MS = 160;
const EXPAND_EASE = "cubic-bezier(0.4, 0, 0.2, 1)";

type PanelAxis = "vertical" | "horizontal";

function panelClip(panel: HTMLElement, inset: number, axis: PanelAxis): string {
  const edges = axis === "horizontal" ? `0 ${inset}px` : `${inset}px 0`;
  return `inset(${edges} round ${getComputedStyle(panel).borderTopLeftRadius})`;
}

/** El título acompaña al borde del panel desde el centro hasta su posición final. */
export function animatePanelIn(
  panel: HTMLElement,
  axis: PanelAxis = "vertical",
  titleSelector = MODAL_TITLE_SELECTOR,
): void {
  if (prefiereMenosMovimiento() || typeof panel.animate !== "function") return;

  const title = panel.querySelector<HTMLElement>(titleSelector);
  const bounds = panel.getBoundingClientRect();
  const heading = title?.getBoundingClientRect();
  const horizontal = axis === "horizontal";
  const size = horizontal ? "width" : "height";
  const inset = Math.max(0, (bounds[size] - (heading?.[size] || 24) - 32) / 2);
  const timing: KeyframeAnimationOptions = { duration: OPEN_MS, fill: "backwards" };
  const start = { offset: 0.2, easing: EXPAND_EASE };
  const initial = panelClip(panel, inset, axis);
  panel.animate([
    { clipPath: initial },
    { clipPath: initial, ...start },
    { clipPath: panelClip(panel, 0, axis) },
  ], timing);

  if (!title || !heading) return;
  const edge = horizontal ? "left" : "top";
  const offset = bounds[edge] - heading[edge] + (bounds[size] - heading[size]) / 2;
  const centered = horizontal ? `translateX(${offset}px)` : `translateY(${offset}px)`;
  title.animate([
    { transform: centered },
    { transform: centered, ...start },
    { transform: "none" },
  ], timing);

  // Mantener el espacio de los controles sin mostrarlos detrás del título.
  for (let node: HTMLElement = title; node !== panel && node.parentElement; node = node.parentElement) {
    for (const sibling of node.parentElement.children) {
      if (sibling !== node) {
        sibling.animate([{ opacity: 0 }, { opacity: 0, offset: 0.55 }, {}], timing);
      }
    }
  }
}

export function animateModalIn(overlay: Element, panelSelector?: string): void {
  animate(overlay, { opacity: [0, 1] }, { duration: 0.16, ease: EASE_OUT });
  const panel = panelSelector && overlay.querySelector<HTMLElement>(panelSelector);
  if (panel) animatePanelIn(panel);
}

export async function animateModalOut(overlay: Element, panelSelector?: string): Promise<void> {
  const panel = panelSelector && overlay.querySelector<HTMLElement>(panelSelector);
  return animatePanelOut(overlay, panel || null);
}

export async function animatePanelOut(
  overlay: Element,
  panel: HTMLElement | null,
  axis: PanelAxis = "vertical",
): Promise<void> {
  if (panel && !prefiereMenosMovimiento() && typeof panel.animate === "function") {
    const clip = getComputedStyle(panel).clipPath;
    panel.animate([
      { clipPath: clip === "none" ? panelClip(panel, 0, axis) : clip },
      { clipPath: panelClip(panel, (axis === "horizontal" ? panel.offsetWidth : panel.offsetHeight) / 2, axis) },
    ], { duration: CLOSE_MS, easing: EXPAND_EASE, fill: "forwards" });
  }
  await animate(overlay, { opacity: 0 }, { duration: CLOSE_MS / 1000, ease: EASE_IN_OUT });
}
