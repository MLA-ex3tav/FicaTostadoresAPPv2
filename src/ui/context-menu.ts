import { renderIcon, type IconName } from "./icons";
import { animate } from "motion";

export interface ContextMenuItem {
  label?: string;
  icon?: IconName;
  danger?: boolean;
  success?: boolean;
  disabled?: boolean;
  /** Si es true, la entrada se convierte en un separador (ignora el resto). */
  separator?: boolean;
  /** Submenú anidado que se abre al pasar el cursor sobre la opción. */
  children?: ContextMenuItem[];
  onClick?: () => void;
}

interface OpenMenuOptions {
  className?: string;
  x: number;
  y: number;
  items: ContextMenuItem[];
}

type MenuElement = HTMLElement & {
  __dismissCleanup?: () => void;
};

type Point = { x: number; y: number };
type Triangle = [Point, Point, Point];

interface ActiveSubmenu {
  wrap: HTMLElement;
  submenu: HTMLElement;
  close: () => void;
  isPointerInCorridor: (point: Point) => boolean;
}

const SUBMENU_CLOSE_DELAY_MS = 280;
const ROOT_LEAVE_DELAY_MS = 240;
const SUBMENU_MARGIN = 8;

let menuEl: MenuElement | null = null;
let activeSubmenu: ActiveSubmenu | null = null;

function pointInTriangle(point: Point, a: Point, b: Point, c: Point): boolean {
  const sign = (p: Point, q: Point, r: Point): number =>
    (p.x - r.x) * (q.y - r.y) - (q.x - r.x) * (p.y - r.y);
  const d1 = sign(point, a, b);
  const d2 = sign(point, b, c);
  const d3 = sign(point, c, a);
  const hasNegative = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPositive = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNegative && hasPositive);
}

function rectContains(rect: DOMRect, point: Point, margin = 0): boolean {
  return (
    point.x >= rect.left - margin &&
    point.x <= rect.right + margin &&
    point.y >= rect.top - margin &&
    point.y <= rect.bottom + margin
  );
}

/**
 * Retrae el vértice del triángulo (el punto donde salió el cursor) hacia el
 * centro. Así, el borde exacto del ítem anterior no bloquea la apertura de la
 * opción vecina; el corredor real sigue protegiendo el movimiento diagonal.
 */
function triangleWithRetractedApex(
  triangle: Triangle,
  insetPx: number,
): Triangle {
  const [apex, b, c] = triangle;
  const cx = (apex.x + b.x + c.x) / 3;
  const cy = (apex.y + b.y + c.y) / 3;
  const dx = cx - apex.x;
  const dy = cy - apex.y;
  const length = Math.hypot(dx, dy);

  if (length === 0) return triangle;

  const t = Math.min(insetPx, length) / length;

  return [
    { x: apex.x + dx * t, y: apex.y + dy * t },
    b,
    c,
  ];
}

export function closeContextMenu(): void {
  activeSubmenu?.close();
  activeSubmenu = null;
  if (!menuEl) return;
  if (typeof menuEl.__dismissCleanup === "function") {
    menuEl.__dismissCleanup();
  }
  menuEl.remove();
  menuEl = null;
}

function renderMenuItems(
  items: ContextMenuItem[],
  callbacks: Map<string, () => void>,
  prefix = "item",
): string {
  return items
    .map((item, index) => {
      if (item.separator) {
        return `<div class="context-menu__separator" role="separator"></div>`;
      }

      const itemId = `${prefix}-${index}`;
      const hasChildren = Array.isArray(item.children) && item.children.length > 0;

      if (hasChildren) {
        return `
          <div class="context-menu__item-wrap">
            <button
              type="button"
              class="context-menu__item context-menu__item--has-submenu"
              role="menuitem"
              aria-haspopup="true"
              aria-expanded="false"
              ${item.disabled ? "disabled" : ""}
            >
              ${
                item.icon
                  ? `<span class="context-menu__icon" aria-hidden="true">${renderIcon(item.icon, { size: 16 })}</span>`
                  : ""
              }
              <span class="context-menu__label">${String(item.label ?? "").replace(/</g, "&lt;")}</span>
              <span class="context-menu__arrow" aria-hidden="true">${renderIcon("angleRight", { size: 14 })}</span>
            </button>
            <div class="context-menu context-menu__submenu" role="menu">
              ${renderMenuItems(item.children!, callbacks, itemId)}
            </div>
          </div>`;
      }

      if (item.onClick) {
        callbacks.set(itemId, item.onClick);
      }

      return `
        <button
          type="button"
          class="context-menu__item${item.danger ? " context-menu__item--danger" : item.success ? " context-menu__item--success" : ""}"
          data-action-id="${itemId}"
          role="menuitem"
          ${item.disabled ? "disabled" : ""}
        >
          ${
            item.icon
              ? `<span class="context-menu__icon" aria-hidden="true">${renderIcon(item.icon, { size: 16 })}</span>`
              : ""
          }
          <span class="context-menu__label">${String(item.label ?? "").replace(/</g, "&lt;")}</span>
        </button>`;
    })
    .join("");
}

/**
 * Submenús con "safe triangle": mientras el puntero viaja desde la opción
 * hacia el submenú, se conserva abierto aunque cruce otras opciones del menú.
 */
function setupSubmenu(
  wrap: HTMLElement,
  signal: AbortSignal,
  disposers: Array<() => void>,
): void {
  const submenu = wrap.querySelector<HTMLElement>(":scope > .context-menu__submenu");
  const trigger = wrap.querySelector<HTMLButtonElement>(":scope > .context-menu__item");
  if (!submenu || !trigger) return;

  let open = false;
  let closeTimer: number | undefined;
  let safeTriangle: Triangle | null = null;
  let lastPointer: Point = { x: 0, y: 0 };

  const cancelClose = (): void => {
    if (closeTimer === undefined) return;
    window.clearTimeout(closeTimer);
    closeTimer = undefined;
  };

  const setOpen = (next: boolean): void => {
    if (open === next) return;
    open = next;
    wrap.classList.toggle("context-menu__item-wrap--open", next);
    trigger.setAttribute("aria-expanded", String(next));

    if (!next) {
      safeTriangle = null;
      cancelClose();
      if (activeSubmenu?.wrap === wrap) activeSubmenu = null;
    }
  };

  const closeSubmenu = (): void => {
    setOpen(false);
  };

  const isPointerInSafeZone = (point: Point): boolean => {
    if (rectContains(wrap.getBoundingClientRect(), point, 2)) return true;
    return isPointerInCorridor(point);
  };

  /**
   * Camino hacia el submenú: su propia caja o el triángulo. No incluye la caja
   * del ítem padre, porque al entrar a otra opción el puntero puede estar a
   * 1-2 px del borde y bloquearía la apertura de esa otra opción. El vértice
   * del triángulo se retrae unos píxeles para el mismo motivo.
   */
  const isPointerInCorridor = (point: Point): boolean => {
    if (rectContains(submenu.getBoundingClientRect(), point, 2)) return true;
    if (!safeTriangle) return false;

    const corredor = triangleWithRetractedApex(safeTriangle, 4);
    return pointInTriangle(point, corredor[0], corredor[1], corredor[2]);
  };

  const positionSubmenu = (): void => {
    submenu.style.left = "calc(100% + 4px)";
    submenu.style.right = "auto";
    submenu.style.top = "-4px";

    let rect = submenu.getBoundingClientRect();
    if (rect.right > window.innerWidth - SUBMENU_MARGIN) {
      submenu.style.left = "auto";
      submenu.style.right = "calc(100% + 4px)";
      rect = submenu.getBoundingClientRect();
    }

    if (rect.bottom > window.innerHeight - SUBMENU_MARGIN) {
      const overflow = rect.bottom - (window.innerHeight - SUBMENU_MARGIN);
      const wrapRect = wrap.getBoundingClientRect();
      let top = -4 - overflow;
      if (wrapRect.top + top < SUBMENU_MARGIN) {
        top = SUBMENU_MARGIN - wrapRect.top;
      }
      submenu.style.top = `${top}px`;
    }
  };

  const freezeSafeTriangle = (point: Point): void => {
    const rect = submenu.getBoundingClientRect();
    const baseX = submenu.style.left === "auto" ? rect.right : rect.left;
    safeTriangle = [
      point,
      { x: baseX, y: rect.top },
      { x: baseX, y: rect.bottom },
    ];
  };

  const scheduleClose = (delay = SUBMENU_CLOSE_DELAY_MS): void => {
    if (closeTimer !== undefined) return;
    closeTimer = window.setTimeout(() => {
      closeTimer = undefined;
      closeSubmenu();
    }, delay);
  };

  const openSubmenu = (): void => {
    cancelClose();
    if (open) return;

    if (activeSubmenu && activeSubmenu.wrap !== wrap) {
      // Un submenú anidado (dentro del submenú activo) puede abrirse sin
      // cerrar a su padre. Un submenú hermano solo cambia si el puntero ya
      // salió del triángulo seguro del anterior.
      const esAnidado = activeSubmenu.submenu.contains(wrap);
      if (!esAnidado) {
        if (activeSubmenu.isPointerInCorridor(lastPointer)) return;
        activeSubmenu.close();
      }
    }

    positionSubmenu();
    safeTriangle = null;
    setOpen(true);
    activeSubmenu = { wrap, submenu, close: closeSubmenu, isPointerInCorridor };
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (event.pointerType === "touch") return;
    lastPointer = { x: event.clientX, y: event.clientY };
    if (!open) return;

    if (isPointerInSafeZone(lastPointer)) {
      cancelClose();
    } else {
      scheduleClose();
    }
  };

  wrap.addEventListener(
    "pointerenter",
    (event) => {
      if (event.pointerType === "touch") return;
      lastPointer = { x: event.clientX, y: event.clientY };
      cancelClose();
      openSubmenu();
    },
    { signal },
  );

  wrap.addEventListener(
    "pointerleave",
    (event) => {
      if (event.pointerType === "touch" || !open) return;
      lastPointer = { x: event.clientX, y: event.clientY };
      freezeSafeTriangle(lastPointer);
      scheduleClose();
    },
    { signal },
  );

  submenu.addEventListener(
    "pointerenter",
    (event) => {
      if (event.pointerType === "touch") return;
      lastPointer = { x: event.clientX, y: event.clientY };
      cancelClose();
    },
    { signal },
  );

  trigger.addEventListener(
    "click",
    (event) => {
      event.stopPropagation();
      if (!open) openSubmenu();
    },
    { signal },
  );

  wrap.addEventListener("focusin", openSubmenu, { signal });
  wrap.addEventListener(
    "focusout",
    (event) => {
      const next = event.relatedTarget;
      if (next instanceof Node && wrap.contains(next)) return;
      scheduleClose(140);
    },
    { signal },
  );

  window.addEventListener("pointermove", onPointerMove, { passive: true, signal });

  disposers.push(() => {
    cancelClose();
    setOpen(false);
  });
}

/**
 * Abre un menú contextual personalizado en la posición del puntero.
 * Cierra con click fuera, Escape, resize o scroll fuera del menú.
 */
export function openContextMenu(options: OpenMenuOptions): void {
  closeContextMenu();

  const { x, y, items } = options;
  const openedAt = performance.now();
  const controller = new AbortController();
  const disposers: Array<() => void> = [];
  let rootLeaveTimer: number | undefined;
  let rootPointer: Point = { x: 0, y: 0 };

  const cancelRootLeave = (): void => {
    if (rootLeaveTimer === undefined) return;
    window.clearTimeout(rootLeaveTimer);
    rootLeaveTimer = undefined;
  };

  const el = document.createElement("div");
  el.className = `context-menu ${options.className ?? ""}`;
  el.setAttribute("role", "menu");
  el.setAttribute("aria-label", "Acciones");

  const callbacks = new Map<string, () => void>();
  el.innerHTML = renderMenuItems(items, callbacks);

  // Evita que el menú nativo del navegador/WebView2 se abra sobre el nuestro.
  el.addEventListener(
    "contextmenu",
    (event) => {
      event.preventDefault();
      event.stopPropagation();
    },
    { signal: controller.signal },
  );

  el.addEventListener(
    "click",
    (event) => {
      const btn = (event.target as HTMLElement).closest<HTMLButtonElement>(
        "[data-action-id]",
      );
      if (!btn || btn.disabled) return;

      const id = btn.dataset.actionId;
      if (!id) return;
      const action = callbacks.get(id);
      closeContextMenu();
      action?.();
    },
    { signal: controller.signal },
  );

  el.querySelectorAll<HTMLElement>(".context-menu__item-wrap").forEach((wrap) => {
    setupSubmenu(wrap, controller.signal, disposers);
  });

  el.addEventListener(
    "pointerleave",
    (event) => {
      rootPointer = { x: event.clientX, y: event.clientY };
      if (!activeSubmenu) return;
      cancelRootLeave();
      rootLeaveTimer = window.setTimeout(() => {
        rootLeaveTimer = undefined;
        if (el.matches(":hover")) return;
        // El puntero puede estar en el triángulo seguro camino al submenú:
        // en ese caso no se cierra (lo decide el propio submenú).
        if (activeSubmenu?.isPointerInCorridor(rootPointer)) return;
        activeSubmenu?.close();
      }, ROOT_LEAVE_DELAY_MS);
    },
    { signal: controller.signal },
  );

  window.addEventListener(
    "pointermove",
    (event) => {
      rootPointer = { x: event.clientX, y: event.clientY };
    },
    { passive: true, signal: controller.signal },
  );

  el.addEventListener("pointerenter", cancelRootLeave, {
    signal: controller.signal,
  });

  document.documentElement.addEventListener(
    "mouseleave",
    () => activeSubmenu?.close(),
    { signal: controller.signal },
  );

  document.body.appendChild(el);
  menuEl = el as MenuElement;

  // Registro sincrónico del cierre por clic fuera. La guarda temporal ignora
  // el pointerdown del propio gesto que abre el menú (muy común en
  // WebView2/Tauri donde el pointerdown llega DESPUÉS del contextmenu).
  const onPointerDown = (event: PointerEvent): void => {
    if (performance.now() - openedAt < 250) return;
    // El botón derecho del mismo gesto no debe cerrar el menú recién abierto.
    if (performance.now() - openedAt < 500 && event.button === 2) return;
    if (!(event.target instanceof Node) || !el.contains(event.target)) {
      closeContextMenu();
    }
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape") closeContextMenu();
  };
  const onResize = (): void => closeContextMenu();

  (el as MenuElement).__dismissCleanup = () => {
    cancelRootLeave();
    controller.abort();
    disposers.forEach((dispose) => dispose());
  };

  window.addEventListener("pointerdown", onPointerDown, { signal: controller.signal });
  window.addEventListener("keydown", onKeyDown, { signal: controller.signal });
  window.addEventListener("resize", onResize, { signal: controller.signal });

  // Posiciona dentro del viewport tras renderizar sus dimensiones.
  requestAnimationFrame(() => {
    // Si el menú ya se cerró (Escape/otro), no hacer nada.
    if (menuEl !== el) return;

    const rect = el.getBoundingClientRect();
    const margin = 8;
    let left = x;
    let top = y;

    if (left + rect.width > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - rect.width - margin);
    }
    if (top + rect.height > window.innerHeight - margin) {
      top = Math.max(margin, window.innerHeight - rect.height - margin);
    }

    el.style.left = `${Math.max(margin, left)}px`;
    el.style.top = `${Math.max(margin, top)}px`;
    animate(
      el,
      { opacity: [0, 1], scale: [0.98, 1] },
      { duration: 0.14, ease: [0.16, 1, 0.3, 1] },
    );
  });
}

/** Hook global: cierra el menú si está abierto (útil en navegación de vista). */
export function dismissContextMenu(): void {
  closeContextMenu();
}
