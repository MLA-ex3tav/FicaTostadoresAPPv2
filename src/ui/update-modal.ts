import { renderIcon } from "./icons";
import { animate } from "motion";
import { EASE_OUT, animateModalOut } from "./motion";
import { trapFocus } from "./focus-trap";

export interface UpdateModalOptions {
  /** Versión nueva disponible. */
  version: string;
  /** Versión instalada actualmente. */
  currentVersion: string;
  /** Notas de la release (markdown plano). */
  changelog?: string;
  /** Acción al confirmar la descarga/instalación. */
  onInstall: () => void;
  /** Acción al cerrar sin instalar. */
  onDismiss?: () => void;
}

export interface UpdateModalHandle {
  /** Muestra el progreso de descarga (downloaded/total). total=null si se desconoce. */
  setProgress: (downloaded: number, total: number | null) => void;
  /** Cierra la pantalla (animación incluida). */
  close: () => void;
}

/**
 * Modal de actualización: tarjeta compacta con la versión nueva, barra de
 * progreso durante la descarga y acciones para instalar o posponer.
 */
export function openUpdateModal(options: UpdateModalOptions): UpdateModalHandle {
  const overlay = document.createElement("div");
  overlay.className = "update-screen";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Actualización disponible");

  overlay.innerHTML = `
    <div class="update-screen__inner">
      <button title="Cerrar" class="app-close-btn update-screen__close" type="button" data-update-close aria-label="Cerrar">${renderIcon("x", { size: 18 })}</button>

      <div class="update-screen__body">
        <span class="update-screen__icon" aria-hidden="true">${renderIcon("refresh", { size: 22 })}</span>
        <div class="update-screen__text">
          <p class="update-screen__eyebrow">Actualización disponible</p>
          <h2 class="update-screen__title">Nueva versión de Fica Tostadores</h2>
          <div class="update-screen__versions" aria-label="De versión ${escapeHtml(options.currentVersion)} a ${escapeHtml(options.version)}">
            <span class="update-screen__version">v${escapeHtml(options.currentVersion)}</span>
            <span class="update-screen__version-arrow" aria-hidden="true">${renderIcon("angleRight", { size: 12 })}</span>
            <span class="update-screen__version update-screen__version--new">v${escapeHtml(options.version)}</span>
          </div>
        </div>
      </div>

      <div class="update-screen__progress" data-update-progress hidden>
        <div class="update-screen__progress-track">
          <span class="update-screen__progress-bar" data-update-bar></span>
        </div>
        <span class="update-screen__progress-pct" data-update-percent>0%</span>
      </div>

      <footer class="update-screen__footer">
        <div class="update-screen__actions" data-update-actions>
          <button class="btn btn--ghost" type="button" data-update-later>Más tarde</button>
          <button class="btn btn--primary" type="button" data-update-install>
            ${renderIcon("refresh", { size: 15 })} Descargar e instalar
          </button>
        </div>
      </footer>
    </div>
  `;

  let resolved = false;
  let downloading = false;
  let releaseTrap: (() => void) | null = null;
  const close = (): void => {
    if (resolved) return;
    resolved = true;
    document.removeEventListener("keydown", handleKeyDown);
    releaseTrap?.();
    releaseTrap = null;
    document.body.classList.remove("modal-open");
    void animateModalOut(overlay, ".update-screen__inner").then(() => {
      overlay.remove();
    });
  };

  const closeBtn = overlay.querySelector<HTMLButtonElement>("[data-update-close]");
  const laterBtn = overlay.querySelector<HTMLButtonElement>("[data-update-later]");
  const installBtn = overlay.querySelector<HTMLButtonElement>("[data-update-install]");
  const actionsEl = overlay.querySelector<HTMLElement>("[data-update-actions]");
  const progressEl = overlay.querySelector<HTMLElement>("[data-update-progress]");
  const barEl = overlay.querySelector<HTMLElement>("[data-update-bar]");
  const percentEl = overlay.querySelector<HTMLElement>("[data-update-percent]");

  closeBtn?.addEventListener("click", () => {
    close();
    options.onDismiss?.();
  });

  laterBtn?.addEventListener("click", () => {
    close();
    options.onDismiss?.();
  });

  installBtn?.addEventListener("click", () => {
    options.onInstall();
  });

  overlay.addEventListener("click", (event) => {
    if (event.target !== overlay || downloading) return;
    close();
    options.onDismiss?.();
  });

  const handleKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && !downloading) {
      event.preventDefault();
      document.removeEventListener("keydown", handleKeyDown);
      close();
      options.onDismiss?.();
    }
  };
  document.addEventListener("keydown", handleKeyDown);

  document.body.classList.add("modal-open");
  document.body.appendChild(overlay);
  releaseTrap = trapFocus(overlay);

  // Entrada: tarjeta y contenido con una animación breve.
  const reduceMotion =
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  animate(overlay, { opacity: [0, 1] }, { duration: 0.24, ease: EASE_OUT });
  const inner = overlay.querySelector<HTMLElement>(".update-screen__inner");
  if (inner) {
    animate(
      inner,
      {
        opacity: [0, 1],
        y: reduceMotion ? [0, 0] : [12, 0],
        scale: reduceMotion ? [1, 1] : [0.985, 1],
      },
      { duration: 0.4, ease: EASE_OUT },
    );
  }
  const body = overlay.querySelector<HTMLElement>(".update-screen__body");
  if (body) {
    animate(
      body,
      { opacity: [0, 1], y: reduceMotion ? [0, 0] : [8, 0] },
      { duration: 0.35, ease: EASE_OUT, delay: 0.08 },
    );
  }

  closeBtn?.focus();

  const applyProgress = (downloaded: number, total: number | null): void => {
    const pct =
      total && total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : null;

    if (progressEl) progressEl.hidden = false;
    if (barEl) {
      barEl.classList.toggle("is-indeterminate", pct === null);
      barEl.style.width = pct === null ? "" : `${pct}%`;
    }
    if (percentEl) percentEl.textContent = pct === null ? "…" : `${pct}%`;
  };

  const enterDownloading = (): void => {
    if (downloading) return;
    downloading = true;
    document.removeEventListener("keydown", handleKeyDown);
    overlay.classList.add("is-downloading");
    if (actionsEl) actionsEl.hidden = true;
    if (closeBtn) closeBtn.hidden = true;
    if (laterBtn) laterBtn.disabled = true;
    if (installBtn) installBtn.disabled = true;
  };

  return {
    setProgress(downloaded, total) {
      enterDownloading();
      applyProgress(downloaded, total);
    },
    close,
  };
}

function escapeHtml(value: string): string {
  const entities: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };
  return value.replace(/[&<>"']/g, (char) => entities[char] ?? char);
}
