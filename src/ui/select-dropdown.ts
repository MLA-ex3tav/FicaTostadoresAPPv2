/**
 * Custom Select Dropdown for Fica Tostadores APP
 * Reemplaza el menú emergente gris nativo de los <select> por un menú flotante con la estética FICA.
 */

import { transitionSelect } from "./select-motion";

let activeDropdown: {
  element: HTMLElement;
  targetSelect: HTMLSelectElement;
  cleanup: () => void;
} | null = null;

const CHECK_ICON = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>`;

export function closeSelectDropdown(): void {
  if (!activeDropdown) return;
  activeDropdown.cleanup();
  const { element, targetSelect } = activeDropdown;
  targetSelect.setAttribute("aria-expanded", "false");
  transitionSelect(element, false, () => element.remove());
  activeDropdown = null;
}

export function openSelectDropdown(select: HTMLSelectElement): void {
  if (select.disabled) return;

  if (activeDropdown?.targetSelect === select) {
    closeSelectDropdown();
    return;
  }

  closeSelectDropdown();

  const options = Array.from(select.options);
  if (options.length === 0) return;

  const menuEl = document.createElement("div");
  menuEl.className = "fica-select-dropdown";
  menuEl.style.zIndex = "99999";
  menuEl.setAttribute("role", "listbox");
  menuEl.setAttribute("aria-label", select.getAttribute("aria-label") || "Opciones");
  menuEl.setAttribute("data-focus-allow", "");

  function positionDropdown(): void {
    const rect = select.getBoundingClientRect();
    const minWidth = Math.max(rect.width, 160);
    menuEl.style.minWidth = `${Math.round(minWidth)}px`;
    const dropdownHeight = menuEl.offsetHeight;
    const padding = 8;

    let left = rect.left;
    if (left + minWidth > window.innerWidth - padding) {
      left = window.innerWidth - minWidth - padding;
    }
    if (left < padding) left = padding;

    let top = rect.bottom + 4;
    delete menuEl.dataset.above;
    // Si no cabe abajo y cabe arriba, abrir hacia arriba
    if (top + dropdownHeight > window.innerHeight - padding && rect.top > dropdownHeight + padding) {
      top = rect.top - dropdownHeight - 4;
      menuEl.dataset.above = "true";
    }

    menuEl.style.top = `${Math.round(top)}px`;
    menuEl.style.left = `${Math.round(left)}px`;
  }

  // Renderizar opciones
  menuEl.innerHTML = `
    <div class="fica-select-dropdown__list">
      ${options
        .map((opt) => {
          const isSelected = opt.value === select.value;
          const isDisabled = opt.disabled;
          return `
            <button
              type="button"
              class="fica-select-dropdown__option ${isSelected ? "is-selected" : ""} ${isDisabled ? "is-disabled" : ""}"
              data-value="${escapeAttr(opt.value)}"
              role="option"
              aria-selected="${String(isSelected)}"
              ${isDisabled ? "disabled" : ""}
            >
              <span class="fica-select-dropdown__label">${escapeHtml(opt.text)}</span>
              ${isSelected ? `<span class="fica-select-dropdown__check">${CHECK_ICON}</span>` : ""}
            </button>
          `;
        })
        .join("")}
    </div>
  `;

  function selectValue(val: string): void {
    if (select.value !== val) {
      select.value = val;
      select.dispatchEvent(new Event("input", { bubbles: true }));
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
    closeSelectDropdown();
  }

  function handleClick(e: MouseEvent): void {
    const target = e.target as HTMLElement;
    const btn = target.closest<HTMLButtonElement>(".fica-select-dropdown__option");
    if (btn && !btn.disabled) {
      const val = btn.dataset.value ?? "";
      selectValue(val);
    }
  }

  function onDocClick(e: PointerEvent): void {
    const target = e.target as Node | null;
    if (target && !menuEl.contains(target) && target !== select && !select.contains(target)) {
      closeSelectDropdown();
    }
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      closeSelectDropdown();
      select.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const currentIdx = options.findIndex((opt) => opt.value === select.value);
      let nextIdx = currentIdx;
      if (e.key === "ArrowDown") {
        nextIdx = Math.min(options.length - 1, currentIdx + 1);
      } else {
        nextIdx = Math.max(0, currentIdx - 1);
      }
      if (options[nextIdx] && !options[nextIdx].disabled) {
        selectValue(options[nextIdx].value);
      }
    }
  }

  function onWindowResize(): void {
    positionDropdown();
  }

  menuEl.addEventListener("click", handleClick);
  document.addEventListener("pointerdown", onDocClick, true);
  document.addEventListener("keydown", onKeydown, true);
  window.addEventListener("resize", onWindowResize);
  window.addEventListener("scroll", onWindowResize, true);

  document.body.appendChild(menuEl);
  positionDropdown();
  select.setAttribute("aria-expanded", "true");
  transitionSelect(menuEl, true);

  // Scroll al elemento seleccionado
  const selectedBtn = menuEl.querySelector<HTMLElement>(".fica-select-dropdown__option.is-selected");
  if (selectedBtn) {
    selectedBtn.scrollIntoView({ block: "nearest" });
  }

  activeDropdown = {
    element: menuEl,
    targetSelect: select,
    cleanup: () => {
      menuEl.removeEventListener("click", handleClick);
      document.removeEventListener("pointerdown", onDocClick, true);
      document.removeEventListener("keydown", onKeydown, true);
      window.removeEventListener("resize", onWindowResize);
      window.removeEventListener("scroll", onWindowResize, true);
    },
  };
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function escapeAttr(str: string): string {
  return str.replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/**
 * Inicializa el listener global para capturar eventos en <select>
 * e invocar el dropdown personalizado FICA.
 */
export function initSelectGlobal(): void {
  document.addEventListener("pointerdown", (e) => {
    const target = e.target as HTMLElement | null;
    const select = target?.closest<HTMLSelectElement>("select");
    if (select && !select.disabled) {
      e.preventDefault();
      e.stopPropagation();
      select.focus();
      openSelectDropdown(select);
    }
  });

  document.addEventListener("keydown", (e) => {
    const target = e.target as HTMLElement | null;
    if (!e.defaultPrevented && target instanceof HTMLSelectElement && !target.disabled) {
      if (e.key === " " || e.key === "Enter" || e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        openSelectDropdown(target);
      }
    }
  });
}
