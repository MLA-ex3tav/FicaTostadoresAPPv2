import "./operador-select-modal.css";
import { renderIcon } from "./icons";
import { animateModalIn, animateModalOut } from "./motion";
import { trapFocus } from "./focus-trap";
import { crearOperador, fetchOperadores, type OperadorPublico } from "../lib/web-api";
import {
  getOperadorSesion,
  seleccionarOperador,
  subscribeOperador,
} from "../lib/operador";

/**
 * Selección del perfil de operador en APPv2 (tipo "perfiles de Netflix"):
 * eliges un perfil de la cuadrícula y queda guardado; para cambiar se entra a
 * Ajustes. No hay PIN.
 */

export function initials(nombre: string): string {
  const parts = nombre.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts[0][0] + (parts[1]?.[0] ?? "")).toUpperCase();
}

export const PROFILE_COLORS = [
  { value: "#E8873A", name: "Naranja" },
  { value: "#3B82F6", name: "Azul" },
  { value: "#10B981", name: "Verde" },
  { value: "#EF4444", name: "Rojo" },
  { value: "#8B5CF6", name: "Violeta" },
  { value: "#F59E0B", name: "Ámbar" },
  { value: "#EC4899", name: "Rosa" },
  { value: "#14B8A6", name: "Turquesa" },
];

export function openOperadorModal(options?: { blocking?: boolean }): Promise<boolean> {
  const blocking = options?.blocking ?? false;

  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    const previousFocus = document.activeElement as HTMLElement | null;
    const currentId = getOperadorSesion()?.id;
    overlay.className = "confirm-dialog operador-modal";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "operador-modal-title");
    overlay.setAttribute("aria-describedby", "operador-modal-description");
    overlay.tabIndex = -1;

    overlay.innerHTML = `
      <div class="operador-modal__panel">
        <header class="operador-modal__header">
          <span class="operador-modal__eyebrow">${renderIcon("users", { size: 16 })} Perfiles de revisión</span>
          ${blocking ? "" : `<button type="button" class="operador-modal__close" data-cancel aria-label="Cerrar selector de perfiles">${renderIcon("x", { size: 20 })}</button>`}
          <h2 id="operador-modal-title" class="operador-modal__title">¿Quién está revisando?</h2>
          <p id="operador-modal-description" class="operador-modal__description">Elige tu perfil para continuar.</p>
        </header>
        <div class="operador-modal__body">
          <div class="operador-modal__profiles" data-perfiles aria-label="Perfiles disponibles"></div>
          <form class="operador-modal__create" data-create hidden>
            <div class="operador-modal__form-fields">
              <span class="operador-modal__avatar operador-modal__preview" data-preview aria-hidden="true">?</span>
              <div class="operador-modal__fields">
                <label class="operador-modal__label" for="operador-name">Nombre del perfil</label>
                <input class="operador-modal__input" id="operador-name" name="nombre" placeholder="Tu nombre" maxlength="80" required autocomplete="off">
                <fieldset class="operador-modal__colors"><legend>Color del perfil</legend>
                  ${PROFILE_COLORS.map(({ value, name }, i) => `<label class="operador-modal__swatch" style="--swatch-color:${value}" title="${name}"><input type="radio" name="color" value="${value}" aria-label="${name}" ${i === 0 ? "checked" : ""}><span></span></label>`).join("")}
                </fieldset>
              </div>
            </div>
            <div class="operador-modal__form-actions">
              <button class="operador-modal__save" type="submit">Crear perfil</button>
              <button class="operador-modal__cancel" type="button" data-back>Volver</button>
            </div>
          </form>
          <p class="operador-modal__status" data-status role="status" aria-live="polite"></p>
          <p class="operador-modal__error" data-error role="alert" hidden></p>
          <button type="button" class="operador-modal__retry" data-retry hidden>${renderIcon("refresh", { size: 16 })} Volver a cargar</button>
        </div>
        <footer class="operador-modal__footer">
          ${blocking ? "" : `<button type="button" class="operador-modal__cancel" data-cancel>Cancelar</button>`}
          <p>Tu perfil se guarda en este dispositivo. Puedes cambiarlo desde Ajustes.</p>
        </footer>
      </div>
    `;

    const listEl = overlay.querySelector<HTMLElement>("[data-perfiles]")!;
    const errorEl = overlay.querySelector<HTMLElement>("[data-error]")!;
    const statusEl = overlay.querySelector<HTMLElement>("[data-status]")!;
    const retryEl = overlay.querySelector<HTMLButtonElement>("[data-retry]")!;
    const form = overlay.querySelector<HTMLFormElement>("[data-create]")!;
    const nameInput = form.querySelector<HTMLInputElement>("[name=nombre]")!;
    const preview = form.querySelector<HTMLElement>("[data-preview]")!;
    const titleEl = overlay.querySelector<HTMLElement>(".operador-modal__title")!;
    const descriptionEl = overlay.querySelector<HTMLElement>(".operador-modal__description")!;
    const footer = overlay.querySelector<HTMLElement>(".operador-modal__footer")!;

    let resolved = false;
    let releaseTrap: () => void = () => {};
    let selecting = false;
    let creating = false;
    let profiles: OperadorPublico[] = [];

    const setBusy = (busy: boolean) => {
      overlay.querySelectorAll<HTMLButtonElement | HTMLInputElement>("button, input").forEach((el) => (el.disabled = busy));
    };

    const showError = (message = "") => {
      errorEl.textContent = message;
      errorEl.hidden = !message;
    };

    const close = (result: boolean) => {
      if (resolved) return;
      resolved = true;
      releaseTrap();
      void animateModalOut(overlay, ".operador-modal__panel").then(() => {
        overlay.remove();
        if (previousFocus?.isConnected) previousFocus.focus();
        resolve(result);
      });
    };

    const showCreate = () => {
      showError();
      statusEl.textContent = "";
      retryEl.hidden = true;
      listEl.hidden = true;
      footer.hidden = true;
      form.hidden = false;
      form.reset();
      nameInput.setCustomValidity("");
      preview.textContent = "?";
      preview.style.setProperty("--profile-color", PROFILE_COLORS[0].value);
      titleEl.textContent = "Agregar perfil";
      descriptionEl.textContent = "Un nombre y un color para reconocer tus revisiones.";
      nameInput.focus();
    };

    const showProfiles = () => {
      form.hidden = true;
      listEl.hidden = false;
      footer.hidden = false;
      showError();
      statusEl.textContent = "";
      titleEl.textContent = "¿Quién está revisando?";
      descriptionEl.textContent = "Elige tu perfil para continuar.";
      renderPerfiles(profiles);
      retryEl.hidden = profiles.length > 0;
      listEl.querySelector<HTMLButtonElement>("[data-add]")?.focus();
    };

    const appendAddButton = () => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "operador-modal__profile operador-modal__add";
      button.dataset.add = "";
      button.innerHTML = `<span class="operador-modal__avatar operador-modal__avatar--add" aria-hidden="true">${renderIcon("add", { size: 48 })}</span><span class="operador-modal__name">Agregar perfil</span>`;
      button.addEventListener("click", showCreate);
      listEl.appendChild(button);
    };

    const renderPerfiles = (perfiles: OperadorPublico[]) => {
      listEl.replaceChildren();
      perfiles.forEach((op) => {
        const btn = document.createElement("button");
        const isCurrent = op.id === currentId;
        btn.type = "button";
        btn.className = "operador-modal__profile";
        btn.dataset.op = op.id;
        btn.setAttribute("aria-label", `${op.nombre}${isCurrent ? ", perfil actual" : ", usar este perfil"}`);
        if (isCurrent) btn.setAttribute("aria-current", "true");
        if (CSS.supports("color", op.color)) btn.style.setProperty("--profile-color", op.color);
        btn.innerHTML = `
          <span class="operador-modal__avatar" aria-hidden="true"></span>
          <span class="operador-modal__name"></span>
          ${isCurrent ? `<span class="operador-modal__profile-action">Perfil actual</span>` : ""}`;
        btn.querySelector(".operador-modal__avatar")!.textContent = initials(op.nombre);
        btn.querySelector(".operador-modal__name")!.textContent = op.nombre;
        btn.addEventListener("click", () => void elegir(op.id, btn));
        listEl.appendChild(btn);
      });
      appendAddButton();
      statusEl.textContent = "";
    };

    const elegir = async (id: string, button: HTMLButtonElement) => {
      if (selecting || creating || resolved) return;
      selecting = true;
      showError();
      button.classList.add("is-selecting");
      listEl.setAttribute("aria-busy", "true");
      statusEl.textContent = `Entrando con ${button.querySelector(".operador-modal__name")!.textContent}…`;
      setBusy(true);
      overlay.focus();
      try {
        const result = await seleccionarOperador(id);
        if (result.ok) {
          close(true);
          return;
        }
        showError(result.error ?? "No se pudo seleccionar el perfil. Inténtalo de nuevo.");
      } catch {
        showError("No se pudo seleccionar el perfil. Revisa tu conexión e inténtalo de nuevo.");
      } finally {
        selecting = false;
        if (!resolved) {
          button.classList.remove("is-selecting");
          listEl.setAttribute("aria-busy", "false");
          statusEl.textContent = "";
          setBusy(false);
          button.focus();
        }
      }
    };

    form.addEventListener("input", () => {
      nameInput.setCustomValidity("");
      preview.textContent = initials(nameInput.value);
      preview.style.setProperty("--profile-color", form.querySelector<HTMLInputElement>("[name=color]:checked")!.value);
    });
    form.querySelector("[data-back]")!.addEventListener("click", showProfiles);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (creating || selecting || resolved) return;
      const nombre = nameInput.value.trim();
      if (!nombre) {
        nameInput.setCustomValidity("Escribe un nombre para el perfil.");
        nameInput.reportValidity();
        return;
      }
      creating = true;
      showError();
      statusEl.textContent = "Creando perfil…";
      setBusy(true);
      form.setAttribute("aria-busy", "true");
      overlay.focus();
      let createdId: string | undefined;
      try {
        const result = await crearOperador({ nombre, color: form.querySelector<HTMLInputElement>("[name=color]:checked")!.value });
        if (!result.ok || !result.data) {
          showError(result.error ?? "No se pudo crear el perfil. Inténtalo de nuevo.");
          statusEl.textContent = "";
          return;
        }
        const profile = result.data.operador;
        profiles = [...profiles.filter((op) => op.id !== profile.id), profile];
        createdId = profile.id;
        showProfiles();
        statusEl.textContent = `Perfil de ${profile.nombre} creado. Selecciónalo para entrar.`;
      } catch {
        statusEl.textContent = "";
        showError("No se pudo crear el perfil. Revisa tu conexión e inténtalo de nuevo.");
      } finally {
        creating = false;
        setBusy(false);
        form.setAttribute("aria-busy", "false");
        if (createdId) {
          Array.from(listEl.querySelectorAll<HTMLButtonElement>("[data-op]")).find((button) => button.dataset.op === createdId)?.focus();
        } else nameInput.focus();
      }
    });

    overlay.querySelectorAll("[data-cancel]").forEach((button) => {
      button.addEventListener("click", () => { if (!selecting && !creating) close(false); });
    });
    overlay.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        if (!selecting && !creating) {
          if (!form.hidden) showProfiles();
          else if (!blocking) close(false);
        }
      }
      if (event.key !== "Tab") return;
      const buttons = Array.from(overlay.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)"))
        .filter((element) => element.getClientRects().length > 0 && (!(element instanceof HTMLInputElement) || element.type !== "radio" || element.checked));
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      if (!first) { event.preventDefault(); overlay.focus(); return; }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === overlay)) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === overlay)) {
        event.preventDefault(); first.focus();
      }
    });

    document.body.appendChild(overlay);
    overlay.focus();
    releaseTrap = trapFocus(overlay);
    animateModalIn(overlay, ".operador-modal__panel");

    const loadProfiles = async () => {
      showError();
      retryEl.hidden = true;
      listEl.setAttribute("aria-busy", "true");
      statusEl.textContent = "Cargando perfiles…";
      listEl.innerHTML = Array.from({ length: 3 }, () => `<div class="operador-modal__skeleton" aria-hidden="true"><span></span><i></i><i></i></div>`).join("");
      try {
        const res = await fetchOperadores();
        if (resolved) return;
        const perfiles = res.ok && res.data ? res.data.operadores : [];
        profiles = perfiles;
        listEl.replaceChildren();
        statusEl.textContent = "";
        if (perfiles.length === 0) {
          if (!res.ok) {
            showError(res.error ? `No se pudieron cargar los perfiles. ${res.error}` : "No se pudieron cargar los perfiles. Revisa tu conexión.");
          } else {
            statusEl.textContent = "Agrega el primer perfil para comenzar.";
          }
          appendAddButton();
          retryEl.hidden = false;
          return;
        }
        renderPerfiles(perfiles);
      } catch {
        if (resolved) return;
        listEl.replaceChildren();
        appendAddButton();
        statusEl.textContent = "";
        showError("No se pudieron cargar los perfiles. Revisa tu conexión e inténtalo de nuevo.");
        retryEl.hidden = false;
      } finally {
        listEl.setAttribute("aria-busy", "false");
        if (!resolved && document.activeElement === overlay) {
          (listEl.querySelector<HTMLButtonElement>("[aria-current]") ?? listEl.querySelector<HTMLButtonElement>("button") ?? (!retryEl.hidden ? retryEl : null))?.focus();
        }
      }
    };
    retryEl.addEventListener("click", () => { overlay.focus(); void loadProfiles(); });
    void loadProfiles();
  });
}

/** Muestra el selector al arrancar si no hay perfil elegido. */
export async function ensureOperadorSesion(): Promise<void> {
  if (getOperadorSesion()) {
    return;
  }

  await openOperadorModal({ blocking: true });
}

let indicatorInitialized = false;

/** Muestra el perfil actual y permite cambiarlo desde la barra lateral. */
export function initOperadorIndicator(): void {
  if (indicatorInitialized) return;
  indicatorInitialized = true;

  // Pie de la barra lateral: muestra el perfil del operador (no el estado de
  // conexiones) y permite cambiarlo al hacer clic.
  const footerButton = document.getElementById("sidebar-conn");
  let footerSelectorOpen = false;
  const renderFooterProfile = () => {
    const sesion = getOperadorSesion();
    const nombre = sesion?.nombre || "Sin perfil";
    const nameEl = document.getElementById("user-name");
    const emailEl = document.getElementById("user-email");
    const iconEl = document.getElementById("conn-status-icon");
    if (nameEl) nameEl.textContent = nombre;
    if (emailEl) emailEl.textContent = sesion ? "Perfil de revisión" : "Elige tu perfil";
    if (iconEl) {
      iconEl.textContent = sesion ? initials(nombre) : "—";
      iconEl.classList.add("sidebar__status-icon--avatar");
      iconEl.style.removeProperty("--operator-color");
      if (sesion?.color && CSS.supports("color", sesion.color)) {
        iconEl.style.setProperty("--operator-color", sesion.color);
      }
    }
    if (footerButton) {
      footerButton.title = `${nombre} · Cambiar perfil`;
      footerButton.setAttribute("aria-label", footerButton.title);
    }
  };
  subscribeOperador(renderFooterProfile);
  renderFooterProfile();
  footerButton?.addEventListener("click", async () => {
    if (footerSelectorOpen) return;
    footerSelectorOpen = true;
    try {
      await openOperadorModal();
    } finally {
      footerSelectorOpen = false;
    }
  });

  const header = document.querySelector<HTMLElement>(".sidebar__header");
  const collapseButton = header?.querySelector<HTMLElement>(".sidebar__collapse-btn");
  // El perfil vive en el pie de la barra lateral; no se duplica en la cabecera.
  if (!header || !collapseButton || footerButton) return;

  const el = document.createElement("button");
  el.type = "button";
  el.setAttribute("aria-haspopup", "dialog");
  el.id = "sidebar-operador";
  el.className = "sidebar-profile";
  el.innerHTML = `
    <span class="sidebar-profile__avatar" aria-hidden="true"></span>
    <span class="sidebar-profile__info">
      <span class="sidebar-profile__label">Perfil de revisión</span>
      <span class="sidebar-profile__name"></span>
    </span>`;
  const avatar = el.querySelector<HTMLElement>(".sidebar-profile__avatar")!;
  const name = el.querySelector<HTMLElement>(".sidebar-profile__name")!;

  const render = () => {
    const sesion = getOperadorSesion();
    const nombre = sesion?.nombre || "Sin perfil";
    name.textContent = nombre;
    avatar.textContent = sesion ? initials(nombre) : "—";
    el.style.removeProperty("--operator-color");
    if (sesion?.color && CSS.supports("color", sesion.color)) {
      el.style.setProperty("--operator-color", sesion.color);
    }
    el.title = `${nombre} · Cambiar perfil`;
    el.setAttribute("aria-label", el.title);
  };

  let selectorOpen = false;
  el.addEventListener("click", async () => {
    if (selectorOpen) return;
    selectorOpen = true;
    try {
      await openOperadorModal();
    } finally {
      selectorOpen = false;
    }
  });

  el.classList.add("sidebar-profile--header");
  header.insertBefore(el, collapseButton);
  subscribeOperador(render);
  render();
}
