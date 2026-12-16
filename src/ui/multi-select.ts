import { showConfirmDialog } from "./confirm-dialog";
import { showToast } from "./toast";
import { animate } from "motion";

/**
 * Muestra un único toast de resumen para una acción masiva, con plural
 * correcto según la cantidad.
 */
export function toastResumenBulk(
  nombreSingular: string,
  nombrePlural: string,
  verboSingular: string,
  verboPlural: string,
  results: boolean[],
): void {
  const total = results.length;
  const ok = results.filter(Boolean).length;
  if (total === 0) return;

  const nombre = total === 1 ? nombreSingular : nombrePlural;
  const verbo = ok === 1 ? verboSingular : verboPlural;

  showToast({
    title:
      ok === total ? "Acción completada" : ok > 0 ? "Acción parcial" : "Acción fallida",
    message: `${ok} de ${total} ${nombre} ${verbo} con éxito.`,
    tone: ok === total ? "success" : ok > 0 ? "warning" : "error",
  });
}

/**
 * Selección múltiple tipo Windows: al arrastrar con el botón izquierdo sobre
 * espacio vacío se dibuja una marquesina que selecciona las filas que toca.
 * Muestra una barra con "Borrar" (con una sola confirmación) y permite borrar
 * con la tecla Supr. Escape o clic en espacio vacío deselecciona.
 */

const INTERACTIVE_SELECTOR =
  "button, a, input, textarea, select, [contenteditable='true'], .ms-toolbar";

const rowHandlers = new WeakMap<HTMLElement, () => void>();
const rows = new Set<HTMLElement>();
const selected = new Set<HTMLElement>();

export interface BulkAction {
  label: string;
  primary?: boolean;
  danger?: boolean;
  onClick: (rows: HTMLElement[]) => void;
}

const bulkByView = new Map<string, BulkAction[]>();

let initialized = false;
let marqueeEl: HTMLElement | null = null;
let toolbarEl: HTMLElement | null = null;
let active = false;
let moved = false;
let startX = 0;
let startY = 0;
/** Fila ancla para selección con Shift (estilo Windows). */
let anchorRow: HTMLElement | null = null;

/* ── Auto-scroll de la marquesina ── */

/** Distancia (px) al borde del contenedor que dispara el scroll. */
const SCROLL_EDGE = 6;
/** Paso máximo de scroll por frame (px). */
const SCROLL_MAX_STEP = 30;

let scrollContainer: HTMLElement | null = null;
let scrollFrame: number | null = null;
let scrollClientX = 0;
let scrollClientY = 0;
/** Punto inicial de la marquesina en coordenadas del documento (con scroll). */
let docStartX = 0;
let docStartY = 0;
let observer: MutationObserver | null = null;

/** Acciones masivas de una vista (p. ej. "Aprobar todas" en cotizaciones). */
export function setBulkActions(viewId: string, actions: BulkAction[]): void {
  bulkByView.set(viewId, actions);
}

/** ¿Está activa la vista indicada? (para registrar sus acciones masivas). */
export function isViewActive(viewId: string): boolean {
  const el = document.querySelector<HTMLElement>(`.view[data-view="${viewId}"]`);
  return Boolean(el?.classList.contains("view--active"));
}

function activeViewBulkActions(): BulkAction[] {
  const active = document.querySelector<HTMLElement>(".view--active");
  const viewId = active?.dataset.view;
  return viewId ? (bulkByView.get(viewId) ?? []) : [];
}

function rowFromEl(el: HTMLElement | null): HTMLElement | null {
  if (!el) return null;
  const row = el.closest<HTMLElement>("tr[data-id], tr[data-cliente-key]");
  return row && rows.has(row) ? row : null;
}

/** Registra una fila como seleccionable; `onDelete` borra SIN confirmar. */
export function attachSelectableRow(row: HTMLElement, onDelete: () => void): void {
  rowHandlers.set(row, onDelete);
  rows.add(row);
}

/** Deselecciona todo y oculta la barra de acciones (usado al cambiar de vista). */
export function clearSelection(): void {
  selected.forEach((row) => row.classList.remove("ms-row--selected"));
  selected.clear();
  anchorRow = null;
  hideToolbar(true);
  pruneStaleRows();
}

/**
 * Elimina del registro las filas que ya no están en el documento (re-render).
 * Sin esto, cada re-render acumula filas desconectadas en memoria.
 */
export function pruneStaleRows(): void {
  for (const row of [...rows]) {
    if (!row.isConnected) {
      rows.delete(row);
      rowHandlers.delete(row);
      selected.delete(row);
    }
  }
  if (anchorRow && !anchorRow.isConnected) anchorRow = null;
  if (selected.size === 0) {
    hideToolbar(true);
    return;
  }
  // La tabla pudo re-renderizarse: mantener el contador al día sin recrear la
  // barra (recrearla en un pointerdown impediría pulsar sus botones).
  const count = toolbarEl?.querySelector<HTMLElement>(".ms-toolbar__count");
  if (count) {
    count.textContent = `${selected.size} seleccionado${selected.size === 1 ? "" : "s"}`;
    if (!prefiereMenosMovimiento()) {
      animate(count, { scale: [0.92, 1] }, { type: "spring", stiffness: 520, damping: 24 });
    }
  }
}

/** Filas actualmente seleccionadas (para menús contextuales masivos). */
export function getSelectedRows(): HTMLElement[] {
  return [...selected];
}

function prefiereMenosMovimiento(): boolean {
  return (
    typeof window !== "undefined" &&
    (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false)
  );
}

function hideToolbar(animated = false): void {
  const el = toolbarEl;
  toolbarEl = null;
  if (!el) return;

  if (!animated || prefiereMenosMovimiento()) {
    el.remove();
    return;
  }

  animate(
    el,
    { opacity: 0, transform: "translate(-50%, 10px) scale(0.98)" },
    {
      duration: 0.16,
      ease: [0.4, 0, 1, 1],
      onComplete: () => el.remove(),
    },
  );
}

function renderToolbar(): void {
  hideToolbar();
  if (selected.size === 0) return;

  const count = selected.size;
  const actions = activeViewBulkActions();

  const bulkButtons = actions
    .map((action, index) => {
      const cls = action.primary
        ? "ms-btn ms-btn--primary"
        : action.danger
          ? "ms-btn ms-btn--danger"
          : "ms-btn ms-btn--secondary";
      return `<button type="button" class="${cls}" data-ms-bulk="${index}">${action.label}</button>`;
    })
    .join("");

  toolbarEl = document.createElement("div");
  toolbarEl.className = "ms-toolbar";
  toolbarEl.innerHTML = `
    <span class="ms-toolbar__count">${count} seleccionado${count === 1 ? "" : "s"}</span>
    ${bulkButtons}
    <button type="button" class="ms-btn ms-btn--borrar" data-ms-borrar>Borrar</button>
    <button type="button" class="ms-btn ms-btn--cancelar" data-ms-cancelar>Cancelar</button>
  `;
  document.body.appendChild(toolbarEl);

  toolbarEl
    .querySelectorAll<HTMLButtonElement>("[data-ms-bulk]")
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        const index = Number(btn.dataset.msBulk);
        const action = actions[index];
        if (!action) return;
        const rows = [...selected];
        clearSelection();
        action.onClick(rows);
      });
    });

  toolbarEl
    .querySelector<HTMLButtonElement>("[data-ms-borrar]")
    ?.addEventListener("click", () => void borrarSeleccionados());
  toolbarEl
    .querySelector<HTMLButtonElement>("[data-ms-cancelar]")
    ?.addEventListener("click", clearSelection);

  if (prefiereMenosMovimiento()) {
    toolbarEl.style.opacity = "1";
  } else {
    animate(
      toolbarEl,
      { opacity: [0, 1], transform: ["translate(-50%, 14px) scale(0.96)", "translate(-50%, 0) scale(1)"] },
      { type: "spring", stiffness: 440, damping: 32, mass: 0.85 },
    );
  }
}

/** Borra los seleccionados con una sola confirmación. */
export async function borrarSeleccionados(): Promise<void> {
  const targets = [...selected];
  if (targets.length === 0) return;

  const ok = await showConfirmDialog({
    title: `¿Borrar ${targets.length} elemento${targets.length === 1 ? "" : "s"}?`,
    message: "Esta acción no se puede deshacer.",
    confirmText: "Sí, eliminar",
    cancelText: "Cancelar",
    tone: "danger",
  });
  if (!ok) return;

  const handlers: Array<() => void> = [];
  for (const row of targets) {
    const handler = rowHandlers.get(row);
    if (handler) handlers.push(handler);
  }

  clearSelection();
  for (const handler of handlers) {
    void handler();
  }
}

/** Contenedor desplazable de las vistas (donde vive la tabla). */
function findScrollContainer(): HTMLElement | null {
  return document.querySelector<HTMLElement>(".content");
}

/**
 * Recalcula la selección según la marquesina. El rect se evalúa en coordenadas
 * del DOCUMENTO (contenido desplazable): así, al hacer auto-scroll, el rango se
 * expande y las filas ya tocadas arriba siguen seleccionadas aunque se salgan
 * de la pantalla.
 */
function updateMarqueeSelection(): void {
  if (!active || !marqueeEl) return;

  const el = scrollContainer;
  const scrollTop = el?.scrollTop ?? 0;
  const scrollLeft = el?.scrollLeft ?? 0;

  // Rect de la marquesina en espacio del documento.
  const curDocX = scrollClientX + scrollLeft;
  const curDocY = scrollClientY + scrollTop;
  const docLeft = Math.min(docStartX, curDocX);
  const docTop = Math.min(docStartY, curDocY);
  const docRight = Math.max(docStartX, curDocX);
  const docBottom = Math.max(docStartY, curDocY);

  selected.forEach((row) => row.classList.remove("ms-row--selected"));
  selected.clear();

  // Descarta filas de renders anteriores que ya no están en el documento.
  const stale: HTMLElement[] = [];
  for (const row of rows) {
    if (!row.isConnected) stale.push(row);
  }
  stale.forEach((row) => {
    rows.delete(row);
    rowHandlers.delete(row);
  });

  for (const row of rows) {
    const r = row.getBoundingClientRect();
    const rowLeft = r.left + scrollLeft;
    const rowTop = r.top + scrollTop;
    const rowRight = r.right + scrollLeft;
    const rowBottom = r.bottom + scrollTop;

    if (
      rowLeft < docRight &&
      rowRight > docLeft &&
      rowTop < docBottom &&
      rowBottom > docTop
    ) {
      row.classList.add("ms-row--selected");
      selected.add(row);
    }
  }
}

/**
 * Dibuja la marquesina visual en coordenadas del viewport. El techo se ancla al
 * punto inicial y se bloquea en 0: si el contenido baja, la caja queda pegada
 * arriba y solo el fondo sigue al mouse (estilo explorador de Windows).
 */
function updateMarqueeVisual(): void {
  if (!active || !marqueeEl) return;

  const el = scrollContainer;
  const scrollTop = el?.scrollTop ?? 0;
  const scrollLeft = el?.scrollLeft ?? 0;

  // Ancla del punto inicial en el viewport (con clamp en 0).
  const anchorX = Math.max(0, docStartX - scrollLeft);
  const anchorY = Math.max(0, docStartY - scrollTop);
  const pointerX = Math.max(0, scrollClientX);
  const pointerY = Math.max(0, scrollClientY);

  const left = Math.min(anchorX, pointerX);
  const top = Math.min(anchorY, pointerY);
  const right = Math.max(anchorX, pointerX);
  const bottom = Math.max(anchorY, pointerY);

  marqueeEl.style.left = `${left}px`;
  marqueeEl.style.top = `${top}px`;
  marqueeEl.style.width = `${right - left}px`;
  marqueeEl.style.height = `${bottom - top}px`;
}

function stopAutoScroll(): void {
  if (scrollFrame !== null) {
    cancelAnimationFrame(scrollFrame);
    scrollFrame = null;
  }
}

/**
 * Si el puntero está cerca del borde superior/inferior del contenedor, arranca
 * un loop de requestAnimationFrame que desplaza el contenido y vuelve a
 * calcular la selección (la marquesina es `position: fixed`, así que se queda
 * anclada al viewport mientras el contenido se mueve bajo ella).
 */
function updateAutoScroll(): void {
  const el = scrollContainer;
  if (!el || !moved) {
    stopAutoScroll();
    return;
  }

  const rect = el.getBoundingClientRect();
  let direction = 0;
  if (scrollClientY < rect.top + SCROLL_EDGE) direction = -1;
  else if (scrollClientY > rect.bottom - SCROLL_EDGE) direction = 1;

  if (direction === 0) {
    stopAutoScroll();
    return;
  }
  if (scrollFrame !== null) return;

  scrollFrame = requestAnimationFrame(() => {
    const tick = () => {
      if (!active || !moved || !el.isConnected) {
        scrollFrame = null;
        return;
      }

      const currentRect = el.getBoundingClientRect();
      let dir = 0;
      if (scrollClientY < currentRect.top + SCROLL_EDGE) dir = -1;
      else if (scrollClientY > currentRect.bottom - SCROLL_EDGE) dir = 1;

      if (dir === 0) {
        scrollFrame = null;
        return;
      }

      const distance =
        dir > 0
          ? scrollClientY - (currentRect.bottom - SCROLL_EDGE)
          : currentRect.top + SCROLL_EDGE - scrollClientY;
      const speed = Math.min(1, Math.max(0.2, distance / (SCROLL_EDGE * 2)));
      el.scrollTop += dir * SCROLL_MAX_STEP * speed;

      updateMarqueeVisual();
      updateMarqueeSelection();
      scrollFrame = requestAnimationFrame(tick);
    };
    tick();
  });
}

/** Filas registradas entre dos filas (mismo padre), en orden del DOM. */
function rowsBetween(a: HTMLElement, b: HTMLElement): HTMLElement[] {
  const parent = a.parentElement;
  // Si el ancla quedó en otra tabla/vista, no se mezclan filas ajenas.
  if (!parent || parent !== b.parentElement) return [b];

  const children = Array.from(parent.children) as HTMLElement[];
  const start = Math.min(children.indexOf(a), children.indexOf(b));
  const end = Math.max(children.indexOf(a), children.indexOf(b));
  const out: HTMLElement[] = [];
  for (let i = start; i <= end; i++) {
    const el = children[i];
    if (rows.has(el)) out.push(el);
  }
  return out;
}

/** Reemplaza la selección por el conjunto dado. */
function setSelection(list: HTMLElement[]): void {
  selected.forEach((row) => row.classList.remove("ms-row--selected"));
  selected.clear();
  for (const row of list) {
    row.classList.add("ms-row--selected");
    selected.add(row);
  }
  if (selected.size > 0) renderToolbar();
  else hideToolbar();
}

/** Alterna (Ctrl+clic) la selección de una fila. */
function toggleRow(row: HTMLElement): void {
  if (selected.has(row)) {
    selected.delete(row);
    row.classList.remove("ms-row--selected");
  } else {
    selected.add(row);
    row.classList.add("ms-row--selected");
  }
  if (selected.size > 0) renderToolbar();
  else hideToolbar();
}

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return;
  const target = event.target as HTMLElement | null;
  if (!target || target.closest('[role="dialog"], [aria-modal="true"]')) return;

  pruneStaleRows();

  // Los controles de la fila (botones, campos, la propia barra) deben funcionar
  // aunque haya una selección activa o se mantenga Ctrl/Shift.
  if (target.closest(INTERACTIVE_SELECTOR)) return;

  const row = rowFromEl(target);
  if (row) {
    const parent = row.parentElement;

    // Shift+clic: selecciona el rango desde la fila ancla.
    if (event.shiftKey && anchorRow && parent && parent === anchorRow.parentElement) {
      event.preventDefault();
      setSelection(rowsBetween(anchorRow, row));
      return;
    }

    // Ctrl+clic: alterna la fila individual.
    if (event.ctrlKey) {
      event.preventDefault();
      toggleRow(row);
      anchorRow = row;
      return;
    }

    if (selected.size > 0) clearSelection();
    anchorRow = row;
    return;
  }

  // La marquesina solo nace dentro del contenido de la app; así no se inicia
  // desde la barra lateral, la cabecera o los controles superiores.
  if (!target.closest(".content")) {
    if (selected.size > 0) clearSelection();
    return;
  }

  // Espacio vacío: inicia la marquesina y limpia la selección.
  event.preventDefault();
  if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
    document.activeElement.blur();
  }
  document.body.classList.add("ms-selecting");
  active = true;
  moved = false;
  startX = event.clientX;
  startY = event.clientY;
  anchorRow = null;
  clearSelection();

  scrollContainer = findScrollContainer();
  scrollClientX = event.clientX;
  scrollClientY = event.clientY;
  docStartX = event.clientX + (scrollContainer?.scrollLeft ?? 0);
  docStartY = event.clientY + (scrollContainer?.scrollTop ?? 0);
  stopAutoScroll();

  marqueeEl = document.createElement("div");
  marqueeEl.className = "ms-marquee";
  document.body.appendChild(marqueeEl);
  updateMarqueeVisual();
}

function onPointerMove(event: PointerEvent): void {
  if (!active || !marqueeEl) return;

  // Si el botón se soltó fuera de la ventana, finalizar en vez de dejar la
  // marquesina pegada siguiendo el cursor.
  if (event.buttons === 0) {
    onPointerUp();
    return;
  }

  const dx = event.clientX - startX;
  const dy = event.clientY - startY;
  if (!moved && Math.abs(dx) < 5 && Math.abs(dy) < 5) return;
  moved = true;

  scrollClientX = event.clientX;
  scrollClientY = event.clientY;
  updateMarqueeVisual();
  updateAutoScroll();
  updateMarqueeSelection();
}

function onPointerUp(): void {
  if (!active) return;
  active = false;
  document.body.classList.remove("ms-selecting");
  stopAutoScroll();

  marqueeEl?.remove();
  marqueeEl = null;

  if (!moved) {
    clearSelection();
    return;
  }

  if (selected.size > 0) {
    renderToolbar();
  }
}

function onKeyDown(event: KeyboardEvent): void {
  const target = event.target as HTMLElement | null;
  if (target?.closest("input, textarea, select, [contenteditable='true']")) return;

  if (event.key === "Escape") {
    clearSelection();
    return;
  }

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
    const visibleRows = Array.from(rows).filter((row) => row.isConnected && row.offsetParent !== null);
    if (visibleRows.length > 0) {
      event.preventDefault();
      if (selected.size === visibleRows.length) {
        clearSelection();
      } else {
        setSelection(visibleRows);
      }
    }
    return;
  }

  if ((event.key === "Delete" || event.key === "Backspace") && selected.size > 0) {
    event.preventDefault();
    void borrarSeleccionados();
  }
}

export function initMultiSelect(): void {
  if (initialized) return;
  initialized = true;

  document.addEventListener("pointerdown", onPointerDown);
  document.addEventListener("pointermove", onPointerMove);
  document.addEventListener("pointerup", onPointerUp);
  document.addEventListener("pointercancel", onPointerUp);
  document.addEventListener("keydown", onKeyDown);

  // Si la tabla se vuelve a pintar (refresco, filtro, cambio de página), las
  // filas seleccionadas quedan desconectadas: se podan y la barra se actualiza
  // o desaparece en vez de quedar con un contador fantasma.
  const content = document.querySelector<HTMLElement>(".content");
  if (content && typeof MutationObserver !== "undefined") {
    observer?.disconnect();
    observer = new MutationObserver(() => {
      if (selected.size > 0) pruneStaleRows();
    });
    observer.observe(content, { childList: true, subtree: true });
  }
}
