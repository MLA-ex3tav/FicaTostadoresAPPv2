import { animate } from "motion";
import { renderIcon, type IconName } from "./icons";

function prefiereMenosMovimiento(): boolean {
  return (
    typeof window !== "undefined" &&
    (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false)
  );
}

export interface ToastAction {
  label: string;
  onClick: () => void;
  primary?: boolean;
}

export interface ToastOptions {
  title: string;
  message?: string;
  icon?: IconName;
  tone?: "success" | "error" | "info" | "warning";
  /** ms antes de autocerrar. Default 10000. */
  durationMs?: number;
  actions?: ToastAction[];
  /** Clave para agrupar avisos repetidos; por defecto usa título + tono. */
  mergeKey?: string;
  /** Al hacer clic en la notificación (fuera de botones/cerrar) ejecuta esto. */
  onClick?: () => void;
}

interface ActiveToast {
  key: string;
  count: number;
  lastAt: number;
  close: () => void;
  rearm: () => void;
  closing: boolean;
}

const activeToasts = new Map<HTMLElement, ActiveToast>();
const MERGE_WINDOW_MS = 3000;

const CONTAINER_ID = "toast-container";

const closeRegistry = new WeakMap<HTMLElement, () => void>();

/** Cierra una notificación desde su elemento (usado por el borrado con botón central). */
export function dismissToastElement(el: HTMLElement): void {
  closeRegistry.get(el)?.();
}

function ensureContainer(): HTMLElement {
  let container = document.getElementById(CONTAINER_ID);

  if (!container) {
    container = document.createElement("div");
    container.id = CONTAINER_ID;
    container.className = "toast-container";
    container.setAttribute("aria-live", "polite");
    document.body.appendChild(container);
  }

  // Solo los avisos nacidos dentro de una ventana se muestran sobre ella.
  container.classList.toggle("toast-container--ventana", Boolean(document.querySelector('[aria-modal="true"]')));
  return container;
}

function updateToastCount(toast: HTMLElement, count: number): void {
  const badge = toast.querySelector<HTMLElement>(".toast__count");
  if (!badge) return;
  badge.hidden = count <= 1;
  badge.textContent = `×${count}`;
  if (count > 1) {
    toast.classList.remove("toast--count-bump");
    void toast.offsetWidth;
    toast.classList.add("toast--count-bump");
  }
}

function updateToastMessage(toast: HTMLElement, message?: string): void {
  if (!message) return;
  const body = toast.querySelector<HTMLElement>(".toast__body");
  if (!body) return;
  let messageEl = body.querySelector<HTMLElement>(".toast__message");
  if (!messageEl) {
    messageEl = document.createElement("div");
    messageEl.className = "toast__message";
    const actions = body.querySelector(".toast__actions");
    body.insertBefore(messageEl, actions ?? null);
  }
  messageEl.textContent = message;
}

export function showToast(options: ToastOptions): () => void {
  const container = ensureContainer();
  const tone = options.tone ?? "info";
  const duration = options.durationMs ?? 10_000;
  const key = options.mergeKey ?? `${tone}:${options.title}`;
  const now = Date.now();
  const canMerge = !options.actions?.length && duration > 0;
  const existing = canMerge
    ? [...activeToasts.entries()].reverse().find(([, entry]) =>
        !entry.closing && entry.key === key && now - entry.lastAt < MERGE_WINDOW_MS,
      )
    : undefined;

  if (existing) {
    const [toast, entry] = existing;
    entry.count += 1;
    entry.lastAt = now;
    updateToastCount(toast, entry.count);
    updateToastMessage(toast, options.message);
    entry.rearm();
    return entry.close;
  }

  const toast = document.createElement("div");
  toast.className = `toast toast--${tone}`;
  toast.setAttribute("role", "status");

  const iconHtml = options.icon
    ? `<span class="toast__icon">${renderIcon(options.icon, { size: 20 })}</span>`
    : "";

  const esc = (value: string): string =>
    value.replace(/[&<>"']/g, (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!,
    );

  const actionsHtml = (options.actions ?? [])
    .map(
      (action, index) =>
        `<button type="button" class="btn btn--sm ${action.primary ? "btn--primary" : "btn--secondary"}" data-toast-action="${index}">${esc(action.label)}</button>`,
    )
    .join("");

  toast.innerHTML = `
    ${iconHtml}
    <div class="toast__body">
      <div class="toast__title-row">
        <div class="toast__title"></div>
        <span class="toast__count" hidden></span>
      </div>
      ${options.message ? `<div class="toast__message"></div>` : ""}
      ${actionsHtml ? `<div class="toast__actions">${actionsHtml}</div>` : ""}
    </div>
    <button title="Cerrar" type="button" class="app-close-btn toast__close" aria-label="Cerrar notificación">${renderIcon("x", { size: 18 })}</button>
  `;

  toast.querySelector(".toast__title")!.textContent = options.title;
  const messageEl = toast.querySelector(".toast__message");
  if (messageEl && options.message) {
    messageEl.textContent = options.message;
  }

  let closed = false;
  let paused = false;
  let timer: number | undefined;
  let entry: ActiveToast;
  const close = (): void => {
    if (closed) return;
    closed = true;
    entry.closing = true;
    if (timer) window.clearTimeout(timer);
    activeToasts.delete(toast);
    if (prefiereMenosMovimiento()) {
      toast.remove();
      return;
    }
    animate(
      toast,
      { opacity: 0, y: 12, scale: 0.96 },
      {
        duration: 0.2,
        ease: [0.4, 0, 1, 1],
        onComplete: () => toast.remove(),
      },
    );
  };
  const rearm = (): void => {
    if (timer) window.clearTimeout(timer);
    if (duration > 0 && !paused) timer = window.setTimeout(close, duration);
  };

  // Mientras el usuario lo lee o navega con el teclado, no se cierra solo.
  const pausar = (): void => {
    paused = true;
    if (timer) window.clearTimeout(timer);
  };
  const reanudar = (): void => {
    if (!paused) return;
    paused = false;
    rearm();
  };
  toast.addEventListener("mouseenter", pausar);
  toast.addEventListener("mouseleave", reanudar);
  toast.addEventListener("focusin", pausar);
  toast.addEventListener("focusout", reanudar);

  toast.querySelector(".toast__close")?.addEventListener("click", close);

  toast.querySelectorAll<HTMLButtonElement>("[data-toast-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const index = Number(btn.dataset.toastAction);
      const action = options.actions?.[index];
      action?.onClick();
      close();
    });
  });

  if (options.onClick) {
    toast.classList.add("toast--clickable");
    toast.addEventListener("click", (event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest(".toast__close") || target?.closest("[data-toast-action]")) {
        return;
      }
      options.onClick?.();
      close();
    });
  }

  entry = {
    key,
    count: 1,
    lastAt: now,
    close,
    rearm,
    closing: false,
  };
  activeToasts.set(toast, entry);
  closeRegistry.set(toast, close);
  container.appendChild(toast);
  if (!prefiereMenosMovimiento()) {
    animate(
      toast,
      { opacity: [0, 1], y: [18, 0], scale: [0.95, 1] },
      { type: "spring", stiffness: 420, damping: 30, mass: 0.85 },
    );
  }
  rearm();
  return close;
}
