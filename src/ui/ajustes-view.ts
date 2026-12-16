import { navigateTo, closeMobileSidebar, getLastView } from "./sidebar";
import { renderLoadingState } from "./loading-state";
import "./ajustes-view.css";
import { getEstadoFolios, setEstadoFolios, verificarFoliosOcupados, limpiarSolicitudesDuplicadas, getDispositivos, listarOperadoresAdmin, crearOperadorAdmin, actualizarOperadorAdmin, eliminarOperadorAdmin, obtenerSiteMode, guardarSiteMode, renombrarEquipo, listarFcmDevices, eliminarFcmDevices, type FoliosResponse, type DispositivoRemoto, type OperadorAdmin, type FcmDeviceRemoto, type SiteMode } from "../lib/web-api";
import { invoke } from "../lib/runtime";
import { renderIcon } from "./icons";
import { conLoader } from "./loader";
import { showToast } from "./toast";
import { openContextMenu, type ContextMenuItem } from "./context-menu";
import { showConfirmDialog, showPromptDialog } from "./confirm-dialog";
import { createTabSlider } from "./tab-slider";
import {
  getGmailEmail,
  setGmailEmail,
  clearGmailEmail,
  getGmailPassword,
  setGmailPassword,
  clearGmailPassword,
  guardarGmailEnNube,
  borrarGmailEnNube,
} from "../lib/email";
import {
  getBackupStats,
  getPcMaster,
  setPcMaster,
  hacerBackupHistorial,
  limpiarBackupHistorial,
  exportarBackupHistorial,
  restaurarBackupHistorial,
  revelarExportacion,
  revelarCarpetaBackup,
  type HistorialBackupStats,
} from "../services/pc-master";
import { revelarCarpetaDocumentos } from "../services/document-storage";
import { checkAppUpdates } from "../services/updater";
import { APP_VERSION } from "../lib/config";
import { obtenerGmailConfigWeb } from "../lib/web-api";
import { publishHeartbeatNow } from "../services/heartbeat";
import { refreshSolicitudes } from "../services/solicitudes";
import { mountConexionesList, runConexiones } from "./conexiones-view";
import { openOperadorModal, initials } from "./operador-select-modal";
import { getOperadorSesion } from "../lib/operador";
import { isValidEmail } from "../lib/email-format";

const PANEL_ID = "ajustes-list";

let foliosState: FoliosResponse | null = null;
/** true cuando no se pudo consultar la numeración (sin conexión). */
let foliosOffline = false;
let foliosSaving = false;
let dispositivosState: DispositivoRemoto[] | null = null;
let dispositivosOffline = false;
let autostart: boolean | null = null;
let gmailConfigured = false;
let gmailEmail = "";
let gmailPassword = "";
let shareGmailCloud = false;
let gmailCloudKnown = false;
let backupStats: HistorialBackupStats | null = null;
let backupBusy = false;
let pcMasterEnabled = false;
let loadedOnce = false;
let ajustesFocusWired = false;
let loadAjustesInFlight: Promise<void> | null = null;
let remoteRefreshInFlight: Promise<void> | null = null;
let lastRemoteRefreshAt = 0;
const REMOTE_REFRESH_MIN_GAP_MS = 60_000;

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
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

function autostartMarkup(): string {
  if (autostart === null) {
    return '<span class="cell-muted">Solo en escritorio</span>';
  }

  const on = autostart ? " is-on" : "";
  const checked = autostart ? "true" : "false";

  return `
    <button
      class="ajustes__switch${on}"
      id="autostart-toggle"
      type="button"
      role="switch"
      aria-checked="${checked}"
      aria-label="Iniciar con Windows"
    >
      <span class="ajustes__switch-knob" aria-hidden="true"></span>
    </button>
  `;
}

function foliosMarkup(): string {
  const estadoTexto = foliosOffline
    ? '<span class="status-text status-text--pending">Sin conexión</span>'
    : foliosSaving
      ? '<span class="status-text status-text--progress">Guardando</span>'
      : foliosState
        ? '<span class="status-text status-text--done">Producción</span>'
        : '<span class="status-text status-text--pending">Consultando</span>';

  const disabled = !foliosState || foliosSaving || foliosOffline;
  const cotizacion = escapeHtml(foliosState?.cotizacion.folio ?? "");
  const ot = escapeHtml(foliosState?.ot.folio ?? "");

  return `
    <div class="ajustes__item ajustes__item--column" data-folios-card>
      <div class="ajustes__item-header">
        <div class="ajustes__item-icon ajustes__item-icon--amber" aria-hidden="true">
          ${renderIcon("clipboardList", { size: 17 })}
        </div>
        <div class="ajustes__item-info">
          <div class="ajustes__item-title-row">
            <span class="ajustes__item-title">Numeración de cotizaciones y OT</span>
            ${estadoTexto}
          </div>
          <span class="ajustes__item-hint">
            Define desde qué número arrancan los nuevos documentos (numeración real).
            Puedes poner cualquier número; si ya está en uso, se guarda igualmente y se avisa.
          </span>
        </div>
        <div class="ajustes__item-actions">
          <button class="btn btn--secondary btn--sm" type="button" data-folios-editar ${disabled ? "disabled" : ""}>
            ${renderIcon("gear", { size: 14 })} Editar numeración
          </button>
        </div>
      </div>
      <div class="folios-summary">
        <div class="folios-card">
          <div class="folios-card__top">
            <span class="folios-card__tag folios-card__tag--co">CO</span>
            <span class="folios-card__label">Próxima cotización</span>
          </div>
          <strong class="folios-card__value">${cotizacion || "—"}</strong>
        </div>
        <div class="folios-card">
          <div class="folios-card__top">
            <span class="folios-card__tag folios-card__tag--ot">OT</span>
            <span class="folios-card__label">Próxima orden de trabajo</span>
          </div>
          <strong class="folios-card__value">${ot || "—"}</strong>
        </div>
      </div>
    </div>
  `;
}

function abrirFoliosModal(panel: HTMLElement): void {
  if (!foliosState || foliosOffline || document.querySelector(".folios-dialog")) return;
  const trigger = document.activeElement as HTMLElement | null;
  const dialog = document.createElement("dialog");
  dialog.className = "folios-dialog";
  dialog.setAttribute("aria-labelledby", "folios-title");
  const cotizacion = escapeHtml(foliosState.cotizacion.folio);
  const ot = escapeHtml(foliosState.ot.folio);
  const disabled = false;
  dialog.innerHTML = `
    <form>
      <div class="folios-dialog__header">
        <div><span class="folios-dialog__eyebrow">Documentos · Producción</span><h2 id="folios-title">Editar numeración</h2></div>
        <button type="button" class="app-close-btn precio-dialog__close" data-close aria-label="Cerrar" title="Cerrar">${renderIcon("x", { size: 18 })}</button>
      </div>
      <p>Elige el número que llevará el próximo documento de cada tipo.</p>
      <div class="ajustes__fields-grid ajustes__fields-grid--folios">
        <label class="ajustes__field">
          <span class="ajustes__field-label">Próxima cotización</span>
          <input
            class="form-input"
            id="folio-cotizacion"
            type="text"
            autocomplete="off"
            spellcheck="false"
            maxlength="14"
            placeholder="CO 03240"
            value="${cotizacion}"
            ${disabled ? "disabled" : ""}
          />
          <span class="ajustes__field-hint">Formato CO 03240</span>
        </label>
        <label class="ajustes__field">
          <span class="ajustes__field-label">Próxima OT</span>
          <input
            class="form-input"
            id="folio-ot"
            type="text"
            autocomplete="off"
            spellcheck="false"
            maxlength="14"
            placeholder="OT 1286"
            value="${ot}"
            ${disabled ? "disabled" : ""}
          />
          <span class="ajustes__field-hint">Formato OT 1286</span>
        </label>
      </div>
      <div class="ajustes__item-actions ajustes__item-actions--bottom">
        <button class="btn btn--primary btn--sm" type="submit" data-folios-guardar ${disabled ? "disabled" : ""}>
          ${renderIcon("check", { size: 14 })} ${foliosSaving ? "Guardando…" : "Guardar numeración"}
        </button>
      </div>

      <p data-folios-error role="alert" hidden></p>
      <p class="folios-dialog__note">Puedes poner cualquier número. Si ya está en uso, se guarda igualmente y se te avisará.</p>
    </form>`;
  document.body.append(dialog);
  const close = () => { if (!foliosSaving) dialog.close(); };
  dialog.querySelector("[data-close]")?.addEventListener("click", close);
  dialog.addEventListener("cancel", (event) => { if (foliosSaving) event.preventDefault(); });
  dialog.addEventListener("close", () => { dialog.remove();
    if (trigger?.isConnected) trigger.focus();
    else panel.querySelector<HTMLButtonElement>("[data-folios-editar]")?.focus(); });
  dialog.querySelector("form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (foliosSaving) return;
    const controls = dialog.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button");
    controls.forEach((control) => { control.disabled = true; });
    const submit = dialog.querySelector<HTMLButtonElement>("[data-folios-guardar]")!;
    const label = submit.innerHTML;
    submit.textContent = "Guardando…";
    const error = dialog.querySelector<HTMLElement>("[data-folios-error]")!;
    error.hidden = true;
    try {
      if (await guardarFolios(panel, dialog)) dialog.close();
    } catch {
      error.textContent = "No se pudo guardar. Revisa la conexión e inténtalo nuevamente.";
      error.hidden = false;
    } finally {
      foliosSaving = false;
      submit.innerHTML = label;
      controls.forEach((control) => { control.disabled = false; });
    }
  });
  dialog.showModal();
  dialog.querySelector<HTMLInputElement>("input")?.focus();
}

function formatoFechaHora(date: Date): string {
  return date.toLocaleString("es-CL", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return "";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(value >= 10 || index === 0 ? 0 : 1)} ${units[index]}`;
}

function relativeTime(seconds: number): string {
  if (seconds < 60) return "hace instantes";

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `hace ${minutes} min`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;

  return `hace ${Math.floor(hours / 24)} d`;
}

function masterDevicesMarkup(): string {
  if (dispositivosOffline) {
    return `
      <div class="ajustes__master-list">
        <span class="ajustes__field-label">PC Master activo en</span>
        <span class="ajustes__item-hint">Sin conexión: no se pudo consultar la lista de equipos.</span>
      </div>
    `;
  }

  if (!dispositivosState) {
    return `
      <div class="ajustes__master-list">
        <span class="ajustes__field-label">PC Master activo en</span>
        <span class="ajustes__item-hint">Consultando equipos…</span>
      </div>
    `;
  }

  const masters = dispositivosState.filter((device) => device.pcMaster);
  const connected = dispositivosState.filter((device) => device.connected).length;
  const resumen = `${dispositivosState.length} equipo(s) registrado(s) · ${connected} conectado(s).`;

  if (masters.length === 0) {
    return `
      <div class="ajustes__master-list">
        <span class="ajustes__field-label">PC Master activo en</span>
        <span class="ajustes__item-hint">Ningún equipo lo tiene activo.</span>
        <span class="ajustes__field-hint">${resumen}</span>
      </div>
    `;
  }

  const items = masters
    .map((device) => {
      const nombre = escapeHtml(
        device.hostname ?? device.instanceId ?? "Equipo sin nombre",
      );
      const estado = device.connected
        ? "conectado"
        : `sin señal ${relativeTime(device.secondsSinceLastSeen)}`;

      return `<span class="ajustes__master-item"><strong>${nombre}</strong> · ${estado}</span>`;
    })
    .join("");

  const warning =
    masters.length > 1
      ? `<span class="ajustes__master-warning">Hay ${masters.length} equipos con PC Master activo. Deja solo uno para evitar respaldos duplicados.</span>`
      : "";

  return `
    <div class="ajustes__master-list">
      <span class="ajustes__field-label">PC Master activo en</span>
      ${items}
      ${warning}
      <span class="ajustes__field-hint">${resumen}</span>
    </div>
  `;
}

type AjustesTab = "general" | "correo" | "respaldos" | "equipo" | "sitio" | "conexiones";
let activeTab: AjustesTab = "general";

/** Acceso directo desde el estado de conexiones de la barra lateral. */
export function abrirConexionesEnAjustes(): void {
  activeTab = "conexiones";
  const visible = document.querySelector('.view--active[data-view="ajustes"]');
  const tab = visible?.querySelector<HTMLButtonElement>('[data-ajustes-tab="conexiones"]');
  if (tab) {
    tab.click();
    tab.focus();
  } else {
    navigateTo("ajustes");
  }
  closeMobileSidebar();
}


function renderAjustes(panel: HTMLElement): void {
  const navClass = (id: AjustesTab) =>
    `ajustes-nav-item${activeTab === id ? " ajustes-nav-item--active" : ""}`;
  const panelClass = (id: AjustesTab) =>
    `ajustes-panel${activeTab === id ? " ajustes-panel--active" : ""}`;

  const navItems: Array<{ id: AjustesTab; icon: string; label: string }> = [
    { id: "general", icon: "gear", label: "General" },
    { id: "correo", icon: "globe", label: "Correo" },
    { id: "equipo", icon: "users", label: "Equipo" },
    { id: "sitio", icon: "globe", label: "Sitio web" },
    { id: "respaldos", icon: "database", label: "Respaldos" },
    { id: "conexiones", icon: "plug", label: "Conexiones" },
  ];

  panel.innerHTML = `
    <div class="ajustes ajustes--redesigned">

      <nav class="ajustes-sidebar" role="tablist" aria-label="Categorías de ajustes">
        ${navItems
          .map(
            (item) => `
          <button class="${navClass(item.id)}" role="tab" data-ajustes-tab="${item.id}"
            id="ajustes-tab-${item.id}" aria-controls="ajustes-panel-${item.id}" tabindex="${activeTab === item.id ? 0 : -1}" aria-selected="${activeTab === item.id}" type="button">
            <span class="ajustes-nav-item__icon" aria-hidden="true">${renderIcon(item.icon as Parameters<typeof renderIcon>[0], { size: 17 })}</span>
            ${item.label}
          </button>`,
          )
          .join("")}
      </nav>

      <div class="ajustes-content">

        <!-- ── General ── -->
        <div class="${panelClass("general")}" role="tabpanel" id="ajustes-panel-general" aria-labelledby="ajustes-tab-general" data-ajustes-panel="general">
          <div class="ajustes-panel__header">
            <div class="ajustes-panel__header-row">
              <div>
                <h2 class="ajustes-panel__title">General</h2>
                <p class="ajustes-panel__subtitle">Personaliza cómo inicia la app y cómo trabajas con tus documentos.</p>
              </div>
              <button class="btn btn--secondary btn--sm" type="button" data-action="recargar-ajustes" title="Volver a consultar el estado desde la web">
                ${renderIcon("refresh", { size: 14 })} Recargar
              </button>
            </div>
          </div>

          <div class="ajustes__list">
            ${foliosMarkup()}

            <div class="ajustes__item">
              <div class="ajustes__item-icon ajustes__item-icon--blue" aria-hidden="true">
                ${renderIcon("search", { size: 17 })}
              </div>
              <div class="ajustes__item-info">
                <div class="ajustes__item-title-row">
                  <span class="ajustes__item-title">Revisar duplicados</span>
                </div>
                <span class="ajustes__item-hint">
                  Busca cotizaciones repetidas que quedaron de versiones anteriores y
                  permite eliminarlas conservando el documento principal.
                </span>
              </div>
              <div class="ajustes__item-actions">
                <button class="btn btn--secondary btn--sm" type="button" data-action="revisar-duplicados">
                  ${renderIcon("search", { size: 14 })} Revisar
                </button>
              </div>
            </div>

            <div class="ajustes__item">
              <div class="ajustes__item-icon ajustes__item-icon--blue" aria-hidden="true">
                ${renderIcon("gear", { size: 17 })}
              </div>
              <div class="ajustes__item-info">
                <div class="ajustes__item-title-row">
                  <span class="ajustes__item-title">Iniciar con Windows</span>
                </div>
                <span class="ajustes__item-hint">
                  Arranca la aplicación automáticamente en segundo plano al iniciar sesión.
                </span>
              </div>
              <div class="ajustes__item-actions">${autostartMarkup()}</div>
            </div>

            <div class="ajustes__item">
              <div class="ajustes__item-icon ajustes__item-icon--amber" aria-hidden="true">
                ${renderIcon("users", { size: 17 })}
              </div>
              <div class="ajustes__item-info">
                <div class="ajustes__item-title-row">
                  <span class="ajustes__item-title">Perfil de revisión</span>
                </div>
                <span class="ajustes__item-hint">
                  Perfil actual: <strong>${escapeHtml(getOperadorSesion()?.nombre ?? "Sin perfil")}</strong>.
                  Se elige una vez y queda guardado en este dispositivo; cámbialo aquí cuando quieras.
                </span>
              </div>
              <div class="ajustes__item-actions">
                <button class="btn btn--secondary btn--sm" type="button" data-perfil-cambiar>
                  ${renderIcon("users", { size: 14 })} Cambiar perfil
                </button>
              </div>
            </div>

            <div class="ajustes__item">
              <div class="ajustes__item-icon ajustes__item-icon--green" aria-hidden="true">
                ${renderIcon("refresh", { size: 17 })}
              </div>
              <div class="ajustes__item-info">
                <div class="ajustes__item-title-row">
                  <span class="ajustes__item-title">Actualizaciones</span>
                  <span class="version-tag">v${escapeHtml(APP_VERSION)}</span>
                </div>
                <span class="ajustes__item-hint">
                  Mantén la app al día con las últimas mejoras y correcciones.
                </span>
              </div>
              <div class="ajustes__item-actions">
                <button class="btn btn--secondary btn--sm" type="button" data-action="check-updates-ajustes">
                  ${renderIcon("refresh", { size: 14 })} Buscar
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- ── Correo de envío ── -->
        <div class="${panelClass("correo")}" role="tabpanel" id="ajustes-panel-correo" aria-labelledby="ajustes-tab-correo" data-ajustes-panel="correo">
          <div class="ajustes-panel__header">
            <h2 class="ajustes-panel__title">Correo de envío</h2>
            <p class="ajustes-panel__subtitle">Elige la cuenta desde la que se envían las cotizaciones y órdenes de trabajo.</p>
          </div>

          <div class="ajustes__list">
            <div class="ajustes__item ajustes__item--column">
              <div class="ajustes__item-header">
                <div class="ajustes__item-icon ajustes__item-icon--red" aria-hidden="true">
                  ${renderIcon("globe", { size: 17 })}
                </div>
                <div class="ajustes__item-info">
                  <div class="ajustes__item-title-row">
                    <span class="ajustes__item-title">Cuenta de envío</span>
                    <span class="status-text ${gmailConfigured ? "status-text--done" : "status-text--pending"}">
                      ${gmailConfigured ? `Configurado (${escapeHtml(gmailEmail)})` : "No configurado"}
                    </span>
                  </div>
                  <span class="ajustes__item-hint">
                    Correo remitente y contraseña de aplicación para envío de documentos.
                  </span>
                </div>
              </div>
              <div class="ajustes__fields-grid">
                <label class="ajustes__field">
                  <span class="ajustes__field-label">Correo remitente</span>
                  <input
                    class="form-input"
                    type="email"
                    id="gmail-email"
                    placeholder="ej. soportefica@gmail.com"
                    autocomplete="off"
                    value="${escapeHtml(gmailEmail)}"
                  />
                </label>
                <label class="ajustes__field">
                  <span class="ajustes__field-label">Contraseña de aplicación</span>
                  <span class="ajustes__secret">
                    <input
                      class="form-input"
                      type="password"
                      id="gmail-password"
                      placeholder="${gmailConfigured ? "Guardada · escribe una nueva para cambiarla" : "xxxx xxxx xxxx xxxx"}"
                      autocomplete="new-password"
                      value=""
                    />
                    <button
                      class="btn btn--icon-sm ajustes__secret-btn"
                      type="button"
                      data-gmail-toggle
                      aria-label="Mostrar u ocultar contraseña"
                      title="Mostrar / ocultar"
                    >
                      ${renderIcon("eye", { size: 15 })}
                    </button>
                    <button
                      class="btn btn--icon-sm ajustes__secret-btn"
                      type="button"
                      data-gmail-copy
                      aria-label="Copiar contraseña"
                      title="Copiar"
                    >
                      ${renderIcon("copy", { size: 15 })}
                    </button>
                  </span>
                  <span class="ajustes__item-hint">La contraseña no se precarga por seguridad. Usa el ojo para mostrarla.</span>
                </label>
              </div>
              <label class="ajustes__checkbox">
                <input type="checkbox" data-gmail-cloud ${shareGmailCloud ? "checked" : ""} />
                <span>
                  Guardar también en la nube para otros equipos.
                  <small>
                    ${shareGmailCloud
                      ? "La contraseña quedará almacenada en Firestore."
                      : "Solo este equipo. Si había una copia en la nube, se eliminará al guardar."}
                  </small>
                </span>
              </label>
              <div class="ajustes__item-actions ajustes__item-actions--bottom">
                <button class="btn btn--primary btn--sm" type="button" data-gmail-guardar>
                  ${renderIcon("check", { size: 14 })} Guardar configuración
                </button>
                ${
                  gmailConfigured
                    ? '<button class="btn btn--danger btn--sm" type="button" data-gmail-borrar>Desvincular</button>'
                    : ""
                }
              </div>
            </div>
          </div>
        </div>

        <!-- ── Respaldos ── -->
        <div class="${panelClass("respaldos")}" role="tabpanel" id="ajustes-panel-respaldos" aria-labelledby="ajustes-tab-respaldos" data-ajustes-panel="respaldos">
          <div class="ajustes-panel__header">
            <h2 class="ajustes-panel__title">Respaldos</h2>
            <p class="ajustes-panel__subtitle">Respalda los datos de la empresa, la configuración y los documentos de este PC.</p>
          </div>

          <div class="ajustes__list">
            <div class="ajustes__item ajustes__item--column" data-backup-card>
              <div class="ajustes__item-header">
                <div class="ajustes__item-icon ajustes__item-icon--purple" aria-hidden="true">
                  ${renderIcon("database", { size: 17 })}
                </div>
                <div class="ajustes__item-info">
                  <div class="ajustes__item-title-row">
                    <span class="ajustes__item-title">
                      Respaldo automático
                      <span
                        class="hint-icon hint-icon--bottom"
                        role="tooltip"
                        tabindex="0"
                        data-tooltip="Activa este PC como PC Master: guardará los datos disponibles en este PC y los documentos locales cada 15 minutos, incluso sin internet. Recomendado activar en un solo PC."
                        aria-label="Información sobre PC Master"
                      >
                        ${renderIcon("alertCircle", { size: 13 })}
                      </span>
                    </span>
                    <span class="status-text ${pcMasterEnabled ? "status-text--done" : "status-text--pending"}">
                      ${pcMasterEnabled ? "PC Master activo" : "Inactivo"}
                    </span>
                  </div>
                  <span class="ajustes__item-hint" data-backup-info>
                    ${backupStatusMarkup()}
                  </span>
                </div>
                <div class="ajustes__item-actions">
                  ${pcMasterMarkup()}
                </div>
              </div>
              ${masterDevicesMarkup()}
              <div class="ajustes__item-actions ajustes__item-actions--bottom">
                <button class="btn btn--primary btn--sm" type="button" data-backup-hacer ${backupBusy || !isTauriRuntime() ? "disabled" : ""} title="Click derecho para más opciones (exportar, abrir carpeta, vaciar)">
                  ${renderIcon("database", { size: 14 })} ${backupBusy ? "Procesando…" : "Crear respaldo local"}
                </button>
                <button class="btn btn--secondary btn--sm" type="button" data-backup-cloud ${backupBusy || !isTauriRuntime() ? "disabled" : ""}>Respaldar también la nube</button>
              </div>
              <p class="ajustes__item-hint">El respaldo local guarda lo disponible en este PC sin internet. La opción con nube descarga además los datos e imágenes del servidor.</p>
            </div>
            <section class="ajustes__item ajustes__item--column">
              <div class="ajustes__item-info">
                <span class="ajustes__item-title">Historial anterior (respaldos locales)</span>
                <p class="ajustes__item-hint">Exporta los registros del sistema de respaldo anterior o restaura un JSON. La restauración fusiona por ID y no modifica la nube.</p>
              </div>
              <div class="ajustes-export-actions">
                <button class="btn btn--secondary btn--sm" type="button" data-settings-export="csv" ${backupBusy || !backupStats?.total || !isTauriRuntime() ? "disabled" : ""}>${renderIcon("fileText", { size: 16 })} Exportar CSV</button>
                <button class="btn btn--secondary btn--sm" type="button" data-settings-export="json" ${backupBusy || !backupStats?.total || !isTauriRuntime() ? "disabled" : ""}>${renderIcon("fileText", { size: 16 })} Exportar JSON</button>
                <button class="btn btn--secondary btn--sm" type="button" data-backup-restore ${backupBusy || !isTauriRuntime() ? "disabled" : ""}>${renderIcon("refresh", { size: 16 })} Restaurar desde JSON</button>
              </div>
            </section>
            <section class="ajustes__item ajustes__item--column">
              <span class="ajustes__item-title">Carpetas de documentos</span>
              <div class="ajustes-folder-links">
                <button type="button" data-settings-folder="cotizaciones" ${!isTauriRuntime() ? "disabled" : ""}>${renderIcon("folderOpen", { size: 18 })} Cotizaciones ${renderIcon("angleRight", { size: 16 })}</button>
                <button type="button" data-settings-folder="ot" ${!isTauriRuntime() ? "disabled" : ""}>${renderIcon("folderOpen", { size: 18 })} Órdenes de trabajo ${renderIcon("angleRight", { size: 16 })}</button>
                <button type="button" data-settings-folder="backup" ${!isTauriRuntime() ? "disabled" : ""}>${renderIcon("folderOpen", { size: 18 })} Respaldos ${renderIcon("angleRight", { size: 16 })}</button>
                <button type="button" data-settings-folder="backups" ${!isTauriRuntime() ? "disabled" : ""}>${renderIcon("database", { size: 18 })} Copias externas ${renderIcon("angleRight", { size: 16 })}</button>
              </div>
            </section>
            <div class="ajustes-danger-row">
              <div><span class="ajustes__item-title">Vaciar historial anterior</span><p class="ajustes__item-hint">Elimina el historial del sistema anterior. Conserva las carpetas de respaldo completo.</p></div>
              <button class="btn btn--secondary btn--sm" type="button" data-settings-clear ${backupBusy || !backupStats?.total || !isTauriRuntime() ? "disabled" : ""}>Vaciar respaldo</button>
            </div>
          </div>
        </div>

        <!-- ── Equipo ── -->
        <div class="${panelClass("equipo")}" role="tabpanel" id="ajustes-panel-equipo" aria-labelledby="ajustes-tab-equipo" data-ajustes-panel="equipo">
          <div class="ajustes-panel__header">
            <div class="ajustes-panel__header-row">
              <div>
                <h2 class="ajustes-panel__title">Equipo</h2>
                <p class="ajustes-panel__subtitle">Perfiles de revisión disponibles en esta app y en la app móvil.</p>
              </div>
              <button class="btn btn--secondary btn--sm" type="button" data-equipo-crear>
                ${renderIcon("add", { size: 14 })} Nuevo perfil
              </button>
            </div>
          </div>
          <div class="ajustes__list" data-equipo-list>
            <span class="ajustes__item-hint">Cargando perfiles…</span>
          </div>
        </div>

        <!-- ── Sitio web ── -->
        <div class="${panelClass("sitio")}" role="tabpanel" id="ajustes-panel-sitio" aria-labelledby="ajustes-tab-sitio" data-ajustes-panel="sitio">
          <div class="ajustes-panel__header">
            <div class="ajustes-panel__header-row">
              <div>
                <h2 class="ajustes-panel__title">Sitio web</h2>
                <p class="ajustes-panel__subtitle">Controla si el sitio público está visible o muestra la pantalla de “Muy pronto”.</p>
              </div>
            </div>
          </div>
          <div class="ajustes__list" data-site-mode-card>
            <span class="ajustes__item-hint">Consultando estado del sitio…</span>
          </div>
        </div>

        <!-- ── Conexiones ── -->
        <div class="${panelClass("conexiones")}" role="tabpanel" id="ajustes-panel-conexiones" aria-labelledby="ajustes-tab-conexiones" data-ajustes-panel="conexiones">
          <div class="ajustes-panel__header">
            <div class="ajustes-panel__header-row">
              <div>
                <h2 class="ajustes-panel__title">Conexiones</h2>
                <p class="ajustes-panel__subtitle">Estado de la red, base de datos, sitio web y servicios. Se vuelve a comprobar al abrir esta pestaña.</p>
              </div>
              <button class="btn btn--secondary btn--sm" type="button" data-action="reintentar-conexiones" title="Volver a comprobar todas las conexiones">
                ${renderIcon("refresh", { size: 14 })} Reintentar
              </button>
            </div>
          </div>

          <div class="ajustes__list">
            <div class="ajustes__item ajustes__item--column ajustes__item--conn">
              <div id="conexiones-list"></div>
            </div>
            <div class="ajustes__item ajustes__item--column">
              <div class="ajustes__item-title">Equipos registrados</div>
              <div data-equipos-admin><span class="ajustes__item-hint">Consultando equipos…</span></div>
            </div>
            <div class="ajustes__item ajustes__item--column">
              <div class="ajustes__item-title">Notificaciones móviles</div>
              <div data-fcm-admin><span class="ajustes__item-hint">Consultando dispositivos…</span></div>
            </div>
          </div>
        </div>

      </div>
    </div>
  `;

  /* Switch panels without discarding unsaved email fields. */
  const tabs = Array.from(panel.querySelectorAll<HTMLButtonElement>("[data-ajustes-tab]"));
  const navEl = panel.querySelector<HTMLElement>(".ajustes-sidebar");
  const tabSlider = navEl ? createTabSlider(navEl) : null;
  const selectTab = (btn: HTMLButtonElement) => {
    activeTab = btn.dataset.ajustesTab as AjustesTab;
    tabs.forEach(tab => {
      const selected = tab === btn;
      tab.classList.toggle("ajustes-nav-item--active", selected);
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
    });
    tabSlider?.sync();
    panel.querySelectorAll<HTMLElement>("[data-ajustes-panel]").forEach(section => {
      section.classList.toggle("ajustes-panel--active", section.dataset.ajustesPanel === activeTab);
    });
    if (activeTab === "conexiones") {
      mountConexionesList();
      void runConexiones();
      void cargarEquiposAdmin(panel);
      void cargarFcmAdmin(panel);
    }
    if (activeTab === "equipo") {
      void cargarPerfilesAdmin(panel);
    }
    if (activeTab === "sitio") {
      void cargarSiteMode(panel);
    }
  };
  tabs.forEach((btn, index) => {
    btn.addEventListener("click", () => selectTab(btn));
    btn.addEventListener("keydown", event => {
      let next = index;
      if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
      else if (event.key === "ArrowLeft") next = (index + tabs.length - 1) % tabs.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = tabs.length - 1;
      else return;
      event.preventDefault();
      selectTab(tabs[next]);
      tabs[next].focus();
    });
  });
  panel.querySelectorAll<HTMLButtonElement>("[data-settings-export]").forEach(btn => {
    btn.addEventListener("click", () => void exportarBackup(panel, btn.dataset.settingsExport as "csv" | "json"));
  });
  panel.querySelectorAll<HTMLButtonElement>("[data-settings-folder]").forEach(btn => {
    btn.addEventListener("click", () => {
      if (btn.dataset.settingsFolder === "cotizaciones") void abrirCarpetaCotizaciones();
      else if (btn.dataset.settingsFolder === "ot") void abrirCarpetaOt();
      else if (btn.dataset.settingsFolder === "backups") void abrirCarpetaCopias();
      else void abrirCarpetaBackup();
    });
  });
  panel.querySelector("[data-settings-clear]")?.addEventListener("click", () => void limpiarBackup(panel));
  panel.querySelector("[data-backup-restore]")?.addEventListener("click", () => void restaurarBackup(panel));

  /* ── General tab listeners ── */
  panel
    .querySelector<HTMLButtonElement>("[data-folios-editar]")
    ?.addEventListener("click", () => abrirFoliosModal(panel));

  panel
    .querySelector<HTMLButtonElement>('[data-action="revisar-duplicados"]')
    ?.addEventListener("click", () => void revisarDuplicados());

  panel
    .querySelector<HTMLButtonElement>("#autostart-toggle")
    ?.addEventListener("click", () => void toggleAutostart());

  panel
    .querySelector<HTMLButtonElement>('[data-action="check-updates-ajustes"]')
    ?.addEventListener("click", () => void checkAppUpdates(true));

  panel
    .querySelector<HTMLButtonElement>('[data-action="recargar-ajustes"]')
    ?.addEventListener("click", () => void loadAjustes(true));

  panel
    .querySelector<HTMLButtonElement>("[data-perfil-cambiar]")
    ?.addEventListener("click", () => {
      void openOperadorModal().then(() => renderAjustes(panel));
    });

  panel
    .querySelector<HTMLButtonElement>("[data-equipo-crear]")
    ?.addEventListener("click", async () => {
      const datos = await abrirPerfilModal();
      if (!datos) return;
      const btn = panel.querySelector<HTMLButtonElement>("[data-equipo-crear]");
      if (btn) btn.disabled = true;
      const res = await crearOperadorAdmin(datos);
      if (btn) btn.disabled = false;
      if (!res.ok) {
        showToast({ title: "No se pudo crear el perfil", message: res.error ?? "Inténtalo de nuevo.", tone: "error" });
        return;
      }
      showToast({
        title: "Perfil creado",
        message: `${datos.nombre} ya puede iniciar sesión.`,
        tone: "success",
        icon: "check",
      });
      void cargarPerfilesAdmin(panel);
    });

  /* ── Correo tab listeners ── */
  panel
    .querySelector<HTMLButtonElement>("[data-gmail-guardar]")
    ?.addEventListener("click", () => void guardarGmail(panel));
  panel
    .querySelector<HTMLButtonElement>("[data-gmail-borrar]")
    ?.addEventListener("click", () => void borrarGmail(panel));
  panel
    .querySelector<HTMLButtonElement>("[data-gmail-toggle]")
    ?.addEventListener("click", () => toggleGmailVisibility(panel));
  panel
    .querySelector<HTMLButtonElement>("[data-gmail-copy]")
    ?.addEventListener("click", () => void copiarGmailPassword(panel));
  panel
    .querySelector<HTMLInputElement>("[data-gmail-cloud]")
    ?.addEventListener("change", (event) => {
      shareGmailCloud = (event.currentTarget as HTMLInputElement).checked;
    });

  /* ── Respaldos tab listeners ── */
  panel
    .querySelector<HTMLButtonElement>("#pc-master-toggle")
    ?.addEventListener("click", () => void togglePcMaster(panel));
  panel.querySelector<HTMLButtonElement>("[data-backup-cloud]")?.addEventListener("click", () => void hacerBackup(panel, "cloud"));
  panel
    .querySelector<HTMLButtonElement>("[data-backup-hacer]")
    ?.addEventListener("click", () => void hacerBackup(panel));

  const backupCard = panel.querySelector<HTMLElement>("[data-backup-card]");
  if (backupCard) {
    backupCard.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();

      const items: ContextMenuItem[] = [
        {
          label: "Hacer backup ahora",
          icon: "database",
          disabled: backupBusy,
          onClick: () => void hacerBackup(panel),
        },
        { separator: true },
        {
          label: "Exportar CSV",
          icon: "fileText",
          disabled: backupBusy || !backupStats || backupStats.total === 0,
          onClick: () => void exportarBackup(panel, "csv"),
        },
        {
          label: "Exportar JSON",
          icon: "fileText",
          disabled: backupBusy || !backupStats || backupStats.total === 0,
          onClick: () => void exportarBackup(panel, "json"),
        },
        { separator: true },
        {
          label: "Abrir carpeta de Cotizaciones",
          icon: "folderOpen",
          onClick: () => void abrirCarpetaCotizaciones(),
        },
        {
          label: "Abrir carpeta de OT",
          icon: "folderOpen",
          onClick: () => void abrirCarpetaOt(),
        },
        {
          label: "Abrir carpeta de backup general",
          icon: "folderOpen",
          onClick: () => void abrirCarpetaBackup(),
        },
        { separator: true },
        {
          label: "Vaciar backup local",
          icon: "close",
          danger: true,
          disabled: backupBusy || !backupStats || backupStats.total === 0,
          onClick: () => void limpiarBackup(panel),
        },
      ];

      openContextMenu({ x: event.clientX, y: event.clientY, items });
    });
  }

  /* ── Pestañas con carga dinámica: poblar tras cada render ── */
  if (activeTab === "conexiones") {
    mountConexionesList();
    void runConexiones();
    void cargarEquiposAdmin(panel);
    void cargarFcmAdmin(panel);
  } else if (activeTab === "equipo") {
    void cargarPerfilesAdmin(panel);
  } else if (activeTab === "sitio") {
    void cargarSiteMode(panel);
  }
}

/** Alterna la visibilidad del campo de contraseña de Gmail. */
function toggleGmailVisibility(panel: HTMLElement): void {
  const input = panel.querySelector<HTMLInputElement>("#gmail-password");
  if (!input) return;

  // La contraseña no se precarga: al pedir verla se carga desde el llavero.
  if (!input.value && gmailPassword) {
    input.value = gmailPassword;
    input.type = "text";
  } else {
    input.type = input.type === "password" ? "text" : "password";
  }
  input.focus();
}

/** Copia la contraseña de Gmail al portapapeles. */
async function copiarGmailPassword(panel: HTMLElement): Promise<void> {
  const input = panel.querySelector<HTMLInputElement>("#gmail-password");
  const password = (input?.value ?? gmailPassword).trim();
  if (!password) {
    showToast({
      title: "Sin contraseña",
      message: "No hay una contraseña de aplicación guardada para copiar.",
      tone: "warning",
    });
    return;
  }
  try {
    await navigator.clipboard.writeText(password);
  } catch {
    showToast({
      title: "No se pudo copiar",
      message: "El navegador no permitió acceder al portapapeles.",
      tone: "error",
      icon: "close",
    });
  }
}

async function guardarGmail(panel: HTMLElement): Promise<void> {
  const emailInput = panel.querySelector<HTMLInputElement>("#gmail-email");
  const passInput = panel.querySelector<HTMLInputElement>("#gmail-password");
  const email = (emailInput?.value ?? "").trim();
  const typedPass = (passInput?.value ?? "").trim();
  const pass = typedPass || gmailPassword;

  if (!email) {
    showToast({
      title: "Falta el correo",
      message: "Ingresa el correo remitente (ej. soportefica@gmail.com).",
      tone: "warning",
    });
    return;
  }

  if (!isValidEmail(email)) {
    emailInput?.focus();
    showToast({
      title: "Correo inválido",
      message: "Revisa el correo remitente (ejemplo: soportefica@gmail.com).",
      tone: "warning",
    });
    return;
  }

  if (!pass) {
    showToast({
      title: "Falta la contraseña",
      message: "Ingresa la contraseña de aplicación de Gmail.",
      tone: "warning",
    });
    return;
  }

  if (pass.replace(/\s/g, "").length !== 16) {
    passInput?.focus();
    showToast({
      title: "Contraseña de aplicación inválida",
      message: "La contraseña de aplicación de Gmail tiene 16 caracteres.",
      tone: "warning",
    });
    return;
  }

  try {
    await setGmailEmail(email);
    await setGmailPassword(pass);
    gmailEmail = email;
    gmailPassword = pass;
    gmailConfigured = true;
    renderAjustes(panel);
    showToast({
      title: "Correo configurado",
      message: `Los correos se enviarán desde ${email}.`,
      tone: "success",
      icon: "check",
    });

    if (shareGmailCloud) {
      try {
        await guardarGmailEnNube(email, pass);
        gmailCloudKnown = true;
        showToast({
          title: "Compartido con otros equipos",
          message: "La configuración quedó guardada en la nube.",
          tone: "success",
          icon: "check",
        });
      } catch (error) {
        showToast({
          title: "Configurado solo localmente",
          message: `No se pudo sincronizar a la nube: ${error instanceof Error ? error.message : String(error)}`,
          tone: "warning",
        });
      }
    } else if (gmailCloudKnown) {
      // Solo se elimina la copia remota si se conocía su existencia y el
      // usuario desmarcó explícitamente la casilla.
      try {
        await borrarGmailEnNube();
        gmailCloudKnown = false;
      } catch {
        /* sin red: se mantiene la copia remota anterior */
      }
    }
  } catch (error) {
    showToast({
      title: "No se pudo guardar",
      message: error instanceof Error ? error.message : String(error),
      tone: "error",
    });
  }
}

async function borrarGmail(panel: HTMLElement): Promise<void> {
  const confirmado = await showConfirmDialog({
    title: "¿Desvincular correo?",
    message:
      "Se eliminarán el correo y la contraseña de este equipo. Si hay conexión, también se quitará la copia compartida en la nube. Los correos dejarán de enviarse hasta que configures otra cuenta.",
    confirmText: "Desvincular",
    cancelText: "Cancelar",
    tone: "danger",
  });
  if (!confirmado) return;

  try {
    await clearGmailEmail();
    await clearGmailPassword();
    gmailConfigured = false;
    gmailEmail = "";
    gmailPassword = "";
    shareGmailCloud = false;
    renderAjustes(panel);
    showToast({
      title: "Correo desconfigurado",
      message: "Se eliminaron el correo y la contraseña de este equipo.",
      tone: "info",
    });

    // Quita también la configuración compartida de la nube.
    try {
      await borrarGmailEnNube();
      gmailCloudKnown = false;
      showToast({
        title: "Copia en la nube eliminada",
        message: "Ningún equipo usará ya esta cuenta de envío.",
        tone: "info",
      });
    } catch {
      showToast({
        title: "La copia en la nube sigue activa",
        message: "Sin conexión no se pudo eliminar. Vuelve a intentarlo con internet.",
        tone: "warning",
      });
    }
  } catch (error) {
    showToast({
      title: "No se pudo quitar",
      message: error instanceof Error ? error.message : String(error),
      tone: "error",
    });
  }
}

function pcMasterMarkup(): string {
  if (!isTauriRuntime()) {
    return '<span class="cell-muted">Solo en escritorio</span>';
  }

  const on = pcMasterEnabled ? " is-on" : "";
  const checked = pcMasterEnabled ? "true" : "false";

  return `
    <button
      class="ajustes__switch${on}"
      id="pc-master-toggle"
      type="button"
      role="switch"
      aria-checked="${checked}"
      aria-label="Activar este PC como PC Master"
    >
      <span class="ajustes__switch-knob" aria-hidden="true"></span>
    </button>
    <span class="cell-muted">${pcMasterEnabled ? "PC Master activo" : "PC Master desactivado"}</span>
  `;
}

async function togglePcMaster(panel: HTMLElement): Promise<void> {
  if (backupBusy) return;
  if (!isTauriRuntime()) {
    showToast({
      title: "No disponible en navegador",
      message: "Esta opción solo está disponible en la aplicación de escritorio.",
      tone: "warning",
    });
    return;
  }

  try {
    await setPcMaster(!pcMasterEnabled);
    pcMasterEnabled = !pcMasterEnabled;
    renderAjustes(panel);
    showToast({
      title: pcMasterEnabled ? "PC Master activado" : "PC Master desactivado",
      message: pcMasterEnabled
        ? "Este PC hará respaldos completos cada 15 minutos."
        : "Este PC ya no hará respaldos automáticos.",
      tone: pcMasterEnabled ? "success" : "info",
      icon: pcMasterEnabled ? "check" : "close",
    });

    // Publica el nuevo estado para que el resto de equipos vea quién es Master.
    try {
      await publishHeartbeatNow();
    } catch {
      /* sin red: se actualizará en el próximo heartbeat */
    }

    const panelAfter = document.getElementById(PANEL_ID);
    if (panelAfter) {
      await refreshDispositivos(panelAfter);
    }

    if (pcMasterEnabled) {
      // Al activar, hace una copia inmediata.
      await hacerBackup(panelAfter ?? panel);
    }
  } catch (error) {
    showToast({
      title: "No se pudo cambiar el estado",
      message: error instanceof Error ? error.message : String(error),
      tone: "error",
      icon: "close",
    });
  }
}

function backupStatusMarkup(): string {
  if (backupBusy) {
    return "Generando backup…";
  }

  const fecha = backupStats?.lastBackupAt
    ? new Date(backupStats.lastBackupAt * 1000).toLocaleString("es-CL", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : null;
  const tamano = formatBytes(backupStats?.sizeBytes);

  if (!backupStats || (backupStats.total === 0 && !fecha)) {
    return "Sin respaldo local todavía.";
  }

  if (backupStats.total === 0) {
    return `Respaldo ejecutado ${fecha} · sin documentos remotos${tamano ? ` · base local ${tamano}` : ""}.`;
  }

  return `${backupStats.total} registro(s) incluidos · última copia ${fecha}${tamano ? ` · base local ${tamano}` : ""}. Incluye también la base local y los PDF guardados.`;
}

async function hacerBackup(panel: HTMLElement, source: "local" | "cloud" = "local"): Promise<void> {
  if (backupBusy) return;
  backupBusy = true;
  renderAjustes(panel);

  try {
    // Refresca primero desde la web para tener el historial más reciente.
    await hacerBackupHistorial(source);
    backupStats = await getBackupStats();
    renderAjustes(panel);
    showToast({
      title: "Backup local creado",
      message: source === "local" ? "Los datos disponibles en este PC quedaron respaldados sin consultar la web." : "Los datos locales y de la nube quedaron guardados en Respaldos.",
      tone: "success",
      icon: "check",
    });
  } catch (error) {
    renderAjustes(panel);
    showToast({
      title: "No se pudo hacer el backup",
      message: error instanceof Error ? error.message : String(error),
      tone: "error",
      icon: "close",
    });
  } finally {
    backupBusy = false;
    renderAjustes(panel);
  }
}

async function limpiarBackup(panel: HTMLElement): Promise<void> {
  if (backupBusy) return;

  const confirmado = await showConfirmDialog({
    title: "¿Vaciar backup local?",
    message:
      "Se eliminarán todos los registros del SQLite local de este PC. Esta acción no se puede deshacer.",
    confirmText: "Vaciar backup",
    cancelText: "Cancelar",
    tone: "danger",
    icon: "close",
  });

  if (!confirmado) return;

  backupBusy = true;
  renderAjustes(panel);
  try {
    await limpiarBackupHistorial();
    backupStats = { total: 0, lastBackupAt: null };
    renderAjustes(panel);
    showToast({
      title: "Backup local vaciado",
      message: "Se eliminaron los registros del SQLite de este PC.",
      tone: "info",
    });
  } catch (error) {
    renderAjustes(panel);
    showToast({
      title: "No se pudo vaciar el backup",
      message: error instanceof Error ? error.message : String(error),
      tone: "error",
      icon: "close",
    });
  } finally {
    backupBusy = false;
    renderAjustes(panel);
  }
}

async function abrirCarpetaBackup(): Promise<void> {
  try {
    await revelarCarpetaBackup();
  } catch (err) {
    showToast({
      title: "No se pudo abrir la carpeta",
      message: String(err),
      icon: "close",
    });
  }
}

async function abrirCarpetaCopias(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const dir = await invoke<string>("get_documents_dir", { category: "backups" });
    await invoke("open_folder", { path: dir });
  } catch (err) {
    showToast({
      title: "No se pudo abrir la carpeta",
      message: String(err),
      icon: "close",
    });
  }
}

async function abrirCarpetaCotizaciones(): Promise<void> {
  try {
    await revelarCarpetaDocumentos("Cotizaciones");
  } catch (err) {
    showToast({
      title: "No se pudo abrir la carpeta",
      message: String(err),
      icon: "close",
    });
  }
}

async function abrirCarpetaOt(): Promise<void> {
  try {
    await revelarCarpetaDocumentos("OT");
  } catch (err) {
    showToast({
      title: "No se pudo abrir la carpeta",
      message: String(err),
      icon: "close",
    });
  }
}

/* ── Catálogos y categorías ── */

/** Restaura un respaldo JSON exportado por la app. Fusiona por ID. */
async function restaurarBackup(panel: HTMLElement): Promise<void> {
  if (backupBusy) return;
  if (!isTauriRuntime()) {
    showToast({
      title: "Solo en escritorio",
      message: "La restauración está disponible únicamente en la aplicación de escritorio.",
      tone: "warning",
    });
    return;
  }

  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".json,application/json";
  input.style.display = "none";
  document.body.appendChild(input);

  input.addEventListener("change", () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;

    void (async () => {
      try {
        const text = await file.text();
        const parsed: unknown = JSON.parse(text);
        if (!Array.isArray(parsed)) {
          throw new Error("El archivo no contiene una lista de solicitudes.");
        }

        const items = parsed.filter(
          (item) =>
            item &&
            typeof item === "object" &&
            typeof (item as { id?: unknown }).id === "string",
        );
        if (items.length === 0) {
          showToast({
            title: "Respaldo vacío",
            message: "El archivo no contiene registros con ID.",
            tone: "warning",
          });
          return;
        }

        const confirmado = await showConfirmDialog({
          title: "Restaurar respaldo",
          message: `Se fusionarán ${items.length} registro(s) con el respaldo local actual. Los registros con el mismo ID se actualizarán.`,
          confirmText: "Restaurar",
          cancelText: "Cancelar",
          tone: "warning",
        });
        if (!confirmado) return;

        backupBusy = true;
        renderAjustes(panel);
        try {
          const total = await conLoader(
            restaurarBackupHistorial(items, "merge"),
            "Restaurando respaldo…",
          );
          backupStats = await getBackupStats();
          renderAjustes(panel);
          showToast({
            title: "Respaldo restaurado",
            message: `Se importaron ${total} registro(s) al respaldo local.`,
            tone: "success",
            icon: "check",
          });
        } finally {
          backupBusy = false;
          renderAjustes(panel);
        }
      } catch (error) {
        showToast({
          title: "No se pudo restaurar",
          message: error instanceof Error ? error.message : String(error),
          tone: "error",
          icon: "close",
        });
      }
    })();
  });

  input.click();
}

async function exportarBackup(
  panel: HTMLElement,
  formato: "csv" | "json",
): Promise<void> {
  if (backupBusy) return;
  backupBusy = true;
  renderAjustes(panel);
  try {
    const ruta = await exportarBackupHistorial(formato);
    await revelarExportacion(ruta);
    renderAjustes(panel);
    showToast({
      title: `Historial exportado (${formato.toUpperCase()})`,
      message: "Se abrió la carpeta con el archivo exportado.",
      tone: "success",
      icon: "check",
    });
  } catch (error) {
    renderAjustes(panel);
    showToast({
      title: "No se pudo exportar",
      message: error instanceof Error ? error.message : String(error),
      tone: "error",
      icon: "close",
    });
  } finally {
    backupBusy = false;
    renderAjustes(panel);
  }
}

/** Estado local de Ajustes (llavero/SQLite). Nunca depende de la red. */
async function loadLocalAjustesState(): Promise<void> {
  if (isTauriRuntime()) {
    try {
      autostart = await invoke<boolean>("get_autostart");
    } catch {
      autostart = null;
    }
    try {
      const [email, pass] = await Promise.all([getGmailEmail(), getGmailPassword()]);
      gmailEmail = email;
      gmailPassword = pass;
      gmailConfigured = email.length > 0 && pass.length > 0;
    } catch {
      gmailConfigured = false;
      gmailEmail = "";
      gmailPassword = "";
    }
    backupStats = await getBackupStats();
    pcMasterEnabled = await getPcMaster();
  } else {
    autostart = null;
    gmailConfigured = false;
    backupStats = { total: 0, lastBackupAt: null };
    pcMasterEnabled = false;
  }
}

/** Re-renderiza el panel salvo que el usuario esté escribiendo en Correo. */
function refreshAjustesPanel(panel: HTMLElement): void {
  if (activeTab === "correo") {
    const active = document.activeElement;
    if (active instanceof HTMLElement && panel.contains(active) && active.closest("input")) {
      return;
    }
  }
  renderAjustes(panel);
}

/**
 * Estado remoto (folios, dispositivos y Gmail en la nube) en segundo plano:
 * agrupa todas las peticiones en un solo lote, deduplica llamadas concurrentes
 * y re-renderiza el panel a lo sumo UNA vez (solo si algo cambió).
 */
async function refreshRemoteAjustes(
  panel: HTMLElement,
  force = false,
): Promise<void> {
  if (remoteRefreshInFlight) {
    return remoteRefreshInFlight;
  }

  if (
    !force &&
    lastRemoteRefreshAt > 0 &&
    Date.now() - lastRemoteRefreshAt < REMOTE_REFRESH_MIN_GAP_MS
  ) {
    return;
  }

  remoteRefreshInFlight = (async () => {
    const prevSnapshot = JSON.stringify({
      foliosState,
      foliosOffline,
      dispositivosState,
      dispositivosOffline,
      gmailEmail,
      gmailConfigured,
      shareGmailCloud,
      gmailCloudKnown,
    });

    const tauri = isTauriRuntime();
    const [folios, dispositivos, cloudGmail] = await Promise.all([
      getEstadoFolios(),
      getDispositivos(),
      tauri ? obtenerGmailConfigWeb(true).catch(() => null) : Promise.resolve(null),
    ]);

    if (folios.ok && folios.data) {
      foliosState = folios.data;
      foliosOffline = false;
    } else {
      foliosState = null;
      foliosOffline = true;
    }

    if (dispositivos.ok && dispositivos.data) {
      dispositivosState = dispositivos.data.devices;
      dispositivosOffline = false;
    } else {
      dispositivosOffline = true;
    }

    if (tauri && cloudGmail && cloudGmail.ok) {
      gmailCloudKnown = true;
      const compartida = Boolean(cloudGmail.data?.configured);
      shareGmailCloud = compartida;

      if (compartida && cloudGmail.data?.email) {
        const remoteEmail = cloudGmail.data.email;
        const remotePass = cloudGmail.data.password ?? "";
        try {
          if (remoteEmail !== gmailEmail) {
            await setGmailEmail(remoteEmail);
            gmailEmail = remoteEmail;
          }
          if (remotePass && remotePass !== gmailPassword) {
            await setGmailPassword(remotePass);
            gmailPassword = remotePass;
          }
          gmailConfigured = gmailEmail.length > 0 && gmailPassword.length > 0;
        } catch {
          /* llavero no disponible */
        }
      }
    }

    lastRemoteRefreshAt = Date.now();

    const nextSnapshot = JSON.stringify({
      foliosState,
      foliosOffline,
      dispositivosState,
      dispositivosOffline,
      gmailEmail,
      gmailConfigured,
      shareGmailCloud,
      gmailCloudKnown,
    });

    if (nextSnapshot !== prevSnapshot) {
      refreshAjustesPanel(panel);
    }
  })().finally(() => {
    remoteRefreshInFlight = null;
  });

  return remoteRefreshInFlight;
}

async function refreshDispositivos(panel: HTMLElement): Promise<void> {
  const result = await getDispositivos();

  if (result.ok && result.data) {
    dispositivosState = result.data.devices;
    dispositivosOffline = false;
  } else {
    dispositivosOffline = true;
  }

  refreshAjustesPanel(panel);
}

async function loadAjustes(force = false): Promise<void> {
  if (loadAjustesInFlight && !force) {
    return loadAjustesInFlight;
  }

  const panel = document.getElementById(PANEL_ID);
  if (!panel) return;

  // Si ya se cargó una vez y el panel sigue montado, no lo destruimos ni
  // re-renderizamos al volver a Ajustes: solo refrescamos en segundo plano si
  // venció el cooldown (y únicamente re-renderizamos si algún dato cambió).
  if (loadedOnce && !force) {
    if (!panel.querySelector(".ajustes")) {
      renderAjustes(panel);
    }
    void refreshRemoteAjustes(panel, false);
    return;
  }

  loadAjustesInFlight = (async () => {
    if (!loadedOnce) {
      panel.innerHTML = `
        <div class="ajustes ajustes--redesigned">
          ${renderLoadingState("Cargando ajustes…", "settings")}
        </div>
      `;
    }

    // 1) Estado local primero: el panel se ve al instante, incluso sin conexión.
    await loadLocalAjustesState();
    loadedOnce = true;
    renderAjustes(panel);

    // 2) Estado remoto en segundo plano (un solo lote, un solo re-render si cambia).
    void refreshRemoteAjustes(panel, force);
  })().finally(() => {
    loadAjustesInFlight = null;
  });

  return loadAjustesInFlight;
}

/** Guarda desde qué número arrancan las próximas cotizaciones y OT. */
async function guardarFolios(panel: HTMLElement, form: HTMLElement): Promise<boolean> {
  if (foliosSaving) return false;

  const cotizacionInput = form.querySelector<HTMLInputElement>("#folio-cotizacion");
  const otInput = form.querySelector<HTMLInputElement>("#folio-ot");
  const cotizacion = (cotizacionInput?.value ?? "").trim();
  const ot = (otInput?.value ?? "").trim();

  const error = form.querySelector<HTMLElement>("[data-folios-error]")!;
  if (!cotizacion || !ot) {
    error.textContent = "Indica la próxima cotización y la próxima OT.";
    error.hidden = false;
    showToast({
      title: "Completa la numeración",
      message: "Indica la próxima cotización y la próxima OT.",
      tone: "warning",
      icon: "alertCircle",
    });
    return false;
  }

  foliosSaving = true;

  // Aviso previo: si los números ya están en uso, se confirma antes de guardar.
  const preview = await verificarFoliosOcupados({ cotizacion, ot });
  const advertencias = preview.ok && preview.data ? preview.data.advertencias : [];

  if (advertencias.length > 0) {
    const continuar = await showConfirmDialog({
      title: "Número ya en uso",
      message: `${advertencias.join(" ")} ¿Quieres guardarlo igualmente?`,
      confirmText: "Guardar igualmente",
      cancelText: "Cancelar",
      tone: "warning",
      icon: "alertCircle",
    });

    if (!continuar) {
      foliosSaving = false;
      return false;
    }
  }

  const result = await conLoader(
    setEstadoFolios({ cotizacion, ot }),
    "Guardando numeración…",
  );
  foliosSaving = false;

  if (result.ok && result.data) {
    foliosState = result.data;
    foliosOffline = false;
    renderAjustes(panel);

    const advertencias = result.data.advertencias ?? [];

    if (advertencias.length > 0) {
      showToast({
        title: "Numeración guardada con advertencia",
        message: advertencias.join(" "),
        tone: "warning",
        icon: "alertCircle",
        durationMs: 7000,
      });
    } else {
      showToast({
        title: "Numeración actualizada",
        message: `Próxima cotización: ${result.data.cotizacion.folio} · Próxima OT: ${result.data.ot.folio}`,
        tone: "success",
        icon: "check",
        durationMs: 5000,
      });
    }
    return true;
  }

  error.textContent = result.error ?? "No se pudo guardar la numeración. Inténtalo nuevamente.";
  error.hidden = false;
  showToast({
    title: "No se pudo guardar la numeración",
    message: result.error ?? "Sin respuesta de la web.",
    tone: "error",
    icon: "close",
    durationMs: 6000,
  });
  return false;
}

/** Busca y elimina duplicados legados de cotizaciones. */
async function revisarDuplicados(): Promise<void> {
  const preview = await conLoader(
    limpiarSolicitudesDuplicadas(false),
    "Buscando duplicados…",
  );

  if (!preview.ok || !preview.data) {
    showToast({
      title: "No se pudo revisar",
      message: preview.error ?? "Sin respuesta de la web.",
      tone: "error",
      icon: "close",
    });
    return;
  }

  const grupos = preview.data.groups.filter((grupo) => grupo.removals.length > 0);
  const total = grupos.reduce((suma, grupo) => suma + grupo.removals.length, 0);

  if (total === 0) {
    showToast({
      title: "Sin duplicados",
      message: "No se encontraron cotizaciones repetidas.",
      tone: "success",
      icon: "check",
    });
    return;
  }

  const confirmado = await showConfirmDialog({
    title: `¿Eliminar ${total} duplicado${total === 1 ? "" : "s"}?`,
    message:
      `Se conservará un documento por cada grupo y se eliminarán ${total} ` +
      "copias. Esta acción no se puede deshacer.",
    confirmText: "Sí, eliminar",
    cancelText: "Cancelar",
    tone: "danger",
  });
  if (!confirmado) return;

  const result = await conLoader(
    limpiarSolicitudesDuplicadas(true),
    "Eliminando duplicados…",
  );

  if (!result.ok || !result.data) {
    showToast({
      title: "No se pudieron eliminar",
      message: result.error ?? "Sin respuesta de la web.",
      tone: "error",
      icon: "close",
    });
    return;
  }

  showToast({
    title: "Duplicados eliminados",
    message: `Se eliminaron ${result.data.deletedCount} documento${
      result.data.deletedCount === 1 ? "" : "s"
    }.`,
    tone: "success",
    icon: "check",
  });

  void refreshSolicitudes({ silent: true });
}

async function toggleAutostart(): Promise<void> {
  if (!isTauriRuntime()) {
    showToast({
      title: "No disponible en navegador",
      message: "Esta opción solo está disponible en la aplicación de escritorio.",
      tone: "warning",
    });
    return;
  }

  try {
    const current = await invoke<boolean>("get_autostart");
    await invoke<void>("set_autostart", { enabled: !current });

    autostart = !current;
    const panel = document.getElementById(PANEL_ID);
    if (panel) renderAjustes(panel);
  } catch (error) {
    showToast({
      title: "No se pudo cambiar el autostart",
      message: error instanceof Error ? error.message : String(error),
      tone: "error",
    });
  }
}

function abrirPerfilModal(
  operador?: OperadorAdmin,
): Promise<{ nombre: string; color: string } | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "precio-dialog catalogo-editor";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", operador ? "Editar perfil" : "Nuevo perfil");

    overlay.innerHTML = `
      <div class="precio-dialog__panel">
        <header class="precio-dialog__header">
          <div class="precio-dialog__head">
            <h3 class="precio-dialog__title">${operador ? "Editar perfil" : "Nuevo perfil"}</h3>
            <p class="precio-dialog__product">Nombre y color del perfil de revisión.</p>
          </div>
          <button type="button" class="app-close-btn precio-dialog__close" data-close aria-label="Cerrar" title="Cerrar">${renderIcon("x", { size: 18 })}</button>
        </header>
        <div class="precio-dialog__body">
          <label class="precio-dialog__field">
            <span class="precio-dialog__label">Nombre</span>
            <input class="editar-producto__input" type="text" data-perfil-nombre maxlength="80" value="${escapeHtml(operador?.nombre ?? "")}" placeholder="Ej. Camila" />
          </label>
          <label class="precio-dialog__field">
            <span class="precio-dialog__label">Color</span>
            <input class="form-input" type="color" data-perfil-color value="${escapeHtml(operador?.color ?? "#E8873A")}" style="max-width:120px;padding:4px;" />
          </label>
        </div>
        <footer class="precio-dialog__footer">
          <button type="button" class="btn btn--secondary" data-close>Cancelar</button>
          <button type="button" class="btn btn--primary" data-ok>Guardar</button>
        </footer>
      </div>`;

    const close = (value: { nombre: string; color: string } | null): void => {
      document.removeEventListener("keydown", onKey);
      overlay.remove();
      resolve(value);
    };
    const save = (): void => {
      const nombre = overlay.querySelector<HTMLInputElement>("[data-perfil-nombre]")?.value.trim() ?? "";
      const color = overlay.querySelector<HTMLInputElement>("[data-perfil-color]")?.value ?? "#E8873A";
      if (!nombre) {
        showToast({ title: "Falta el nombre", message: "Escribe un nombre para el perfil.", tone: "warning" });
        return;
      }
      close({ nombre, color });
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") close(null);
      if (event.key === "Enter") { event.preventDefault(); save(); }
    };

    overlay.querySelectorAll("[data-close]").forEach((btn) => btn.addEventListener("click", () => close(null)));
    overlay.querySelector("[data-ok]")?.addEventListener("click", save);
    document.addEventListener("keydown", onKey);
    document.body.appendChild(overlay);
    setTimeout(() => overlay.querySelector<HTMLInputElement>("[data-perfil-nombre]")?.focus(), 60);
  });
}

async function cargarPerfilesAdmin(panel: HTMLElement): Promise<void> {
  const host = panel.querySelector<HTMLElement>("[data-equipo-list]");
  if (!host) return;

  const result = await listarOperadoresAdmin();
  if (!result.ok || !result.data) {
    host.innerHTML = `<span class="ajustes__item-hint">No se pudieron cargar los perfiles.</span>`;
    return;
  }

  const operadores = result.data.operadores;
  if (operadores.length === 0) {
    host.innerHTML = `<span class="ajustes__item-hint">Sin perfiles. Crea el primero.</span>`;
    return;
  }

  host.innerHTML = operadores
    .map(
      (operador) => `
      <div class="ajustes__item">
        <span class="ajustes__operador-avatar" style="--operador-color:${escapeHtml(operador.color)}" aria-hidden="true">${escapeHtml(initials(operador.nombre))}</span>
        <div class="ajustes__item-info">
          <div class="ajustes__item-title-row">
            <span class="ajustes__item-title">${escapeHtml(operador.nombre)}</span>
            <span class="status-text ${operador.activo ? "status-text--done" : "status-text--error"}">${operador.activo ? "Activo" : "Inactivo"}</span>
          </div>
          <span class="ajustes__item-hint">Perfil de revisión</span>
        </div>
        <div class="ajustes__item-actions">
          <button class="btn btn--secondary btn--sm" type="button" data-perfil-editar="${escapeHtml(operador.id)}">Editar</button>
          <button class="btn btn--secondary btn--sm" type="button" data-perfil-toggle="${escapeHtml(operador.id)}" data-activo="${operador.activo}">
            ${operador.activo ? "Desactivar" : "Reactivar"}
          </button>
        </div>
      </div>`,
    )
    .join("");

  host.querySelectorAll<HTMLButtonElement>("[data-perfil-editar]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const operador = operadores.find((entry) => entry.id === btn.dataset.perfilEditar);
      if (!operador) return;
      const cambios = await abrirPerfilModal(operador);
      if (!cambios) return;
      btn.disabled = true;
      const res = await actualizarOperadorAdmin(operador.id, cambios);
      btn.disabled = false;
      if (!res.ok) {
        showToast({ title: "No se pudo guardar", message: res.error ?? "Inténtalo de nuevo.", tone: "error" });
        return;
      }
      showToast({
        title: "Perfil actualizado",
        message: `${cambios.nombre} quedó guardado.`,
        tone: "success",
        icon: "check",
      });
      void cargarPerfilesAdmin(panel);
    });
  });

  host.querySelectorAll<HTMLButtonElement>("[data-perfil-toggle]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.perfilToggle ?? "";
      const activo = btn.dataset.activo === "true";
      const operador = operadores.find((entry) => entry.id === id);

      if (activo) {
        const confirmado = await showConfirmDialog({
          title: "¿Desactivar perfil?",
          message: `${operador?.nombre ?? "Este perfil"} dejará de aparecer en la pantalla de selección. Su historial de revisiones se conserva.`,
          confirmText: "Desactivar",
          cancelText: "Cancelar",
          tone: "danger",
        });
        if (!confirmado) return;
      }

      btn.disabled = true;
      const res = activo
        ? await eliminarOperadorAdmin(id)
        : await actualizarOperadorAdmin(id, { activo: true });
      btn.disabled = false;
      if (!res.ok) {
        showToast({ title: "No se pudo actualizar", message: res.error ?? "Inténtalo de nuevo.", tone: "error" });
        return;
      }
      showToast({
        title: activo ? "Perfil desactivado" : "Perfil reactivado",
        message: activo
          ? `${operador?.nombre ?? "El perfil"} ya no aparecerá al iniciar sesión.`
          : `${operador?.nombre ?? "El perfil"} vuelve a estar disponible.`,
        tone: "success",
        icon: "check",
      });
      void cargarPerfilesAdmin(panel);
    });
  });
}

async function cargarSiteMode(panel: HTMLElement): Promise<void> {
  const host = panel.querySelector<HTMLElement>("[data-site-mode-card]");
  if (!host) return;

  const result = await obtenerSiteMode();
  if (!result.ok || !result.data) {
    host.innerHTML = `<span class="ajustes__item-hint">No se pudo consultar el estado del sitio.</span>`;
    return;
  }

  const { mode, persistent } = result.data;
  host.innerHTML = `
    <div class="ajustes__item">
      <div class="ajustes__item-info">
        <div class="ajustes__item-title-row">
          <span class="ajustes__item-title">Estado público</span>
          <span class="status-text ${mode === "live" ? "status-text--done" : "status-text--pending"}">${mode === "live" ? "Publicado" : "Muy pronto"}</span>
        </div>
        <span class="ajustes__item-hint">
          ${mode === "live" ? "Cualquier visitante puede ver el sitio." : "El sitio muestra la pantalla de “Muy pronto” al público."}
          ${persistent ? "" : " Falta configurar Upstash Redis en la web para guardar cambios."}
        </span>
      </div>
      <div class="ajustes__item-actions">
        <button class="btn btn--secondary btn--sm" type="button" data-site-mode="live" ${mode === "live" ? "disabled" : ""}>Publicar</button>
        <button class="btn btn--secondary btn--sm" type="button" data-site-mode="construction" ${mode === "construction" ? "disabled" : ""}>Muy pronto</button>
      </div>
    </div>`;

  host.querySelectorAll<HTMLButtonElement>("[data-site-mode]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const next = btn.dataset.siteMode as SiteMode | undefined;
      if (!next) return;

      const confirmado = await showConfirmDialog({
        title: next === "live" ? "¿Publicar el sitio?" : "¿Mostrar “Muy pronto”?",
        message:
          next === "live"
            ? "El sitio quedará visible para cualquier visitante en internet."
            : "El sitio dejará de ser visible y mostrará la pantalla de “Muy pronto”.",
        confirmText: next === "live" ? "Publicar sitio" : "Poner en muy pronto",
        cancelText: "Cancelar",
        tone: next === "live" ? "warning" : "danger",
      });
      if (!confirmado) return;

      btn.disabled = true;
      const res = await guardarSiteMode(next);
      if (!res.ok) {
        btn.disabled = false;
        showToast({ title: "No se pudo cambiar el sitio", message: res.error ?? "Inténtalo de nuevo.", tone: "error" });
        return;
      }
      showToast({
        title: next === "live" ? "Sitio publicado" : "Sitio en “Muy pronto”",
        message: next === "live" ? "La web ya es visible." : "La web mostrará la pantalla de espera.",
        tone: "success",
      });
      void cargarSiteMode(panel);
    });
  });
}

async function cargarEquiposAdmin(panel: HTMLElement): Promise<void> {
  const host = panel.querySelector<HTMLElement>("[data-equipos-admin]");
  if (!host) return;

  const result = await getDispositivos();
  if (!result.ok || !result.data) {
    host.innerHTML = `<span class="ajustes__item-hint">No se pudieron consultar los equipos.</span>`;
    return;
  }

  const devices = result.data.devices;
  if (devices.length === 0) {
    host.innerHTML = `<span class="ajustes__item-hint">Sin equipos registrados.</span>`;
    return;
  }

  host.innerHTML = devices
    .map((device) => {
      const nombre = device.alias || device.hostname || device.instanceId || "Equipo sin nombre";
      return `<div class="ajustes__master-item" style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:6px 0;">
        <span><strong>${escapeHtml(nombre)}</strong> · ${device.connected ? "conectado" : `sin señal ${relativeTime(device.secondsSinceLastSeen)}`}${device.version ? ` · v${escapeHtml(device.version)}` : ""}</span>
        <button class="btn btn--secondary btn--sm" type="button" data-equipo-alias="${escapeHtml(device.key)}" data-alias="${escapeHtml(device.alias ?? "")}">Renombrar</button>
      </div>`;
    })
    .join("");

  host.querySelectorAll<HTMLButtonElement>("[data-equipo-alias]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const alias = await showPromptDialog({
        title: "Nombre del equipo",
        fieldLabel: "Alias",
        message: "Nombre visible en el panel y en los avisos.",
        defaultValue: btn.dataset.alias ?? "",
        placeholder: "Ej. PC Taller",
        confirmText: "Guardar",
        multiline: false,
      });
      if (alias === null) return;
      const res = await renombrarEquipo(btn.dataset.equipoAlias ?? "", alias.trim() || null);
      if (!res.ok) {
        showToast({ title: "No se pudo renombrar", message: res.error ?? "Inténtalo de nuevo.", tone: "error" });
        return;
      }
      void cargarEquiposAdmin(panel);
    });
  });
}

async function cargarFcmAdmin(panel: HTMLElement): Promise<void> {
  const host = panel.querySelector<HTMLElement>("[data-fcm-admin]");
  if (!host) return;

  const result = await listarFcmDevices();
  if (!result.ok || !result.data) {
    host.innerHTML = `<span class="ajustes__item-hint">No se pudieron consultar los dispositivos móviles.</span>`;
    return;
  }

  const devices = result.data.devices as FcmDeviceRemoto[];
  const recientes = devices.slice(0, 4);
  host.innerHTML = `
    <span class="ajustes__item-hint">${devices.length} dispositivo(s) registrado(s) para notificaciones.</span>
    ${recientes.map((device) => `<div class="ajustes__master-item"><strong>${escapeHtml(device.deviceModel ?? device.platform ?? "Móvil")}</strong> · ${escapeHtml(device.app)} ${device.appVersion ? `v${escapeHtml(device.appVersion)}` : ""} · ${device.lastSeenAt ? formatoFechaHora(new Date(device.lastSeenAt)) : "sin registro"}</div>`).join("")}
    <div class="ajustes__item-actions" style="margin-top:10px;">
      <button class="btn btn--secondary btn--sm" type="button" data-fcm-limpiar="stale">Limpiar +30 días</button>
      <button class="btn btn--secondary btn--sm" type="button" data-fcm-limpiar="all">Eliminar todos</button>
    </div>`;

  host.querySelectorAll<HTMLButtonElement>("[data-fcm-limpiar]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const todos = btn.dataset.fcmLimpiar === "all";
      const confirmado = await showConfirmDialog({
        title: todos ? "¿Eliminar todos los dispositivos?" : "¿Limpiar dispositivos antiguos?",
        message: todos
          ? "Se eliminarán todos los registros de notificaciones móviles."
          : "Se eliminarán los dispositivos sin señal por más de 30 días.",
        confirmText: todos ? "Eliminar todos" : "Limpiar",
        tone: "danger",
      });
      if (!confirmado) return;
      const res = await eliminarFcmDevices(todos ? { all: true } : { staleDays: 30 });
      if (!res.ok) {
        showToast({ title: "No se pudo limpiar", message: res.error ?? "Inténtalo de nuevo.", tone: "error" });
        return;
      }
      showToast({ title: "Dispositivos eliminados", message: `${res.data?.deleted ?? 0} registro(s) eliminado(s).`, tone: "success" });
      void cargarFcmAdmin(panel);
    });
  });
}

export async function runAjustes(): Promise<void> {
  await loadAjustes();

  if (!ajustesFocusWired) {
    ajustesFocusWired = true;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") return;
      if (getLastView() !== "ajustes") return;
      const panel = document.getElementById(PANEL_ID);
      if (panel && loadedOnce) void refreshRemoteAjustes(panel, false);
    });
  }
}
