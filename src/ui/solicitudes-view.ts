import { renderLoadingState } from "./loading-state";
import { openSupportContact } from "./support-contact";
import type { SolicitudRemota } from "../lib/web-api";
import {
  avanzarEstadoSolicitud,
  getSolicitudDate,
  isSolicitudPendiente,
  subscribeSolicitudes,
  aprobarCotizacion,
  aprobarMantencion,
  rechazarCotizacion,
  eliminarSolicitudRemota,
  actualizarCotizacionRemota,
  type SolicitudesState,
} from "../services/solicitudes";
import {
  obtenerCotizacionPdf,
  invalidarCotizacionPdf,
  invalidarOrdenTrabajoPdf,
  type CotizacionPdf,
} from "../services/cotizacion-pdf";
import { openPdfViewer } from "./pdf-viewer";
import { abrirPdfConMonedas, choosePdfMoneda } from "./pdf-currency";
import { showToast } from "./toast";
import { toastEmailError, toastPdfError } from "./toast-messages";
import { renderIcon, type IconName } from "./icons";
import { setNavBadge } from "./sidebar";
import { openContextMenu, type ContextMenuItem } from "./context-menu";
import { editarFechaCreacion } from "./date-edit";
import { attachMiddleDelete } from "./middle-delete";
import { attachSelectableRow, setBulkActions, isViewActive, toastResumenBulk } from "./multi-select";
import { openNuevaCotizacion } from "./nueva-cotizacion";
import { documentContactItems } from "./document-contact";
import { enviarWhatsAppPdf } from "../lib/contact";
import { getGmailEmail, enviarCorreo } from "../lib/email";
import { showConfirmDialog, showPromptDialog } from "./confirm-dialog";
import { compartirPdf } from "./pdf-share";
import { conLoader } from "./loader";
import { renderRowsChunked, scrollActualContenido } from "./chunk-render";
import { openSoporteModal, formatIssueCategory } from "./soporte-modal";
import { pageSlice, renderPagination, resetPage, setPage, PAGE_SIZE } from "./pagination";
import { registerFocusRevealer, focusSolicitud, type VistaConFoco } from "./focus";
import { origenLabel, origenSolicitud } from "../lib/origen-solicitud";
import { sortNewestFirst, parseTimestampMs } from "../lib/recency";
import { coincideBusquedaSolicitud } from "../lib/solicitud-search";
import { kvGet, kvSet } from "../lib/kv";
import { estadoRevisionVisible, registrarPrimeraRevision } from "../lib/revision";
import { getOperadorSesion } from "../lib/operador";
import { isTauriDev } from "../lib/runtime";

/* ── Utilidades ── */

function escapeHtml(value: unknown): string {
  const entities: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };

  return String(value ?? "").replace(
    /[&<>"']/g,
    (char) => entities[char] ?? char,
  );
}

function formatFecha(date: Date | null): string {
  if (!date) return "—";

  return date.toLocaleDateString("es-CL", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function isToday(date: Date | null): boolean {
  if (!date) return false;

  const now = new Date();
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  );
}

function isThisWeek(date: Date | null): boolean {
  if (!date) return false;

  const now = Date.now();
  const weekMs = 7 * 24 * 60 * 60 * 1000;
  const time = date.getTime();

  return time <= now && now - time <= weekMs;
}

function isThisMonth(date: Date | null): boolean {
  if (!date) return false;

  const now = new Date();
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth()
  );
}

async function confirmarYEliminar(id: string, descripcion: string): Promise<void> {
  const confirmado = await showConfirmDialog({
    title: "¿Eliminar solicitud?",
    message: `Se eliminará permanentemente ${descripcion}. Esta acción no se puede deshacer.`,
    confirmText: "Sí, eliminar",
    cancelText: "Cancelar",
    tone: "danger",
  });
  if (!confirmado) return;

  await ejecutarBorradoSolicitud(id);
}

function vistaDeOcupante(info: {
  enOT: boolean;
  esMantenimiento: boolean;
  estado: string | null;
}): VistaConFoco {
  if (info.esMantenimiento) return "soporte";
  if (
    info.enOT ||
    ["aprobada_ot", "en_produccion", "terminada", "entregada"].includes(
      String(info.estado ?? ""),
    )
  ) {
    return "ot";
  }
  return "cotizaciones";
}

/** Describe al ocupante de un número usando la copia local. */
function describirOcupanteLocal(item: SolicitudRemota, excluir?: string): string {
  const nombre =
    typeof item.clientName === "string" && item.clientName.trim()
      ? item.clientName.trim()
      : "otra solicitud";
  const referencias = [item.folio, item.folioOt]
    .map((value) => String(value ?? "").trim())
    .filter((value) => value.length > 0 && value !== excluir);

  return referencias.length > 0
    ? `${nombre} (${referencias.join(" · ")})`
    : nombre;
}

/** Cambia el número manual (CO / CM) de una cotización desde el menú contextual. */
async function cambiarNumeroCotizacion(
  item: SolicitudRemota,
  tipo: "cotizacion" | "mantencion" = "cotizacion",
): Promise<void> {
  const esMantencion = tipo === "mantencion" || item.esMantenimiento === true;
  const prefijo = esMantencion ? "CM" : "CO";
  const etiqueta = esMantencion ? "mantención" : "cotización";
  const actual = String(item.folio ?? "").replace(/\D/g, "");
  const valor = await showPromptDialog({
    title: `Cambiar número de ${etiqueta}`,
    fieldLabel: `Número de ${etiqueta}`,
    message: `Escribe solo el número. Se guardará con el formato ${prefijo} 00000.`,
    placeholder: "Ej: 1286",
    defaultValue: actual,
    confirmText: "Guardar número",
    cancelText: "Cancelar",
    tone: "info",
    icon: "fileText",
    multiline: false,
    inputMode: "numeric",
  });
  if (valor === null) return;

  const numero = valor.replace(/\D/g, "");
  const id = String(item.id ?? "");
  if (!numero || Number(numero) < 1 || !id) {
    showToast({
      title: "Número inválido",
      message: `Ingresa un número de ${etiqueta} válido.`,
      tone: "warning",
    });
    return;
  }

  if (Number(numero) === Number(actual) && actual) {
    return;
  }

  // Aviso inmediato con la copia local (el servidor vuelve a validar).
  const folioSolicitado = `${prefijo} ${String(Number(numero)).padStart(5, "0")}`;
  const ocupante = lastCotizacionesState?.cotizaciones.find(
    (entry) =>
      entry.id !== item.id &&
      String(entry.folio ?? entry.id ?? "").trim() === folioSolicitado,
  );

  if (ocupante) {
    showToast({
      title: "Número en uso",
      message: `El número ${folioSolicitado} ya está en uso por ${describirOcupanteLocal(
        ocupante,
        folioSolicitado,
      )}. Elige otro.`,
      tone: "warning",
      durationMs: 7000,
    });
    focusSolicitud(
      vistaDeOcupante({
        enOT: ocupante.enOT === true,
        esMantenimiento: ocupante.esMantenimiento === true,
        estado: typeof ocupante.estado === "string" ? ocupante.estado : null,
      }),
      String(ocupante.id),
    );
    return;
  }

  const res = await conLoader(
    actualizarCotizacionRemota(id, { numeroCotizacion: numero }),
    "Actualizando número…",
  );
  if (!res.ok) {
    if (res.ocupante) {
      focusSolicitud(
        vistaDeOcupante({
          enOT: res.ocupante.enOT,
          esMantenimiento: res.ocupante.esMantenimiento,
          estado: res.ocupante.estado,
        }),
        res.ocupante.id,
      );
      showToast({
        title: "Número en uso",
        message: res.error ?? "Ese número ya está en uso. Elige otro.",
        tone: "warning",
        durationMs: 7000,
      });
    } else {
      showToast({
        title: "No se pudo cambiar el número",
        message: res.error ?? "Inténtalo de nuevo.",
        tone: "error",
      });
    }
    return;
  }

  invalidarCotizacionPdf(id);
  invalidarOrdenTrabajoPdf(id);
}

/** Borrado sin confirmación (usado por el borrado múltiple). */
async function ejecutarBorradoSolicitud(id: string): Promise<void> {
  const result = await conLoader(
    eliminarSolicitudRemota(id),
    "Eliminando…",
  );
  if (!result.ok) {
    showToast({
      title: "Error al eliminar",
      message: result.error ?? "No se pudo eliminar la solicitud.",
      tone: "error",
    });
  }
}

/* ── Stats y estados ── */

interface StatCard {
  label: string;
  value: string;
  icon: IconName;
  tone?: "accent" | "success" | "warning" | "info";
  hint?: string;
}

function statIconClass(tone?: StatCard["tone"]): string {
  if (!tone) return "stat-card__icon";
  return `stat-card__icon stat-card__icon--${tone}`;
}

function renderStats(containerId: string, cards: StatCard[]): void {
  const el = document.getElementById(containerId);
  if (!el) return;

  el.innerHTML = cards
    .map(
      (card) => `
      <article class="stat-card">
        <div class="${statIconClass(card.tone)}" aria-hidden="true">${renderIcon(card.icon, { size: 22 })}</div>
        <div class="stat-card__body">
          <div class="stat-card__label">${card.label}</div>
          <div class="stat-card__value${card.tone ? ` stat-card__value--${card.tone}` : ""}">${card.value}</div>
          ${card.hint ? `<div class="stat-card__hint">${card.hint}</div>` : ""}
        </div>
      </article>`,
    )
    .join("");
}

const ESTADO_LABELS: Record<string, string> = {
  pendiente: "Pendiente",
  en_revision: "En revisión",
  en_cotizacion: "En cotización",
  aprobada: "Aprobada",
  aprobada_ot: "Aprobada (OT)",
  rechazada: "Rechazada",
  completada: "Completada",
  abierta: "Abierta",
  en_curso: "En curso",
  resuelta: "Resuelta",
  cerrada: "Cerrada",
};

function estadoTextoClass(estado: string): string {
  switch (estado) {
    case "aprobada":
    case "aprobada_ot":
    case "completada":
    case "resuelta":
    case "cerrada":
      return "status-text status-text--done";
    case "en_cotizacion":
    case "en_curso":
      return "status-text status-text--progress";
    case "rechazada":
      return "status-text status-text--error";
    default:
      return "status-text status-text--pending";
  }
}

function getEstado(item: SolicitudRemota, fallback: string): string {
  return typeof item.estado === "string" && item.estado.trim()
    ? item.estado
    : fallback;
}

function estadoTexto(item: SolicitudRemota, fallback: string): string {
  const estado = getEstado(item, fallback);
  const label =
    typeof item.cotizacionEstadoLabel === "string" &&
      item.cotizacionEstadoLabel.trim()
      ? item.cotizacionEstadoLabel
      : (ESTADO_LABELS[estado] ?? estado);

  return `<span class="${estadoTextoClass(estado)}">${escapeHtml(label)}</span>`;
}

/** El estado de negocio y la primera apertura local se muestran por separado. */
function estadoConRevisionHtml(item: SolicitudRemota): string {
  const estadoHtml = estadoTexto(item, "pendiente");
  const revision = estadoRevisionVisible(item);
  if (!revision.etiqueta) return estadoHtml;
  return `<span class="estado-revision"><span class="estado-revision__estado">${estadoHtml}</span><span class="estado-revision__visto" title="Primera apertura confirmada">${escapeHtml(revision.etiqueta)}</span></span>`;
}

/* ── Estados de panel (cargando / error / vacío) ── */

function renderPanelMessage(
  containerId: string,
  title: string,
  text: string,
  loading = false,
): void {
  const el = document.getElementById(containerId);
  if (!el) return;

  if (loading) {
    el.innerHTML = renderLoadingState(title);
    return;
  }

  el.innerHTML = `
    <div class="empty-state">
      <div class="empty-state__icon" aria-hidden="true">
        ${renderIcon("information", { size: 26 })}
      </div>
      <h2 class="empty-state__title">${escapeHtml(title)}</h2>
      <p class="empty-state__text">${escapeHtml(text)}</p>
    </div>
  `;
}

/* ── Cotizaciones ── */

function resumirProductos(item: SolicitudRemota): string {
  if (!Array.isArray(item.products) || item.products.length === 0) {
    return "—";
  }

  const names = item.products
    .map((product) =>
      product && typeof product === "object" && "name" in product
        ? String((product as { name?: unknown }).name ?? "")
        : "",
    )
    .filter((name) => name.trim());

  if (names.length === 0) {
    return `${item.products.length} producto(s)`;
  }

  const extra = names.length - 1;
  return extra > 0 ? `${names[0]} +${extra}` : names[0];
}

/**
 * Estados que ya no son una cotización activa: pasaron a OT o están cerrados.
 * Esas viven en OT (si están en curso) o en el Historial.
 */
const COTIZACION_FINALIZADA = new Set([
  "aprobada_ot",
  "en_produccion",
  "terminada",
  "entregada",
  "completada",
  "rechazada",
  "cerrada",
  "resuelta",
]);

function esCotizacionActiva(item: SolicitudRemota): boolean {
  const estado = getEstado(item, "pendiente");
  return !COTIZACION_FINALIZADA.has(estado);
}

let lastCotizacionesState: SolicitudesState | null = null;
let lastSoporteState: SolicitudesState | null = null;

const COTIZACIONES_PAG_KEY = "cotizaciones";
const SOPORTE_PAG_KEY = "soporte";
const ULTIMA_VISITA_KEY = "cotizaciones:ultimaVisita";

let cotizacionesSearchQuery = "";
let cotizacionesOrigen: "all" | "app" | "web" = "all";
let cotizacionesSearchWired = false;

function filtrarCotizaciones(items: SolicitudRemota[]): SolicitudRemota[] {
  return items.filter(
    (item) =>
      coincideBusquedaSolicitud(item, cotizacionesSearchQuery) &&
      (cotizacionesOrigen === "all" ||
        origenSolicitud(item) === cotizacionesOrigen),
  );
}

function aplicarBusquedaCotizaciones(): void {
  const clearBtn = document.querySelector<HTMLButtonElement>('[data-clear="cotizaciones-search"]');
  clearBtn?.classList.toggle("is-visible", cotizacionesSearchQuery.length > 0);
}

function wireSearchCotizaciones(): void {
  const searchInput = document.getElementById("cotizaciones-search") as HTMLInputElement | null;
  const clearBtn = document.querySelector<HTMLButtonElement>('[data-clear="cotizaciones-search"]');
  if (!searchInput || cotizacionesSearchWired) return;
  cotizacionesSearchWired = true;

  searchInput.disabled = false;
  searchInput.value = cotizacionesSearchQuery;

  searchInput.addEventListener("input", () => {
    cotizacionesSearchQuery = searchInput.value;
    resetPage(COTIZACIONES_PAG_KEY);
    if (lastCotizacionesState) void renderCotizaciones(lastCotizacionesState);
  });

  clearBtn?.addEventListener("click", () => {
    searchInput.value = "";
    cotizacionesSearchQuery = "";
    resetPage(COTIZACIONES_PAG_KEY);
    if (lastCotizacionesState) void renderCotizaciones(lastCotizacionesState);
    searchInput.focus();
  });

  const origenSelect = document.getElementById(
    "cotizaciones-origen",
  ) as HTMLSelectElement | null;
  if (origenSelect) {
    origenSelect.value = cotizacionesOrigen;
    origenSelect.addEventListener("change", () => {
      const valor = origenSelect.value;
      cotizacionesOrigen =
        valor === "app" || valor === "web" ? valor : "all";
      resetPage(COTIZACIONES_PAG_KEY);
      if (lastCotizacionesState) void renderCotizaciones(lastCotizacionesState);
    });
  }

  aplicarBusquedaCotizaciones();
}

// Cotizaciones marcadas como "Nueva" durante esta sesión. Se calculan una sola
// vez al abrir la app comparando con la última visita guardada en el equipo.
let nuevasCotizaciones: Set<string> | null = null;
let nuevasCotizacionesPromise: Promise<Set<string>> | null = null;

function inicioDelDiaMs(): number {
  const ahora = new Date();
  return new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate()).getTime();
}

function fechaCreacionMs(item: SolicitudRemota): number {
  return (
    parseTimestampMs(item.createdAt) ||
    parseTimestampMs(item.fecha) ||
    getSolicitudDate(item)?.getTime() ||
    0
  );
}

async function calcularNuevasCotizaciones(items: SolicitudRemota[]): Promise<Set<string>> {
  if (nuevasCotizaciones) return nuevasCotizaciones;
  if (nuevasCotizacionesPromise) return nuevasCotizacionesPromise;

  nuevasCotizacionesPromise = (async () => {
    const guardado = Number((await kvGet(ULTIMA_VISITA_KEY)) ?? "");
    const desde =
      Number.isFinite(guardado) && guardado > 0 ? guardado : inicioDelDiaMs();
    const ids = new Set(
      items
        .filter((item) => fechaCreacionMs(item) > desde)
        .map((item) => String(item.id ?? "")),
    );
    nuevasCotizaciones = ids;
    await kvSet(ULTIMA_VISITA_KEY, String(Date.now()));
    return ids;
  })();

  try {
    return await nuevasCotizacionesPromise;
  } finally {
    nuevasCotizacionesPromise = null;
  }
}

function listaCotizaciones(state: SolicitudesState): SolicitudRemota[] {
  return sortNewestFirst(
    state.cotizaciones.filter(
      (item) => esCotizacionActiva(item) && item.esMantenimiento !== true,
    ),
    (item) => getSolicitudDate(item)?.getTime() ?? 0,
  );
}

async function renderCotizaciones(state: SolicitudesState): Promise<void> {
  lastCotizacionesState = state;
  const items = listaCotizaciones(state);
  const nuevas =
    items.length > 0
      ? await calcularNuevasCotizaciones(items)
      : nuevasCotizaciones ?? new Set<string>();

  const pendientes = items.filter(isSolicitudPendiente);
  const hoy = items.filter((item) => isToday(getSolicitudDate(item)));
  const semana = items.filter((item) => isThisWeek(getSolicitudDate(item)));
  const enOt = state.cotizaciones.filter((item) =>
    ["aprobada_ot", "en_produccion", "terminada", "entregada"].includes(
      getEstado(item, ""),
    ),
  );

  renderStats("cotizaciones-stats", [
    {
      label: "Pendientes",
      value: String(pendientes.length),
      icon: "clipboardList",
      tone: "accent",
      hint: state.loading ? "Actualizando…" : undefined,
    },
    { label: "Hoy", value: String(hoy.length), icon: "sun", tone: "info" },
    { label: "Esta semana", value: String(semana.length), icon: "history" },
    { label: "En OT", value: String(enOt.length), icon: "check", tone: "success" },
  ]);

  setNavBadge("cotizaciones", pendientes.length);

  aplicarBusquedaCotizaciones();
  const filteredItems = filtrarCotizaciones(items);

  if (items.length === 0) {
    if (state.error) {
      renderPanelMessage(
        "cotizaciones-list",
        "No se pudieron cargar las cotizaciones",
        `${state.error} · Revisa la sección Conexiones.`,
      );
    } else if (state.loading) {
      renderPanelMessage(
        "cotizaciones-list",
        "Cargando cotizaciones…",
        "",
        true,
      );
    } else {
      renderPanelMessage(
        "cotizaciones-list",
        "Sin cotizaciones activas",
        "Las cotizaciones aprobadas o terminadas pasan a OT o al Historial.",
      );
    }
    aplicarBusquedaCotizaciones();
    return;
  }

  if (filteredItems.length === 0) {
    renderPanelMessage(
      "cotizaciones-list",
      "Sin resultados",
      `No se encontraron cotizaciones para "${cotizacionesSearchQuery.trim()}".`,
    );
    aplicarBusquedaCotizaciones();
    return;
  }

  const pageItems = pageSlice(COTIZACIONES_PAG_KEY, filteredItems);

  const rows = pageItems.map((item) => {
      const cliente = escapeHtml(item.clientName ?? "Sin nombre");
      const contacto = escapeHtml(item.clientPhone ?? item.clientEmail ?? "—");
      const folio = String(item.folio ?? item.id ?? "").replace(/\D/g, "");
      const numero = folio ? `CO ${folio}` : "CO -";
      const origen = origenSolicitud(item);
      const estado = getEstado(item, "pendiente");
      const esEditable = !["aprobada_ot", "rechazada", "completada"].includes(estado);
      const esNueva = nuevas.has(String(item.id ?? ""));

      const acciones = esEditable
        ? `<div class="action-cell">
            <button class="btn btn--sm decision-btn decision-btn--approve" type="button" data-action="aprobar" data-id="${escapeHtml(item.id)}">
              ${renderIcon("check", { size: 14 })} Aprobar
            </button>
            <button class="btn btn--sm decision-btn decision-btn--reject" type="button" data-action="rechazar" data-id="${escapeHtml(item.id)}">
              ${renderIcon("close", { size: 14 })} Rechazar
            </button>
          </div>`
        : `<span class="cell-muted">—</span>`;

      const modInfo = item.necesitaModificacion
        ? `<br><span style="color:var(--danger);font-size:11px;font-weight:600;">⚠️ ${escapeHtml(item.motivoModificacion || "Requiere modificación")}</span>`
        : "";

      return `<tr data-id="${escapeHtml(item.id)}">
        <td class="cell-client"><strong class="cell-client__name">${cliente}</strong>${esNueva ? ` <span class="status-text status-text--new">Nueva</span>` : ""} <span class="cell-origen cell-origen--${origen}">${origenLabel(origen)}</span><br><span class="cell-muted cell-client__muted">${escapeHtml(numero)} · ${contacto}</span>${modInfo}</td>
        <td>${escapeHtml(resumirProductos(item))}</td>
        <td>${formatFecha(getSolicitudDate(item))}</td>
        <td><span data-revision-visual>${estadoConRevisionHtml(item)}</span>${item.necesitaModificacion ? ` <span class="status-text status-text--error" style="margin-left:4px;" title="Modificación requerida">⚠️ Modificar</span>` : ""}</td>
        <td>${acciones}</td>
      </tr>`;
    });

  const panel = document.getElementById("cotizaciones-list");
  if (!panel) return;

  const scrollTop = scrollActualContenido();
  panel.innerHTML = `
    <div class="data-table-wrap">
      <table class="data-table">
        <thead><tr><th>Cliente</th><th>Productos</th><th>Fecha</th><th>Estado</th><th>Acciones</th></tr></thead>
        <tbody></tbody>
      </table>
    </div>
    <div class="pagination-anchor" data-cotizaciones-pager></div>
    ${state.error ? `<div class="conn-updated">Última actualización con errores: ${escapeHtml(state.error)}</div>` : ""}
  `;

  const tbody = panel.querySelector<HTMLTableSectionElement>("tbody");
  if (!tbody) return;

  const completado = await renderRowsChunked(tbody, rows, 50, scrollTop);
  if (!completado) return;

  const pagerEl = panel.querySelector<HTMLElement>("[data-cotizaciones-pager]");
  if (pagerEl) {
    renderPagination(pagerEl, COTIZACIONES_PAG_KEY, filteredItems.length, () => {
      if (lastCotizacionesState) void renderCotizaciones(lastCotizacionesState);
    });
  }

  const marcarVista = (item: SolicitudRemota): void => {
    void registrarPrimeraRevision(item, getOperadorSesion()).then(() => {
      const row = Array.from(panel.querySelectorAll<HTMLTableRowElement>("tbody tr[data-id]"))
        .find((candidate) => candidate.dataset.id === item.id);
      const label = row?.querySelector<HTMLElement>("[data-revision-visual]");
      if (label) label.innerHTML = estadoConRevisionHtml(item);
    });
  };

  const abrirPdf = async (id: string): Promise<void> => {
    const item = state.cotizaciones.find((cotizacion) => cotizacion.id === id);
    if (!item) return;

    marcarVista(item);

    try {
      await abrirPdfConMonedas(
        item,
        (moneda) => obtenerCotizacionPdf(item, moneda),
        { onEdit: () => openNuevaCotizacion(item) },
      );
    } catch (error) {
      console.error("Error al generar PDF:", error);
      toastPdfError();
    }
  };

  const aprobar = async (id: string): Promise<void> => {
    const item = state.cotizaciones.find((cotizacion) => cotizacion.id === id);

    if (item) marcarVista(item);

    const result = await aprobarCotizacion(id);
    if (!result.ok) {
      showToast({
        title: "Error al aprobar",
        message: result.error ?? "No se pudo aprobar la cotización.",
        tone: "error",
      });
      return;
    }

    // Aprobar mueve la cotización a OT: ir a esa vista y resaltar la orden.
    focusSolicitud("ot", id);

    if (!item) {
      showToast({
        title: "Cotización aprobada",
        message: "La solicitud fue aprobada y movida a Órdenes de Trabajo.",
        tone: "success",
      });
      return;
    }

    const monedaPdf = await choosePdfMoneda(item);
    if (!monedaPdf) {
      showToast({
        title: "Cotización aprobada",
        message:
          "No se generó el PDF ni se envió el correo porque cerraste el selector de moneda. Puedes generar el PDF desde la fila de la cotización.",
        tone: "info",
        icon: "information",
        durationMs: 9000,
      });
      return;
    }

    let pdf: CotizacionPdf;
    try {
      // Reutiliza el PDF cacheado si la cotización no cambió (evita regenerar
      // y congelar la UI justo antes del envío).
      ({ pdf } = await obtenerCotizacionPdf(item, monedaPdf));
    } catch (error) {
      console.error("No se pudo generar el PDF de la cotización aprobada", error);
      showToast({
        title: "Cotización aprobada",
        message: "La cotización fue aprobada, pero no se pudo generar el PDF automáticamente.",
        tone: "warning",
        durationMs: 9000,
      });
      return;
    }

    const verPdf = {
      label: "Ver PDF",
      primary: true,
      onClick: () => openPdfViewer(pdf, { onEdit: () => openNuevaCotizacion(item) }),
    };

    const email = String(item.clientEmail ?? "").trim();
    if (!email) {
      showToast({
        title: "Cotización aprobada",
        message:
          "No hay correo registrado para este cliente, así que no se envió aviso. El PDF está disponible.",
        tone: "success",
        icon: "check",
        durationMs: 9000,
        actions: [verPdf],
      });
      return;
    }

    // Al aprobar, se envía automáticamente el correo con la cotización adjunta.
    try {
      const firma = `\n\nSaludos,\nEmpresas Fica\n${await getGmailEmail()}`;
      await enviarCorreo({
        to: email,
        subject: `Cotización aprobada ${pdf.fileName} · Empresas Fica`,
        body: `Hola ${item.clientName ?? ""},\n\nTe adjuntamos la cotización aprobada ${pdf.fileName}.${firma}`,
        pdf,
      });
      showToast({
        title: "Cotización aprobada y enviada",
        message: `Se envió a ${email}.`,
        tone: "success",
        icon: "check",
        durationMs: 8000,
        actions: [verPdf],
      });
    } catch (error) {
      showToast({
        title: "Cotización aprobada, correo no enviado",
        message: `${
          error instanceof Error ? error.message : String(error)
        }. El PDF está disponible para compartirlo manualmente.`,
        tone: "warning",
        durationMs: 10000,
        actions: [verPdf],
      });
    }
  };

  const rechazar = async (id: string): Promise<void> => {
    const item = state.cotizaciones.find((cotizacion) => cotizacion.id === id);

    if (item) marcarVista(item);

    const result = await rechazarCotizacion(id);
    if (!result.ok) {
      showToast({
        title: "Error al rechazar",
        message: result.error ?? "No se pudo rechazar la cotización.",
        tone: "error",
      });
    } else {
      showToast({
        title: "Cotización Rechazada",
        message: "La solicitud fue marcada como rechazada.",
        tone: "info",
      });
    }
  };

  panel.querySelectorAll<HTMLButtonElement>('[data-action="aprobar"]').forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.id;
      if (!id) return;

      btn.disabled = true;
      btn.textContent = "Aprobando…";
      try {
        await aprobar(id);
      } finally {
        btn.disabled = false;
        btn.innerHTML = `${renderIcon("check", { size: 14 })} Aprobar`;
      }
    });
  });

  panel.querySelectorAll<HTMLButtonElement>('[data-action="rechazar"]').forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.id;
      if (!id) return;

      btn.disabled = true;
      btn.textContent = "Rechazando…";
      try {
        await rechazar(id);
      } finally {
        btn.disabled = false;
        btn.innerHTML = `${renderIcon("close", { size: 14 })} Rechazar`;
      }
    });
  });

  panel.querySelectorAll<HTMLTableRowElement>("tbody tr[data-id]").forEach((row) => {
    row.addEventListener("click", (event) => {
      if (event.shiftKey || event.ctrlKey) return; // selección múltiple
      const id = row.dataset.id;
      if (!id) return;

      const target = event.target as HTMLElement;
      if (target.closest("button")) return;

      event.preventDefault();
      event.stopPropagation();
      void abrirPdf(id);
    });

    attachMiddleDelete(row, () => {
      const id = row.dataset.id;
      if (!id) return;
      const item = state.cotizaciones.find((cotizacion) => cotizacion.id === id);
      void confirmarYEliminar(id, `la cotización de ${item?.clientName ?? "este cliente"}.`);
    });

    attachSelectableRow(row, () => {
      const id = row.dataset.id;
      if (id) void ejecutarBorradoSolicitud(id);
    });

    row.addEventListener("contextmenu", (event) => {
      const id = row.dataset.id;
      if (!id) return;

      const item = state.cotizaciones.find((cotizacion) => cotizacion.id === id);
      if (!item) return;

      event.preventDefault();
      event.stopPropagation();

      marcarVista(item);

      const estado = getEstado(item, "pendiente");
      const esEditable = !["aprobada_ot", "rechazada", "completada"].includes(estado);

      const menuItems: ContextMenuItem[] = [{
        label: "Ver PDF",
        icon: "fileText",
        onClick: () => void abrirPdf(id),
      }];

      if (isTauriDev()) {
        menuItems.push({
          label: "Regenerar PDF",
          icon: "refresh",
          onClick: () => {
            invalidarCotizacionPdf(id);
            invalidarOrdenTrabajoPdf(id);
            void abrirPdf(id);
          },
        });
      }

      if (esEditable) {
        menuItems.push({
          label: "Editar cotización",
          icon: "fileText",
          onClick: () => openNuevaCotizacion(item),
        });
      }

      menuItems.push({
        label: "Cambiar N° de cotización",
        icon: "fileText",
        onClick: () => void cambiarNumeroCotizacion(item),
      });

      menuItems.push({
        label: "Cambiar fecha de creación",
        icon: "history",
        onClick: () => void editarFechaCreacion(item),
      });

      menuItems.push(...documentContactItems(item, "Cotización Tostadores FICA"));

      if (esEditable) {
        menuItems.push({
          label: "Aprobar",
          success: true,
          icon: "check",
          onClick: () => void aprobar(id),
        });
        menuItems.push({
          label: "Rechazar",
          danger: true,
          icon: "close",
          onClick: () => void rechazar(id),
        });
      }

      // El envío directo con PDF adjunto requiere una cotización aprobada.
      if (estado === "aprobada_ot") {
        menuItems.push({
          label: "Compartir PDF",
          icon: "fileText",
          onClick: () => {
            void (async () => {
              const monedaPdf = await choosePdfMoneda(item);
              if (!monedaPdf) return;
              const { pdf } = await obtenerCotizacionPdf(item, monedaPdf);
              await compartirPdf(item, pdf);
            })().catch(() => {
              toastPdfError();
            });
          },
        });
        if (item.clientEmail) {
          menuItems.push({
            label: "Enviar PDF por correo",
            icon: "fileText",
            onClick: () => {
              void (async () => {
                const monedaPdf = await choosePdfMoneda(item);
                if (!monedaPdf) return;
                const { pdf } = await obtenerCotizacionPdf(item, monedaPdf);
                const firma = `\n\nSaludos,\nEmpresas Fica\n${await getGmailEmail()}`;
                await enviarCorreo({
                  to: String(item.clientEmail),
                  subject: `Cotización ${pdf.fileName} · Empresas Fica`,
                  body: `Hola ${item.clientName ?? ""},\n\nTe adjuntamos la cotización ${pdf.fileName}.${firma}`,
                  pdf,
                });
                showToast({
                  title: "Correo enviado",
                  message: `La cotización se envió a ${item.clientEmail}.`,
                  tone: "success",
                  icon: "check",
                });
              })().catch((error) => {
                toastEmailError(error instanceof Error ? error.message : String(error));
              });
            },
          });
        }

        if (item.clientPhone) {
          menuItems.push({
            label: "Enviar por WhatsApp",
            icon: "heartPulse",
            onClick: () => {
              void (async () => {
                const monedaPdf = await choosePdfMoneda(item);
                if (!monedaPdf) return;
                const { pdf } = await obtenerCotizacionPdf(item, monedaPdf);
                await enviarWhatsAppPdf(
                  String(item.clientPhone),
                  pdf,
                  `Hola ${item.clientName ?? ""}, te comparto la cotización ${pdf.fileName}.`,
                );
                showToast({
                  title: "PDF listo para compartir",
                  message: `El PDF ${pdf.fileName} quedó guardado; arrástralo a WhatsApp.`,
                  tone: "success",
                  icon: "fileText",
                  durationMs: 8000,
                });
              })().catch(() => {
                toastPdfError();
              });
            },
          });
        }
      }

      menuItems.push({ separator: true });

      menuItems.push({
        label: "Eliminar cotización",
        icon: "close",
        danger: true,
        onClick: () =>
          void confirmarYEliminar(id, `la cotización de ${item.clientName ?? "este cliente"}.`),
      });

      openContextMenu({ x: event.clientX, y: event.clientY, items: menuItems });
    });
  });

  if (isViewActive("cotizaciones")) {
    setBulkActions("cotizaciones", [
      {
        label: "Aprobar todas",
        primary: true,
        onClick: (rows) => {
          const ids = rows
            .map((row) => row.dataset.id)
            .filter((id): id is string => Boolean(id));
          if (ids.length === 0) return;
          void Promise.all(ids.map((id) => aprobarCotizacion(id).then((r) => r.ok))).then(
            (results) =>
              toastResumenBulk("cotización", "cotizaciones", "aprobada", "aprobadas", results),
          );
        },
      },
      {
        label: "Rechazar todas",
        danger: true,
        onClick: (rows) => {
          const ids = rows
            .map((row) => row.dataset.id)
            .filter((id): id is string => Boolean(id));
          if (ids.length === 0) return;
          void Promise.all(ids.map((id) => rechazarCotizacion(id).then((r) => r.ok))).then(
            (results) =>
              toastResumenBulk("cotización", "cotizaciones", "rechazada", "rechazadas", results),
          );
        },
      },
    ]);
  }
}

/* ── Soporte técnico ── */

async function abrirCotizacionMantencionPdf(item: SolicitudRemota): Promise<void> {
  try {
    await abrirPdfConMonedas(
      item,
      (moneda) => obtenerCotizacionPdf(item, moneda),
      { onEdit: () => openNuevaCotizacion(item) },
    );
  } catch {
    toastPdfError();
  }
}

function renderCotizacionesMantencion(state: SolicitudesState): void {
  const host = document.getElementById("soporte-mantencion");
  if (!host) return;

  const items = sortNewestFirst(
    state.cotizaciones.filter(
      (item) => item.esMantenimiento === true && esCotizacionActiva(item),
    ),
    (item) => getSolicitudDate(item)?.getTime() ?? 0,
  );

  if (items.length === 0) {
    host.hidden = true;
    host.innerHTML = "";
    return;
  }
  host.hidden = false;

  const rows = items
    .map((item) => {
      const numero = String(item.folio ?? "").trim() || "CM -";
      const origen = origenSolicitud(item);
      const estadoItem = String(item.estado ?? "").trim();
      const acciones = `<div class="action-cell">
        ${
          estadoItem === "aprobada"
            ? ""
            : `<button class="btn btn--sm decision-btn decision-btn--approve" type="button" data-mantencion-action="aprobar" data-mantencion-id="${escapeHtml(item.id)}" title="Aprobar">
          ${renderIcon("check", { size: 14 })} Aprobar
        </button>`
        }
        <button class="btn btn--sm decision-btn decision-btn--reject" type="button" data-mantencion-action="rechazar" data-mantencion-id="${escapeHtml(item.id)}" title="Rechazar cotización">
          ${renderIcon("close", { size: 14 })} Rechazar
        </button>
      </div>`;
      return `<tr data-mantencion-id="${escapeHtml(item.id)}">
        <td class="cell-client"><strong>${escapeHtml(numero)}</strong> <span class="cell-origen cell-origen--${origen}">${origenLabel(origen)}</span><br><span class="cell-muted cell-client__muted">${escapeHtml(item.clientName ?? "Sin nombre")}</span></td>
        <td>${escapeHtml(resumirProductos(item))}</td>
        <td>${formatFecha(getSolicitudDate(item))}</td>
        <td>${estadoTexto(item, "pendiente")}</td>
        <td>${acciones}</td>
      </tr>`;
    })
    .join("");

  host.innerHTML = `
    <div class="soporte-mantencion__head">
      <span class="soporte-mantencion__title">Cotizaciones de mantención</span>
      <span class="soporte-mantencion__count">${items.length}</span>
    </div>
    <div class="data-table-wrap">
      <table class="data-table">
        <thead><tr><th>CO / Cliente</th><th>Productos</th><th>Fecha</th><th>Estado</th><th>Acciones</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;

  host.querySelectorAll<HTMLTableRowElement>("tr[data-mantencion-id]").forEach((row) => {
    const item = items.find((entry) => entry.id === row.dataset.mantencionId);
    if (!item) return;

    row.addEventListener("click", () => {
      void abrirCotizacionMantencionPdf(item);
    });

    row.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      openContextMenu({
        x: event.clientX,
        y: event.clientY,
        items: [
          {
            label: "Ver PDF",
            icon: "fileText",
            onClick: () => void abrirCotizacionMantencionPdf(item),
          },
          ...(isTauriDev()
            ? [{
                label: "Regenerar PDF",
                icon: "refresh" as const,
                onClick: () => {
                  invalidarCotizacionPdf(String(item.id));
                  invalidarOrdenTrabajoPdf(String(item.id));
                  void abrirCotizacionMantencionPdf(item);
                },
              }]
            : []),
          {
            label: "Editar cotización",
            icon: "fileText",
            onClick: () => openNuevaCotizacion(item),
          },
          {
            label: "Cambiar N° de mantención",
            icon: "fileText",
            onClick: () => void cambiarNumeroCotizacion(item, "mantencion"),
          },
          {
            label: "Cambiar fecha de creación",
            icon: "history",
            onClick: () => void editarFechaCreacion(item),
          },
          {
            label: "Compartir PDF",
            icon: "send",
            onClick: () => {
              void (async () => {
                const monedaPdf = await choosePdfMoneda(item);
                if (!monedaPdf) return;
                const { pdf } = await obtenerCotizacionPdf(item, monedaPdf);
                await compartirPdf(item, pdf);
              })().catch(() =>
                showToast({
                  title: "Error al compartir",
                  message: "No se pudo abrir el panel de compartir.",
                  tone: "error",
                }),
              );
            },
          },
          {
            label: "Aprobar",
            success: true,
            icon: "check",
            onClick: () => {
              void aprobarMantencion(String(item.id)).then((result) => {
                if (!result.ok) {
                  showToast({
                    title: "Error al aprobar",
                    message: result.error ?? "No se pudo aprobar la mantención.",
                    tone: "error",
                  });
                } else {
                  showToast({
                    title: "Mantención aprobada",
                    message: "Quedó aprobada y sigue en Soporte técnico.",
                    tone: "success",
                    icon: "check",
                  });
                }
              });
            },
          },
          {
            label: "Rechazar",
            danger: true,
            icon: "close",
            onClick: () => {
              void rechazarCotizacion(String(item.id)).then((result) => {
                if (!result.ok) {
                  showToast({
                    title: "Error al rechazar",
                    message: result.error ?? "No se pudo rechazar la cotización.",
                    tone: "error",
                  });
                }
              });
            },
          },
          { separator: true },
          {
            label: "Eliminar cotización",
            icon: "close",
            danger: true,
            onClick: () =>
              void confirmarYEliminar(
                String(item.id ?? ""),
                `la cotización de mantención de ${item.clientName ?? "este cliente"}.`,
              ),
          },
        ],
      });
    });
  });

  // Aprobar / rechazar una cotización de mantención sin abrir el PDF de la fila.
  host.querySelectorAll<HTMLButtonElement>("[data-mantencion-action]").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      const id = button.dataset.mantencionId ?? "";
      const accion = button.dataset.mantencionAction;
      if (!id) return;

      button.disabled = true;
      const ejecutar =
        accion === "rechazar" ? rechazarCotizacion(id) : aprobarMantencion(id);

      void ejecutar.then((result) => {
        if (!result.ok) {
          button.disabled = false;
          showToast({
            title: accion === "rechazar" ? "Error al rechazar" : "Error al aprobar",
            message:
              result.error ??
              (accion === "rechazar"
                ? "No se pudo rechazar la cotización."
                : "No se pudo aprobar la mantención."),
            tone: "error",
          });
          return;
        }

        showToast({
          title:
            accion === "rechazar"
              ? "Cotización Rechazada"
              : "Cotización Aprobada",
          message:
            accion === "rechazar"
              ? "La cotización de mantención fue marcada como rechazada."
              : "La mantención quedó aprobada y sigue en Soporte técnico.",
          tone: accion === "rechazar" ? "info" : "success",
          ...(accion === "rechazar" ? {} : { icon: "check" as const }),
        });
      });
    });
  });
}

function origenSoporte(item: SolicitudRemota): string {
  const source = String(item.source ?? "").trim().toLowerCase();
  const esApp = source === "app" || Boolean(item.clienteAppId);
  return `<span class="cell-muted soporte-origen">${
    esApp ? "Creada en la app" : "Recibida desde la web"
  }</span>`;
}

async function renderSoporte(state: SolicitudesState): Promise<void> {
  const scrollTop = scrollActualContenido();
  lastSoporteState = state;
  renderCotizacionesMantencion(state);
  const items = sortNewestFirst(
    state.soporte,
    (item) => getSolicitudDate(item)?.getTime() ?? 0,
  );
  const count = document.getElementById("soporte-count");
  if (count) count.textContent = String(items.length);

  const abiertas = items.filter(
    (item) => getEstado(item, "abierta") === "abierta",
  );
  const enCurso = items.filter(
    (item) => getEstado(item, "") === "en_curso",
  );
  const resueltas = items.filter((item) =>
    ["resuelta", "cerrada"].includes(getEstado(item, "")),
  );
  const esteMes = items.filter((item) => isThisMonth(getSolicitudDate(item)));

  renderStats("soporte-stats", [
    { label: "Abiertas", value: String(abiertas.length), icon: "clipboardList", tone: "warning" },
    { label: "En curso", value: String(enCurso.length), icon: "play", tone: "info" },
    { label: "Resueltas", value: String(resueltas.length), icon: "check", tone: "success" },
    { label: "Este mes", value: String(esteMes.length), icon: "history" },
  ]);

  setNavBadge("soporte", abiertas.length);

  if (items.length === 0) {
    if (state.error) {
      renderPanelMessage(
        "soporte-list",
        "No se pudieron cargar las solicitudes",
        `${state.error} · Revisa la sección Conexiones.`,
      );
    } else if (state.loading) {
      renderPanelMessage(
        "soporte-list",
        "Cargando solicitudes…",
        "",
        true,
      );
    } else {
      renderPanelMessage(
        "soporte-list",
        "Sin solicitudes de soporte",
        "Cuando llegue una solicitud de servicio técnico aparecerá aquí.",
      );
    }
    const content = document.querySelector<HTMLElement>(".content");
    if (content && scrollTop > 0) content.scrollTop = scrollTop;
    return;
  }

  const pageItems = pageSlice(SOPORTE_PAG_KEY, items);

  const rows = pageItems.map((item) => {
      const cliente = escapeHtml(item.clientName ?? "Sin nombre");
      const contacto = escapeHtml(item.clientPhone ?? item.clientEmail ?? "—");
      const equipo = escapeHtml(item.equipmentModel ?? "—");
      const categoria = item.issueCategory
        ? escapeHtml(formatIssueCategory(item.issueCategory))
        : "—";
      const estadoActual = getEstado(item, "abierta");
      const accionesEstado =
        estadoActual === "abierta"
          ? `<button class="btn btn--sm decision-btn decision-btn--approve" type="button" data-soporte-action="en_curso" data-id="${escapeHtml(item.id)}">${renderIcon("headphones", { size: 13 })} Atender</button>
             <button class="btn btn--sm decision-btn" type="button" data-soporte-action="resuelta" data-id="${escapeHtml(item.id)}">${renderIcon("check", { size: 13 })} Resolver</button>`
          : estadoActual === "en_curso"
            ? `<button class="btn btn--sm decision-btn decision-btn--approve" type="button" data-soporte-action="resuelta" data-id="${escapeHtml(item.id)}">${renderIcon("check", { size: 13 })} Resolver</button>`
            : "";
      const acciones = `<div class="cliente-actions">
        ${accionesEstado}
        <button type="button" class="cliente-contact" data-support-contactar="${escapeHtml(item.id)}" aria-haspopup="menu" ${!String(item.clientPhone ?? "").replace(/\D/g, "") && !String(item.clientEmail ?? "").trim() ? 'disabled title="Sin teléfono ni correo"' : ''}>
          ${renderIcon("messageCircle", { size: 16 })}<span>Contactar</span>${renderIcon("angleRight", { size: 12, className: "cliente-contact__chevron" })}
        </button>
      </div>`;

      return `<tr data-id="${escapeHtml(item.id)}">
        <td class="cell-client"><strong class="cell-client__name">${cliente}</strong><br><span class="cell-muted cell-client__muted">${contacto}</span>${origenSoporte(item)}</td>
        <td>${equipo}</td>
        <td>${categoria}</td>
        <td>${formatFecha(getSolicitudDate(item))}</td>
        <td>${estadoTexto(item, "abierta")}</td>
        <td>${acciones}</td>
      </tr>`;
    });

  const panel = document.getElementById("soporte-list");
  if (!panel) return;

  panel.innerHTML = `
    <div class="data-table-wrap">
      <table class="data-table">
        <thead><tr><th>Cliente</th><th>Equipo</th><th>Categoría</th><th>Fecha</th><th>Estado</th><th>Acciones</th></tr></thead>
        <tbody></tbody>
      </table>
    </div>
    <div class="pagination-anchor" data-soporte-pager></div>
  `;

  const tbody = panel.querySelector<HTMLTableSectionElement>("tbody");
  if (!tbody) return;

  const completado = await renderRowsChunked(tbody, rows, 50, scrollTop);
  if (!completado) return;

  const pagerEl = panel.querySelector<HTMLElement>("[data-soporte-pager]");
  if (pagerEl) {
    renderPagination(pagerEl, SOPORTE_PAG_KEY, items.length, () => {
      if (lastSoporteState) void renderSoporte(lastSoporteState);
    });
  }

  const cambiarEstado = async (id: string, nextState: string): Promise<void> => {
    if (nextState === "resuelta") {
      const item = state.soporte.find((solicitud) => solicitud.id === id);
      const confirmado = await showConfirmDialog({
        title: "Cerrar ticket",
        message: `¿Marcar como resuelta la solicitud de ${item?.clientName ?? "este cliente"}? Podrás reabrirla después.`,
        confirmText: "Sí, resolver",
        cancelText: "Cancelar",
        tone: "warning",
      });
      if (!confirmado) return;
    }

    const result = await avanzarEstadoSolicitud(id, nextState);
    if (!result.ok) {
      showToast({
        title: "Error al actualizar ticket",
        message: result.error ?? "No se pudo actualizar la solicitud.",
        tone: "error",
      });
      return;
    }

    showToast({
      title: result.queued ? "Cambio guardado sin conexión" : "Ticket actualizado",
      message: result.queued
        ? "La nueva etapa se enviará automáticamente al reconectar."
        : `El ticket quedó ${ESTADO_LABELS[nextState] ?? nextState}.`,
      tone: result.queued ? "info" : "success",
      icon: result.queued ? "information" : "check",
    });
  };

  panel.querySelectorAll<HTMLButtonElement>("[data-support-contactar]").forEach(btn => {
    btn.addEventListener("click", event => {
      event.stopPropagation();
      const item = state.soporte.find(entry => entry.id === btn.dataset.supportContactar);
      if (!item) return;
      const rect = btn.getBoundingClientRect();
      openContextMenu({
        x: rect.left,
        y: rect.bottom + 6,
        className: "clientes-context-menu",
        items: [
          {
            label: "WhatsApp",
            icon: "messageCircle",
            disabled: !String(item.clientPhone ?? "").replace(/\D/g, ""),
            onClick: () => {
              void openSupportContact(item, "whatsapp").catch(() =>
                showToast({ title: "No se pudo abrir WhatsApp", message: "Intenta nuevamente.", tone: "error" }),
              );
            },
          },
          {
            label: "Correo",
            icon: "mail",
            disabled: !String(item.clientEmail ?? "").trim(),
            onClick: () => {
              void openSupportContact(item, "gmail").catch(() =>
                showToast({ title: "No se pudo abrir el correo", message: "Intenta nuevamente.", tone: "error" }),
              );
            },
          },
        ],
      });
    });
  });

  panel.querySelectorAll<HTMLButtonElement>('[data-soporte-action]').forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.id;
      const nextState = btn.dataset.soporteAction;
      if (!id || !nextState) return;

      if (nextState === "eliminar") {
        const item = state.soporte.find((solicitud) => solicitud.id === id);
        void confirmarYEliminar(id, `el ticket de soporte de ${item?.clientName ?? "este cliente"}.`);
        return;
      }

      btn.disabled = true;
      const originalText = btn.innerHTML;
      btn.textContent = "Actualizando…";

      try {
        await cambiarEstado(id, nextState);
      } finally {
        btn.disabled = false;
        btn.innerHTML = originalText;
      }
    });
  });

  panel.querySelectorAll<HTMLTableRowElement>("tbody tr[data-id]").forEach((row) => {
    row.addEventListener("click", (event) => {
      if ((event.target as HTMLElement).closest("button") || (event.target as HTMLElement).closest("a")) return;
      const id = row.dataset.id;
      if (!id) return;
      const item = state.soporte.find((solicitud) => solicitud.id === id);
      if (item) openSoporteModal(item);
    });

    attachMiddleDelete(row, () => {
      const id = row.dataset.id;
      if (!id) return;
      const item = state.soporte.find((solicitud) => solicitud.id === id);
      void confirmarYEliminar(id, `el ticket de soporte de ${item?.clientName ?? "este cliente"}.`);
    });

    attachSelectableRow(row, () => {
      const id = row.dataset.id;
      if (id) void ejecutarBorradoSolicitud(id);
    });

    row.addEventListener("contextmenu", (event) => {
      const id = row.dataset.id;
      if (!id) return;

      const item = state.soporte.find((solicitud) => solicitud.id === id);
      if (!item) return;

      event.preventDefault();
      event.stopPropagation();

      const estado = getEstado(item, "abierta");
      const menuItems: ContextMenuItem[] = [
        {
          label: "Ver detalle de ticket",
          icon: "fileText",
          onClick: () => openSoporteModal(item),
        },
      ];

      const tieneTelefono = Boolean(String(item.clientPhone ?? "").replace(/\D/g, ""));
      const tieneCorreo = Boolean(String(item.clientEmail ?? "").trim());
      menuItems.push({
        label: "Contactar",
        icon: "messageCircle",
        disabled: !tieneTelefono && !tieneCorreo,
        children: [
          {
            label: "WhatsApp",
            icon: "messageCircle",
            disabled: !tieneTelefono,
            onClick: () => {
              void openSupportContact(item, "whatsapp").catch(() =>
                showToast({ title: "No se pudo abrir WhatsApp", message: "Intenta nuevamente.", tone: "error" }),
              );
            },
          },
          {
            label: "Correo",
            icon: "mail",
            disabled: !tieneCorreo,
            onClick: () => {
              void openSupportContact(item, "gmail").catch(() =>
                showToast({ title: "No se pudo abrir el correo", message: "Intenta nuevamente.", tone: "error" }),
              );
            },
          },
        ],
      });

      const estadoItems: ContextMenuItem[] = [];

      if (estado === "abierta" || estado === "pendiente") {
        estadoItems.push({
          label: "Marcar como en curso",
          icon: "play",
          onClick: () => void cambiarEstado(id, "en_curso"),
        });
        estadoItems.push({
          label: "Marcar como resuelta",
          icon: "check",
          onClick: () => void cambiarEstado(id, "resuelta"),
        });
      } else if (estado === "en_curso" || estado === "en_revision") {
        estadoItems.push({
          label: "Marcar como resuelta",
          icon: "check",
          onClick: () => void cambiarEstado(id, "resuelta"),
        });
      } else if (estado === "resuelta" || estado === "cerrada") {
        estadoItems.push({
          label: "Reabrir ticket",
          icon: "refresh",
          onClick: () => void cambiarEstado(id, "en_curso"),
        });
      }

      if (estadoItems.length > 0) {
        menuItems.push({ separator: true }, ...estadoItems);
      }

      menuItems.push({ separator: true });

      menuItems.push({
        label: "Cambiar fecha de creación",
        icon: "history",
        onClick: () => void editarFechaCreacion(item),
      });

      menuItems.push({ separator: true });

      menuItems.push({
        label: "Eliminar solicitud",
        icon: "close",
        danger: true,
        onClick: () =>
          void confirmarYEliminar(id, `el ticket de soporte de ${item.clientName ?? "este cliente"}.`),
      });

      openContextMenu({ x: event.clientX, y: event.clientY, items: menuItems });
    });
  });

  if (isViewActive("soporte")) {
    setBulkActions("soporte", [
      {
        label: "Marcar en curso",
        onClick: (rows) => {
          const ids = rows
            .map((row) => row.dataset.id)
            .filter((id): id is string => Boolean(id));
          if (ids.length === 0) return;
          void Promise.all(
            ids.map((id) => avanzarEstadoSolicitud(id, "en_curso").then((r) => r.ok)),
          ).then((results) => {
            toastResumenBulk("ticket", "tickets", "marcado en curso", "marcados en curso", results);
          });
        },
      },
      {
        label: "Marcar resueltas",
        primary: true,
        onClick: (rows) => {
          const ids = rows
            .map((row) => row.dataset.id)
            .filter((id): id is string => Boolean(id));
          if (ids.length === 0) return;
          void Promise.all(
            ids.map((id) => avanzarEstadoSolicitud(id, "resuelta").then((r) => r.ok)),
          ).then((results) => {
            toastResumenBulk("ticket", "tickets", "resuelto", "resueltos", results);
          });
        },
      },
    ]);
  }
}

/* ── Init ── */

/** Deja visible la cotización pedida saltando a su página. */
function revelarCotizacion(id: string): void {
  if (!lastCotizacionesState) return;

  const todos = listaCotizaciones(lastCotizacionesState);
  const objetivo = todos.find((item) => item.id === id);
  if (!objetivo) return;

  if (cotizacionesSearchQuery && !coincideBusquedaSolicitud(objetivo, cotizacionesSearchQuery)) {
    cotizacionesSearchQuery = "";
    const input = document.getElementById("cotizaciones-search") as HTMLInputElement | null;
    if (input) input.value = "";
  }

  const items = filtrarCotizaciones(todos);
  const index = items.findIndex((item) => item.id === id);
  if (index < 0) return;

  setPage(COTIZACIONES_PAG_KEY, Math.floor(index / PAGE_SIZE) + 1);
  void renderCotizaciones(lastCotizacionesState);
}

/** Deja visible el ticket o la mantención pedida en Soporte. */
function revelarSoporte(id: string): void {
  if (!lastSoporteState) return;

  const state = lastSoporteState;
  const esMantencion = state.cotizaciones.some(
    (item) => item.esMantenimiento === true && item.id === id,
  );

  if (esMantencion) {
    renderCotizacionesMantencion(state);
    return;
  }

  const items = sortNewestFirst(
    state.soporte,
    (item) => getSolicitudDate(item)?.getTime() ?? 0,
  );
  const index = items.findIndex((item) => item.id === id);
  if (index < 0) return;

  setPage(SOPORTE_PAG_KEY, Math.floor(index / PAGE_SIZE) + 1);
  void renderSoporte(state);
}

export function initSolicitudesViews(): void {
  wireSearchCotizaciones();

  subscribeSolicitudes((state) => {
    resetPage(COTIZACIONES_PAG_KEY);
    resetPage(SOPORTE_PAG_KEY);
    void renderCotizaciones(state);
    void renderSoporte(state);
  });

  registerFocusRevealer("cotizaciones", revelarCotizacion);
  registerFocusRevealer("soporte", revelarSoporte);
}
