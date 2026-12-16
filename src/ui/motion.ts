import { animate, stagger, type AnimationOptions } from "motion";

/** Si el usuario prefiere menos movimiento, se omiten las transformaciones. */
function prefiereMenosMovimiento(): boolean {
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

/** Entrada de un overlay (fade) + su panel (fade + scale). */
export function animateModalIn(overlay: Element, panelSelector?: string): void {
  animate(
    overlay,
    { opacity: [0, 1] },
    { duration: 0.2, ease: EASE_OUT },
  );
  if (!panelSelector) return;
  const panel = overlay.querySelector<HTMLElement>(panelSelector);
  if (panel) {
    animate(
      panel,
      { opacity: [0, 1], scale: prefiereMenosMovimiento() ? [1, 1] : [0.98, 1] },
      { duration: 0.24, ease: EASE_OUT },
    );
  }
}

/** Salida de un overlay + panel antes de removerlo. Devuelve promesa listo en ~150ms. */
export function animateModalOut(
  overlay: Element,
  panelSelector?: string,
): Promise<void> {
  return new Promise((resolve) => {
    if (panelSelector) {
      const panel = overlay.querySelector<HTMLElement>(panelSelector);
      if (panel) {
        animate(
          panel,
          { opacity: 0, scale: prefiereMenosMovimiento() ? 1 : 0.98 },
          { duration: 0.14, ease: EASE_OUT },
        );
      }
    }
    animate(
      overlay,
      { opacity: 0 },
      { duration: 0.14, ease: EASE_OUT },
    );
    window.setTimeout(resolve, 150);
  });
}