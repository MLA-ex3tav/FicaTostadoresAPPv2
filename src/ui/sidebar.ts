export type ViewId =
  | "dashboard"
  | "cotizaciones"
  | "ot"
  | "clientes"
  | "productos"
  | "catalogos"
  | "soporte"
  | "ajustes";

const VIEW_IDS: ViewId[] = [
  "dashboard",
  "cotizaciones",
  "ot",
  "clientes",
  "productos",
  "catalogos",
  "soporte",
  "ajustes",
];

type NavigateHandler = (viewId: ViewId) => void;

let onViewChange: NavigateHandler = () => {};

const SIDEBAR_KEY = "fica-sidebar-collapsed";
const LAST_VIEW_KEY = "fica-last-view";

export function onNavigate(callback: NavigateHandler): void {
  onViewChange = callback;
}

import { animate } from "motion";
import { clearSelection } from "./multi-select";
import { abrirExterno } from "../lib/contact";
import { getCompanyData } from "../lib/company";

let currentView: ViewId | null = null;

function isViewId(value: string | null): value is ViewId {
  return value !== null && (VIEW_IDS as string[]).includes(value);
}

/** Última sección visitada, para reabrirla al iniciar. */
export function getLastView(): ViewId {
  try {
    const stored = localStorage.getItem(LAST_VIEW_KEY);
    return isViewId(stored) ? stored : "dashboard";
  } catch {
    return "dashboard";
  }
}

function persistLastView(viewId: ViewId): void {
  try {
    localStorage.setItem(LAST_VIEW_KEY, viewId);
  } catch {
    // almacenamiento no disponible
  }
}

function focusViewHeading(view: HTMLElement): void {
  const heading = view.querySelector<HTMLElement>(
    "h1, h2, .view__title, .view__header h2",
  );
  const target = heading ?? view;
  if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
  target.focus({ preventScroll: true });
}

export interface NavigateOptions {
  /** Mueve el foco al título de la vista (navegación por teclado). */
  focus?: boolean;
  /** Omite la confirmación de cambios sin guardar (uso interno). */
  force?: boolean;
}

let beforeNavigate:
  | ((viewId: ViewId) => boolean | Promise<boolean>)
  | null = null;
let navigationPending = false;

/** Registra una comprobación antes de cambiar de vista (p. ej. cambios sin guardar). */
export function setBeforeNavigate(
  handler: ((viewId: ViewId) => boolean | Promise<boolean>) | null,
): void {
  beforeNavigate = handler;
}

export function navigateTo(viewId: ViewId, options?: NavigateOptions): void {
  // Si ya estamos en esa sección, no se recarga: es un no-op.
  if (viewId === currentView) {
    return;
  }

  if (!options?.force && beforeNavigate) {
    if (navigationPending) return;
    navigationPending = true;
    void Promise.resolve(beforeNavigate(viewId)).then(
      (continuar) => {
        navigationPending = false;
        if (continuar) navigateTo(viewId, { ...options, force: true });
      },
      () => {
        navigationPending = false;
      },
    );
    return;
  }

  currentView = viewId;
  persistLastView(viewId);

  document.querySelectorAll<HTMLElement>(".view").forEach((view) => {
    view.classList.toggle("view--active", view.dataset.view === viewId);
  });

  document.querySelectorAll<HTMLElement>(".nav-item").forEach((item) => {
    const active = item.dataset.view === viewId;
    item.classList.toggle("nav-item--active", active);
    if (active) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  });

  const activeView = document.querySelector<HTMLElement>(
    `.view[data-view="${viewId}"]`,
  );
  if (activeView) {
    activeView.scrollTop = 0;
    document.querySelector<HTMLElement>(".content")?.scrollTo({
      top: 0,
      left: 0,
    });

    animate(
      activeView,
      { opacity: [0, 1] },
      { duration: 0.22, ease: [0.16, 1, 0.3, 1] },
    );
  }

  clearSelection();

  if (options?.focus && activeView) {
    window.requestAnimationFrame(() => focusViewHeading(activeView));
  }

  onViewChange(viewId);
}

export function setNavBadge(viewId: ViewId, count: number): void {
  const badge = document.getElementById(`nav-badge-${viewId}`);
  if (!badge) return;

  if (count > 0) {
    badge.textContent = count > 99 ? "99+" : String(count);
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }
}

export function closeMobileSidebar(): void {
  document.getElementById("app-sidebar")?.classList.remove("sidebar--open");
  document.getElementById("sidebar-overlay")?.classList.remove("sidebar-overlay--open");
}

export function openMobileSidebar(): void {
  document.getElementById("app-sidebar")?.classList.add("sidebar--open");
  document.getElementById("sidebar-overlay")?.classList.add("sidebar-overlay--open");
}

/* ── Sidebar collapse/expand ── */

function isSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === "1";
  } catch {
    return false;
  }
}

function isMobileViewport(): boolean {
  return window.matchMedia("(max-width: 768px)").matches;
}

function setSidebarCollapsed(collapsed: boolean): void {
  const sidebar = document.getElementById("app-sidebar");
  const shell = document.querySelector<HTMLElement>(".app-shell");
  if (!sidebar || !shell) return;

  const toggle = document.getElementById("sidebar-collapse-toggle");
  toggle?.setAttribute("aria-expanded", String(!collapsed));
  toggle?.setAttribute("aria-label", collapsed ? "Expandir menú" : "Contraer menú");
  toggle?.setAttribute("title", collapsed ? "Expandir menú" : "Contraer menú");

  if (collapsed) {
    sidebar.classList.add("sidebar--collapsed");
    shell.classList.add("app-shell--sidebar-collapsed");
  } else {
    sidebar.classList.remove("sidebar--collapsed");
    shell.classList.remove("app-shell--sidebar-collapsed");
  }

  try {
    localStorage.setItem(SIDEBAR_KEY, collapsed ? "1" : "0");
  } catch {
    // ignore
  }
}

function toggleSidebarCollapse(): void {
  const sidebar = document.getElementById("app-sidebar");
  if (!sidebar) return;
  const isCollapsed = sidebar.classList.contains("sidebar--collapsed");
  setSidebarCollapsed(!isCollapsed);
}

export function initSidebar(): void {
  const handleNavClick = (event: MouseEvent) => {
    const target = (event.target as HTMLElement | null)?.closest(".nav-item");
    if (!target || !(target instanceof HTMLElement)) return;

    const viewId = target.dataset.view as ViewId | undefined;
    if (viewId) {
      // event.detail === 0 indica activación por teclado (Enter/Espacio).
      navigateTo(viewId, { focus: event.detail === 0 });
      closeMobileSidebar();
    }
  };

  document.getElementById("sidebar-nav")?.addEventListener("click", handleNavClick);
  document.getElementById("bottom-nav")?.addEventListener("click", handleNavClick);

  const toggleMobileSidebar = () => {
    const sidebar = document.getElementById("app-sidebar");
    if (sidebar?.classList.contains("sidebar--open")) {
      closeMobileSidebar();
    } else {
      openMobileSidebar();
    }
  };

  document.getElementById("mobile-menu-toggle")?.addEventListener("click", toggleMobileSidebar);
  document.getElementById("bottom-nav-more-btn")?.addEventListener("click", toggleMobileSidebar);
  document.getElementById("sidebar-overlay")?.addEventListener("click", closeMobileSidebar);

  // Marca lateral: abre el sitio web de Fica Tostadores.
  const abrirSitioWeb = (): void => {
    const sitio = getCompanyData().website.trim().replace(/^https?:\/\//i, "");
    if (!sitio) return;
    void abrirExterno(`https://${sitio}`);
  };
  const brand = document.querySelector<HTMLElement>(".sidebar__brand");
  if (brand) {
    brand.setAttribute("role", "link");
    brand.setAttribute("tabindex", "0");
    brand.setAttribute("title", "Abrir sitio web de Fica Tostadores");
    brand.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        abrirSitioWeb();
      }
    });
  }
  document.querySelector<HTMLElement>(".sidebar__header")?.addEventListener("click", (event) => {
    if ((event.target as HTMLElement | null)?.closest(".sidebar__collapse-btn")) return;
    abrirSitioWeb();
  });

  // Collapse toggle (desktop)
  document.getElementById("sidebar-collapse-toggle")?.addEventListener("click", toggleSidebarCollapse);

  // Restore collapsed state from localStorage (solo en desktop)
  if (!isMobileViewport() && isSidebarCollapsed()) {
    setSidebarCollapsed(true);
  }
}
