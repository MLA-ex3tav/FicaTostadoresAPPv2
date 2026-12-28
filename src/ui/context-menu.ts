import { renderIcon, type IconName } from "./icons";
import { animate } from "motion";
import { prefiereMenosMovimiento } from "./motion";
import { normalizeText } from "../lib/normalize-text";

export interface ContextMenuItem {
  label?: string;
  detail?: string;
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
  x: number;
  y: number;
  items: ContextMenuItem[];
  /** Sobre qué actúa el menú (cliente y folio, producto…). */
  header?: { title: string; detail?: string };
  /** Fila o botón que abrió el menú: queda marcado mientras está abierto. */
  anchor?: HTMLElement | null;
}

/** Une grupos de acciones con separadores, sin dejar líneas sobrantes. */
export function agruparMenu(...grupos: ContextMenuItem[][]): ContextMenuItem[] {
  return grupos
    .filter((grupo) => grupo.length > 0)
    .flatMap((grupo, index) => (index > 0 ? [{ separator: true }, ...grupo] : grupo));
}

function escapar(texto: string): string {
  return texto
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;");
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
/** Botón cuyo menú se acaba de cerrar con su propio clic: no debe reabrirse. */
let anclaCerrada: { el: HTMLElement; at: number } | null = null;
/** Control de cada submenú para manejarlo también con el teclado. */
const submenus = new WeakMap<HTMLElement, { open: () => void; close: () => void }>();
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
      const title = escapar(item.label ?? "");
      const detail = item.detail ? escapar(item.detail) : "";
      const label = detail
        ? `<span class="context-menu__label context-menu__label--detailed" title="${detail}">${title}<span class="context-menu__detail">${detail}</span></span>`
        : `<span class="context-menu__label">${title}</span>`;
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
              ${label}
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
          ${label}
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

  const openSubmenu = (conTeclado = false): void => {
    cancelClose();
    if (open) return;

    if (activeSubmenu && activeSubmenu.wrap !== wrap) {
      // Un submenú anidado (dentro del submenú activo) puede abrirse sin
      // cerrar a su padre. Un submenú hermano solo cambia si el puntero ya
      // salió del triángulo seguro del anterior.
      const esAnidado = activeSubmenu.submenu.contains(wrap);
      if (!esAnidado) {
        if (!conTeclado && activeSubmenu.isPointerInCorridor(lastPointer)) return;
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
      if (!open) openSubmenu(true);
    },
    { signal },
  );

  submenus.set(wrap, { open: () => openSubmenu(true), close: closeSubmenu });

  window.addEventListener("pointermove", onPointerMove, { passive: true, signal });

  disposers.push(() => {
    cancelClose();
    setOpen(false);
  });
}

/**
 * Abre un menú contextual personalizado en la posición del puntero.
 * Cierra con clic fuera, Escape, Tab, rueda del mouse, resize o al salir de la
 * ventana. Con teclado: flechas, Inicio/Fin, Enter y la inicial de la opción.
 */
export function openContextMenu(options: OpenMenuOptions): void {
  closeContextMenu();

  const { x, y, items, header } = options;
  const anchor = options.anchor ?? null;
  const openedAt = performance.now();
  const reciente = anclaCerrada;
  anclaCerrada = null;
  // Segundo clic en el mismo botón: solo cierra.
  if (reciente && reciente.el === anchor && openedAt - reciente.at < 400) return;

  const focoPrevio = document.activeElement instanceof HTMLElement ? document.activeElement : null;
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
  el.className = "context-menu";
  el.tabIndex = -1;
  el.setAttribute("role", "menu");
  el.setAttribute("aria-label", header ? `Acciones de ${header.title}` : "Acciones");

  const callbacks = new Map<string, () => void>();
  el.innerHTML = `${
    header
      ? `<div class="context-menu__header" role="presentation">
          <span class="context-menu__header-title" title="${escapar(header.title)}">${escapar(header.title)}</span>
          ${header.detail ? `<span class="context-menu__detail">${escapar(header.detail)}</span>` : ""}
        </div>`
      : ""
  }${renderMenuItems(items, callbacks)}`;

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

  // Un solo resaltado: el foco sigue al puntero, igual que con las flechas.
  el.addEventListener(
    "pointerover",
    (event) => {
      if (event.pointerType === "touch") return;
      (event.target as HTMLElement)
        .closest<HTMLButtonElement>(".context-menu__item:not(:disabled)")
        ?.focus({ preventScroll: true });
    },
    { signal: controller.signal },
  );
  el.addEventListener(
    "pointerleave",
    (event) => {
      if (event.pointerType !== "touch") el.focus({ preventScroll: true });
    },
    { signal: controller.signal },
  );

  document.body.appendChild(el);
  menuEl = el as MenuElement;
  anchor?.classList.add("is-context-open");
  if (anchor instanceof HTMLButtonElement) anchor.setAttribute("aria-expanded", "true");

  // Registro sincrónico del cierre por clic fuera. La guarda temporal ignora
  // el pointerdown del propio gesto que abre el menú (muy común en
  // WebView2/Tauri donde el pointerdown llega DESPUÉS del contextmenu).
  const onPointerDown = (event: PointerEvent): void => {
    if (performance.now() - openedAt < 250) return;
    // El botón derecho del mismo gesto no debe cerrar el menú recién abierto.
    if (performance.now() - openedAt < 500 && event.button === 2) return;
    if (!(event.target instanceof Node) || !el.contains(event.target)) {
      if (anchor instanceof HTMLButtonElement && anchor.contains(event.target as Node)) {
        anclaCerrada = { el: anchor, at: performance.now() };
      }
      closeContextMenu();
    }
  };
  // En captura: mientras el menú está abierto, el teclado es suyo y no llega
  // a la ventana de atrás (Escape no debe cerrar también el editor).
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (!["Enter", " "].includes(event.key)) event.preventDefault();
    event.stopImmediatePropagation();

    const foco = document.activeElement as HTMLElement | null;
    const enMenu = foco && el.contains(foco) ? foco : null;
    const lista = enMenu?.closest<HTMLElement>(".context-menu") ?? el;
    const wrapPadre = lista === el ? null : lista.closest<HTMLElement>(".context-menu__item-wrap");
    const opciones = [
      ...lista.querySelectorAll<HTMLButtonElement>(
        ":scope > .context-menu__item:not(:disabled), :scope > .context-menu__item-wrap > .context-menu__item:not(:disabled)",
      ),
    ];
    const actual = opciones.indexOf(enMenu as HTMLButtonElement);
    const enfocar = (index: number): void => {
      if (opciones.length === 0) return;
      if (activeSubmenu?.wrap.parentElement === lista) activeSubmenu.close();
      opciones[(index + opciones.length) % opciones.length].focus({ preventScroll: true });
    };
    const volverAlPadre = (): void => {
      if (!wrapPadre) return;
      wrapPadre.querySelector<HTMLButtonElement>(":scope > .context-menu__item")?.focus({ preventScroll: true });
      submenus.get(wrapPadre)?.close();
    };
    const abrirSubmenu = (): boolean => {
      const wrap = opciones[actual]?.closest<HTMLElement>(".context-menu__item-wrap");
      if (!wrap || wrap.parentElement !== lista) return false;
      submenus.get(wrap)?.open();
      wrap
        .querySelector<HTMLButtonElement>(":scope > .context-menu__submenu .context-menu__item:not(:disabled)")
        ?.focus({ preventScroll: true });
      return true;
    };

    switch (event.key) {
      case "ArrowDown": enfocar(actual + 1); break;
      case "ArrowUp": enfocar(actual < 0 ? -1 : actual - 1); break;
      case "Home": enfocar(0); break;
      case "End": enfocar(-1); break;
      case "ArrowRight": abrirSubmenu(); break;
      case "ArrowLeft": volverAlPadre(); break;
      case "Escape":
        if (wrapPadre) volverAlPadre();
        else closeContextMenu();
        break;
      case "Tab": closeContextMenu(); break;
      case "Enter":
      case " ":
        // Sobre una acción, el propio botón dispara su clic.
        if (actual < 0 || abrirSubmenu()) event.preventDefault();
        break;
      default: {
        if (event.key.length !== 1) break;
        const inicial = normalizeText(event.key);
        const orden = opciones.map((_, i) => (actual + 1 + i) % opciones.length);
        const destino = orden.find((i) => normalizeText(opciones[i].innerText.trim()).startsWith(inicial));
        if (destino !== undefined) enfocar(destino);
      }
    }
  };
  const onWheel = (event: WheelEvent): void => {
    if (!(event.target instanceof Node) || !el.contains(event.target)) closeContextMenu();
  };
  const onResize = (): void => closeContextMenu();

  (el as MenuElement).__dismissCleanup = () => {
    cancelRootLeave();
    controller.abort();
    disposers.forEach((dispose) => dispose());
    anchor?.classList.remove("is-context-open");
    if (anchor instanceof HTMLButtonElement) anchor.setAttribute("aria-expanded", "false");
    if (el.contains(document.activeElement)) focoPrevio?.focus({ preventScroll: true });
  };

  window.addEventListener("pointerdown", onPointerDown, { signal: controller.signal });
  window.addEventListener("keydown", onKeyDown, { capture: true, signal: controller.signal });
  window.addEventListener("resize", onResize, { signal: controller.signal });
  window.addEventListener("blur", onResize, { signal: controller.signal });
  window.addEventListener("wheel", onWheel, { passive: true, signal: controller.signal });

  // Se abre hacia el lado donde cabe; si no cabe en ninguno, se ajusta al borde.
  const margin = 8;
  const { width, height } = el.getBoundingClientRect();
  const haciaIzquierda = x + width > window.innerWidth - margin;
  // Solo sube si cabe entero: si no, «Eliminar» quedaría justo bajo el puntero.
  const haciaArriba = y + height > window.innerHeight - margin && y - height >= margin;
  const base = anchor instanceof HTMLButtonElement ? anchor.getBoundingClientRect() : null;
  const left = haciaIzquierda ? (base ? base.right : x) - width : x;
  const top = haciaArriba ? (base ? base.top - 6 : y) - height : y;
  const ajustar = (valor: number, largo: number, total: number): number =>
    Math.max(margin, Math.min(valor, total - largo - margin));

  el.style.left = `${ajustar(left, width, window.innerWidth)}px`;
  el.style.top = `${ajustar(top, height, window.innerHeight)}px`;
  el.style.transformOrigin = `${haciaArriba ? "bottom" : "top"} ${haciaIzquierda ? "right" : "left"}`;
  el.focus({ preventScroll: true });
  if (!prefiereMenosMovimiento()) {
    animate(
      el,
      { opacity: [0, 1], scale: [0.97, 1] },
      { duration: 0.14, ease: [0.22, 1, 0.36, 1] },
    );
  }
}

/** Hook global: cierra el menú si está abierto (útil en navegación de vista). */
export function dismissContextMenu(): void {
  closeContextMenu();
}
