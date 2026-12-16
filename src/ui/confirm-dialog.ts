import "./prompt-dialog.css";
import { renderIcon, type IconName } from "./icons";
import { animate } from "motion";
import { trapFocus } from "./focus-trap";

export interface ConfirmOptions {
  title: string;
  message?: string;
  /** HTML ya armado por el llamador (contenido propio, no del usuario). */
  messageHtml?: string;
  confirmText?: string;
  cancelText?: string;
  tone?: "danger" | "warning" | "info";
  icon?: IconName;
  /** "centered" conserva el layout antiguo; por defecto usa el compacto. */
  layout?: "centered" | "compact";
}

/**
 * Muestra un diálogo de confirmación personalizado de alta calidad visual.
 */
export function showConfirmDialog(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const esc = (value: string): string =>
      value.replace(/[&<>"']/g, (char) =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!,
      );
    const previousFocus = document.activeElement as HTMLElement | null;
    const overlay = document.createElement("div");
    overlay.className = options.layout === "centered" ? "confirm-dialog" : "confirm-dialog confirm-dialog--compact";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", options.title);

    const tone = options.tone ?? "danger";
    const iconName: IconName = options.icon ?? (tone === "danger" ? "close" : "information");
    const confirmText = options.confirmText ?? "Confirmar";
    const cancelText = options.cancelText ?? "Cancelar";

    overlay.innerHTML = `
      <div class="confirm-dialog__panel confirm-dialog__panel--${tone}">
        <div class="confirm-dialog__icon-wrap">
          ${renderIcon(iconName, { size: 24 })}
        </div>
        <div class="confirm-dialog__content">
          <h3 class="confirm-dialog__title">${esc(options.title)}</h3>
          ${
            options.messageHtml
              ? `<p class="confirm-dialog__message">${options.messageHtml}</p>`
              : options.message
                ? `<p class="confirm-dialog__message">${esc(options.message)}</p>`
                : ""
          }
        </div>
        <div class="confirm-dialog__actions">
          <button type="button" class="btn btn--secondary" data-confirm-cancel>${esc(cancelText)}</button>
          <button type="button" class="btn btn--${tone === "danger" ? "danger" : "primary"}" data-confirm-ok>${esc(confirmText)}</button>
        </div>
      </div>
    `;

    let resolved = false;
    let releaseTrap: (() => void) | null = null;
    const close = (result: boolean) => {
      if (resolved) return;
      resolved = true;
      document.removeEventListener("keydown", handleKeyDown);
      releaseTrap?.();
      const panel = overlay.querySelector<HTMLElement>(".confirm-dialog__panel");
      if (panel) {
        animate(
          panel,
          { opacity: 0, scale: 0.96 },
          { duration: 0.14, ease: [0.16, 1, 0.3, 1] },
        );
      }
      animate(
        overlay,
        { opacity: 0 },
        { duration: 0.14, ease: [0.16, 1, 0.3, 1] },
      );
      setTimeout(() => {
        overlay.remove();
        previousFocus?.focus();
        resolve(result);
      }, 150);
    };

    overlay.querySelector("[data-confirm-ok]")?.addEventListener("click", () => close(true));
    overlay.querySelector("[data-confirm-cancel]")?.addEventListener("click", () => close(false));

    let pressOnBackdrop = false;
    overlay.addEventListener("pointerdown", (e) => {
      pressOnBackdrop = e.target === overlay;
    });
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay && pressOnBackdrop) close(false);
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close(false);
      } else if (e.key === "Enter") {
        e.preventDefault();
        close(true);
      }
    };
    document.addEventListener("keydown", handleKeyDown);

    document.body.appendChild(overlay);
    const panel = overlay.querySelector<HTMLElement>(".confirm-dialog__panel");
    animate(
      overlay,
      { opacity: [0, 1] },
      { duration: 0.2, ease: [0.16, 1, 0.3, 1] },
    );
    if (panel) {
      animate(
        panel,
        { opacity: [0, 1], scale: [0.96, 1] },
        { duration: 0.24, ease: [0.16, 1, 0.3, 1] },
      );
    }
    requestAnimationFrame(() => {
      overlay.querySelector<HTMLButtonElement>("[data-confirm-ok]")?.focus();
    });
    releaseTrap = trapFocus(overlay);
  });
}

export interface PromptOptions {
  title: string;
  fieldLabel?: string;
  message?: string;
  placeholder?: string;
  defaultValue?: string;
  confirmText?: string;
  cancelText?: string;
  tone?: "danger" | "warning" | "info" | "primary";
  icon?: IconName;
  /** Si es false, usa un input de una línea compacto en vez del textarea. */
  multiline?: boolean;
  inputMode?: "text" | "numeric" | "decimal" | "tel" | "email";
  /** Muestra un selector de fecha (AAAA-MM-DD) en vez de texto libre. */
  date?: boolean;
}

/**
 * Muestra un diálogo modal con campo de texto estilizado (textarea) con diseño premium.
 */
export function showPromptDialog(options: PromptOptions): Promise<string | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "confirm-dialog";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", options.title);

    const tone = options.tone ?? "warning";
    const iconName: IconName = options.icon ?? (tone === "danger" ? "close" : tone === "warning" ? "alertCircle" : "information");
    const confirmText = options.confirmText ?? "Guardar";
    const cancelText = options.cancelText ?? "Cancelar";
    const placeholder = options.placeholder ?? "Escribe el detalle aquí...";
    const defaultValue = options.defaultValue ?? "";
    const multiline = options.multiline !== false && options.date !== true;
    const inputMode = options.inputMode ?? "text";
    const esFecha = options.date === true;

    const esc = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
    overlay.innerHTML = `
      <div class="confirm-dialog__panel prompt-dialog${multiline ? "" : " prompt-dialog--compact"} confirm-dialog__panel--${tone}">
        <header class="prompt-dialog__header">
          <span class="prompt-dialog__icon" aria-hidden="true">${renderIcon(iconName, { size: 18 })}</span>
          <h3 class="confirm-dialog__title">${esc(options.title)}</h3>
          <button type="button" class="app-close-btn prompt-dialog__close" data-prompt-close aria-label="Cerrar" title="Cerrar">${renderIcon("x", { size: 18 })}</button>
        </header>
        ${options.message ? `<p class="confirm-dialog__message">${esc(options.message)}</p>` : ""}
        <label class="prompt-dialog__field">
          <span>${esc(options.fieldLabel ?? "Detalle")}</span>
          ${esFecha
            ? `<input class="form-input prompt-dialog__input fica-date-input" type="text" data-datepicker readonly data-prompt-input placeholder="AAAA-MM-DD" value="${esc(defaultValue)}" />`
            : multiline
              ? `<textarea class="form-input form-textarea" data-prompt-input placeholder="${esc(placeholder)}" rows="4">${esc(defaultValue)}</textarea>`
              : `<input class="form-input prompt-dialog__input${inputMode === "numeric" || inputMode === "decimal" ? " prompt-dialog__input--numeric" : ""}" type="text" inputmode="${inputMode}" data-prompt-input placeholder="${esc(placeholder)}" value="${esc(defaultValue)}" />`}
        </label>
        <footer class="confirm-dialog__actions">
          <button type="button" class="btn btn--secondary" data-confirm-cancel>${esc(cancelText)}</button>
          <button type="button" class="btn btn--${tone === "danger" ? "danger" : "primary"}" data-confirm-ok>${esc(confirmText)}</button>
        </footer>
      </div>`;

    const input = overlay.querySelector<HTMLTextAreaElement | HTMLInputElement>("[data-prompt-input]");

    let resolved = false;
    let releaseTrap: (() => void) | null = null;
    const close = (result: string | null) => {
      if (resolved) return;
      resolved = true;
      document.removeEventListener("keydown", handleKeyDown);
      releaseTrap?.();
      const panel = overlay.querySelector<HTMLElement>(".confirm-dialog__panel");
      if (panel) {
        animate(
          panel,
          { opacity: 0, scale: 0.96 },
          { duration: 0.14, ease: [0.16, 1, 0.3, 1] },
        );
      }
      animate(
        overlay,
        { opacity: 0 },
        { duration: 0.14, ease: [0.16, 1, 0.3, 1] },
      );
      setTimeout(() => {
        overlay.remove();
        resolve(result);
      }, 150);
    };

    overlay.querySelector("[data-confirm-ok]")?.addEventListener("click", () => {
      close(input ? input.value : "");
    });
    overlay.querySelector("[data-confirm-cancel]")?.addEventListener("click", () => {
      close(null);
    });

    overlay.querySelector("[data-prompt-close]")?.addEventListener("click", () => close(null));

    let pressOnBackdrop = false;
    overlay.addEventListener("pointerdown", (e) => {
      pressOnBackdrop = e.target === overlay;
    });
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay && pressOnBackdrop) close(null);
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close(null);
      } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey || (!multiline && !esFecha))) {
        if (multiline && document.activeElement === input && e.shiftKey) {
          return;
        }
        e.preventDefault();
        close(input ? input.value : "");
      }
    };
    document.addEventListener("keydown", handleKeyDown);

    document.body.appendChild(overlay);
    const panel = overlay.querySelector<HTMLElement>(".confirm-dialog__panel");
    animate(
      overlay,
      { opacity: [0, 1] },
      { duration: 0.2, ease: [0.16, 1, 0.3, 1] },
    );
    if (panel) {
      animate(
        panel,
        { opacity: [0, 1], scale: [0.96, 1] },
        { duration: 0.24, ease: [0.16, 1, 0.3, 1] },
      );
    }
    setTimeout(() => {
      input?.focus();
      input?.select();
    }, 50);
    releaseTrap = trapFocus(overlay);
  });
}

