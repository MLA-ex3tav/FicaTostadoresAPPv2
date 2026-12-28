import { htmlSinResultados, htmlVacio } from "./estado-vacio";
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
  estadoSoporte,
  eliminarSolicitudRemota,
  actualizarCotizacionRemota,
  type SolicitudesState,
} from "../services/solicitudes";
import {
  obtenerCotizacionPdf,
  invalidarCotizacionPdf,
  invalidarOrdenTrabajoPdf,
} from "../services/cotizacion-pdf";
import { abrirPdfConMonedas, choosePdfMoneda } from "./pdf-currency";
import { showToast } from "./toast";
import { rechazarConDeshacer } from "./deshacer";
import { htmlDatosDesactualizados, htmlErrorCarga } from "./error-carga";
import {
  enviarCorreoAprobacion,
  enviarCorreosAprobacion,
  nombreDocumento,
  textoCorreoDocumento,
  tieneCorreoValido,
} from "./correo-aprobacion";
import { toastEmailError, toastPdfError } from "./toast-messages";
import { renderIcon, type IconName } from "./icons";
import { setNavBadge } from "./sidebar";
import { agruparMenu, openContextMenu, type ContextMenuItem } from "./context-menu";
import { editarFechaCreacion } from "./date-edit";
import { attachMiddleDelete } from "./middle-delete";
import { attachSelectableRow, setBulkActions, toastResumenBulk } from "./multi-select";
import { openNuevaCotizacion } from "./nueva-cotizacion";
import { documentContactItems } from "./document-contact";
import { enviarWhatsAppPdf } from "../lib/contact";
import { getGmailEmail, enviarCorreo } from "../lib/email";
import { enviarConAvion } from "./correo-vuelo";
import { showConfirmDialog, showPromptDialog } from "./confirm-dialog";
import { compartirPdf } from "./pdf-share";
import { conLoader } from "./loader";
import { renderRowsChunked, scrollActualContenido } from "./chunk-render";
import { openSoporteModal, formatIssueCategory } from "./soporte-modal";
import { pageSlice, renderPagination, resetPage, setPage, PAGE_SIZE } from "./pagination";
import { registerFocusRevealer, focusSolicitud, type VistaConFoco } from "./focus";
import { origenLabel, origenSolicitud, tieneCotizacion } from "../lib/origen-solicitud";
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
    .filter((value, indice, lista) => lista.indexOf(value) === indice)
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
  html: string,
): void {
  const el = document.getElementById(containerId);
  if (el) el.innerHTML = html;
}

function renderPanelError(containerId: string, title: string, state: SolicitudesState): void {
  const el = document.getElementById(containerId);
  if (el) el.innerHTML = htmlErrorCarga(title, state);
}

/** Sin datos por un error no es cero: se muestra un guion. */
function conteo(total: number, state: SolicitudesState, hayDatos: boolean): string {
  return state.error && !hayDatos ? "—" : String(total);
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

/** Una cotización ya aprobada no se vuelve a aprobar: solo falta crear su OT. */
/** Submenú común de cotizaciones y mantenciones. */
function numeroYFechaMenu(item: SolicitudRemota, tipo: "cotizacion" | "mantencion"): ContextMenuItem {
  return {
    label: "Número y fecha",
    icon: "hash",
    children: [
      {
        label: tipo === "mantencion" ? "Cambiar N° de mantención" : "Cambiar N° de cotización",
        icon: "hash",
        onClick: () => void cambiarNumeroCotizacion(item, tipo),
      },
      {
        label: "Cambiar fecha de creación",
        icon: "calendar",
        onClick: () => void editarFechaCreacion(item),
      },
    ],
  };
}

function etiquetaAprobar(estado: string): string {
  return estado === "aprobada" ? "Pasar a OT" : "Aprobar";
}

/** Aprueba varias, avisando antes a cuántos clientes se les escribirá. */
async function aprobarVarias(ids: string[]): Promise<void> {
  const items = ids
    .map((id) => lastCotizacionesState?.cotizaciones.find((item) => item.id === id))
    .filter((item): item is SolicitudRemota => Boolean(item));
  if (items.length === 0) return;

  const conCorreo = items.filter(tieneCorreoValido).length;
  const sinCorreo = items.length - conCorreo;
  const una = items.length === 1;
  const confirmado = await showConfirmDialog({
    title: una ? "¿Aprobar la cotización?" : `¿Aprobar ${items.length} cotizaciones?`,
    message: `${una ? "Pasará" : "Pasarán"} a Órdenes de trabajo. ${
      conCorreo === 0
        ? "No se enviarán correos: ningún cliente tiene uno válido."
        : `Se enviará el PDF por correo a ${conCorreo} ${conCorreo === 1 ? "cliente" : "clientes"}${
            sinCorreo > 0 ? `; ${sinCorreo} no ${sinCorreo === 1 ? "tiene" : "tienen"} correo válido` : ""
          }.`
    }`,
    confirmText: conCorreo > 0 ? "Aprobar y enviar" : "Aprobar",
    tone: "info",
  });
  if (!confirmado) return;

  const resultados = await Promise.all(items.map((item) => aprobarCotizacion(String(item.id))));
  toastResumenBulk("cotización", "cotizaciones", "aprobada", "aprobadas", resultados.map((r) => r.ok));
  // Aunque alguna no se haya aprobado, las demás sí avisan al cliente.
  await enviarCorreosAprobacion(items.filter((_, index) => resultados[index].ok));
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
      value: conteo(pendientes.length, state, items.length > 0),
      icon: "clipboardList",
      tone: "accent",
      hint: state.loading ? "Actualizando…" : undefined,
    },
    { label: "Hoy", value: conteo(hoy.length, state, items.length > 0), icon: "sun", tone: "info" },
    { label: "Esta semana", value: conteo(semana.length, state, items.length > 0), icon: "history" },
    { label: "En OT", value: conteo(enOt.length, state, state.cotizaciones.length > 0), icon: "check", tone: "success" },
  ]);

  setNavBadge("cotizaciones", pendientes.length);

  aplicarBusquedaCotizaciones();
  const filteredItems = filtrarCotizaciones(items);

  if (items.length === 0) {
    if (state.error) {
      renderPanelError("cotizaciones-list", "No se pudieron cargar las cotizaciones", state);
    } else if (state.loading) {
      renderPanelMessage(
        "cotizaciones-list",
        renderLoadingState("Cargando cotizaciones…"),
      );
    } else {
      renderPanelMessage(
        "cotizaciones-list",
        htmlVacio({
          titulo: "Sin cotizaciones activas",
          texto: "Las aprobadas pasan a OT y las terminadas, al Historial.",
          accion: { texto: "Nueva cotización", pulsa: '[data-action="nueva-cotizacion"]', primaria: true },
        }),
      );
    }
    aplicarBusquedaCotizaciones();
    return;
  }

  if (filteredItems.length === 0) {
    renderPanelMessage(
      "cotizaciones-list",
      cotizacionesSearchQuery.trim()
        ? htmlSinResultados(
            `Ninguna cotización coincide con “${cotizacionesSearchQuery.trim()}”.`,
            "cotizaciones-search",
          )
        : `<div data-sin-origen>${htmlVacio({
            titulo: cotizacionesOrigen === "web" ? "Sin cotizaciones de la web" : "Sin cotizaciones de la app",
            texto: "Hay otras con distinto origen.",
            accion: { texto: "Ver todas", pulsa: "" },
          })}</div>`,
    );
    document.querySelector("[data-sin-origen] button")?.addEventListener("click", () => {
      const origen = document.getElementById("cotizaciones-origen") as HTMLSelectElement | null;
      if (!origen) return;
      origen.value = "all";
      origen.dispatchEvent(new Event("change", { bubbles: true }));
    });
    aplicarBusquedaCotizaciones();
    return;
  }

  const pageItems = pageSlice(COTIZACIONES_PAG_KEY, filteredItems);

  const rows = pageItems.map((item) => {
      const cliente = escapeHtml(item.clientName ?? "Sin nombre");
      const contacto = escapeHtml(item.clientPhone ?? item.clientEmail ?? "—");
      // Una OT sin cotización devuelta aquí sin conexión aún no tiene número CO.
      const folio = tieneCotizacion(item)
        ? String(item.folio ?? item.id ?? "").replace(/\D/g, "")
        : "";
      const numero = folio ? `CO ${folio}` : "CO -";
      const origen = origenSolicitud(item);
      const estado = getEstado(item, "pendiente");
      const esEditable = !["aprobada_ot", "rechazada", "completada"].includes(estado);
      const esNueva = nuevas.has(String(item.id ?? ""));

      const acciones = esEditable
        ? `<div class="action-cell">
            <button class="btn btn--sm decision-btn decision-btn--approve" type="button" data-action="aprobar" data-id="${escapeHtml(item.id)}">
              ${renderIcon("check", { size: 14 })} ${etiquetaAprobar(estado)}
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
        <td class="cell-fecha">${formatFecha(getSolicitudDate(item))}</td>
        <td><span data-revision-visual>${estadoConRevisionHtml(item)}</span>${item.necesitaModificacion ? ` <span class="status-text status-text--error" style="margin-left:4px;" title="Modificación requerida">⚠️ Modificar</span>` : ""}</td>
        <td>${acciones}</td>
      </tr>`;
    });

  const panel = document.getElementById("cotizaciones-list");
  if (!panel) return;

  const scrollTop = scrollActualContenido();
  panel.innerHTML = `
    ${htmlDatosDesactualizados(state)}
    <div class="data-table-wrap">
      <table class="data-table">
        <thead><tr><th>Cliente</th><th>Productos</th><th>Fecha</th><th>Estado</th><th>Acciones</th></tr></thead>
        <tbody></tbody>
      </table>
    </div>
    <div class="pagination-anchor" data-cotizaciones-pager></div>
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

    // Al aprobar, se envía automáticamente el correo con la cotización adjunta.
    await enviarCorreoAprobacion(item);
  };

  const rechazar = async (id: string): Promise<void> => {
    const item = state.cotizaciones.find((cotizacion) => cotizacion.id === id);

    if (item) marcarVista(item);

    if (item) await rechazarConDeshacer([item]);
  };

  panel.querySelectorAll<HTMLButtonElement>('[data-action="aprobar"]').forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.id;
      if (!id) return;

      const original = btn.innerHTML;
      btn.disabled = true;
      btn.textContent = "Aprobando…";
      try {
        await aprobar(id);
      } finally {
        btn.disabled = false;
        btn.innerHTML = original;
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

      const principales: ContextMenuItem[] = [{
        label: "Ver PDF",
        icon: "fileText",
        onClick: () => void abrirPdf(id),
      }];

      if (isTauriDev()) {
        principales.push({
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
        principales.push({
          label: "Editar cotización",
          icon: "pencil",
          onClick: () => openNuevaCotizacion(item),
        });
      }

      const decision: ContextMenuItem[] = [];
      const compartir: ContextMenuItem[] = [];
      const attachments: { email?: ContextMenuItem; whatsapp?: ContextMenuItem } = {};

      if (esEditable) {
        decision.push({
          label: etiquetaAprobar(estado),
          success: true,
          icon: "check",
          onClick: () => void aprobar(id),
        });
        decision.push({
          label: "Rechazar",
          danger: true,
          icon: "close",
          onClick: () => void rechazar(id),
        });
      }

      // El envío directo con PDF adjunto requiere una cotización aprobada.
      if (estado === "aprobada_ot") {
        compartir.push({
          label: "Compartir PDF",
          icon: "send",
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
          attachments.email = {
            label: "Enviar la cotización por correo",
            icon: "fileText",
            onClick: () => {
              void (async () => {
                const monedaPdf = await choosePdfMoneda(item);
                if (!monedaPdf) return;
                await enviarConAvion(String(item.clientEmail), async () => {
                  const { pdf } = await obtenerCotizacionPdf(item, monedaPdf);
                  await enviarCorreo({
                    to: String(item.clientEmail),
                    ...textoCorreoDocumento(item, "cotización", pdf.fileName, await getGmailEmail()),
                    pdf,
                  });
                });
              })().catch((error) => {
                toastEmailError(error instanceof Error ? error.message : String(error));
              });
            },
          };
        }

        if (item.clientPhone) {
          attachments.whatsapp = {
            label: "Enviar la cotización por WhatsApp",
            icon: "fileText",
            onClick: () => {
              void (async () => {
                const monedaPdf = await choosePdfMoneda(item);
                if (!monedaPdf) return;
                const { pdf } = await obtenerCotizacionPdf(item, monedaPdf);
                await enviarWhatsAppPdf(
                  String(item.clientPhone),
                  pdf,
                  `Hola ${item.clientName ?? ""}, te comparto la cotización ${nombreDocumento(pdf.fileName)}.`,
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
          };
        }
      }

      const menuItems = agruparMenu(
        principales,
        decision,
        [
          ...documentContactItems(item, "Cotización Tostadores FICA", attachments),
          ...compartir,
          numeroYFechaMenu(item, "cotizacion"),
        ],
        [{
          label: "Eliminar cotización",
          icon: "trash",
          danger: true,
          onClick: () =>
            void confirmarYEliminar(id, `la cotización de ${item.clientName ?? "este cliente"}.`),
        }],
      );

      openContextMenu({
        x: event.clientX,
        y: event.clientY,
        header: { title: String(item.clientName ?? "").trim() || "Sin nombre", detail: String(item.folio ?? "") },
        anchor: row,
        items: menuItems,
      });
    });
  });

  // Se registran siempre: la lista suele cargarse antes de abrir la sección.
  setBulkActions("cotizaciones", [
    {
      label: "Aprobar todas",
      primary: true,
      onClick: (rows) => {
        const ids = rows
          .map((row) => row.dataset.id)
          .filter((id): id is string => Boolean(id));
        if (ids.length === 0) return;
        void aprobarVarias(ids);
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
        void rechazarConDeshacer(
          ids
            .map((id) => state.cotizaciones.find((item) => item.id === id))
            .filter((item): item is SolicitudRemota => Boolean(item)),
        );
      },
    },
  ]);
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
        <td class="cell-fecha">${formatFecha(getSolicitudDate(item))}</td>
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
        header: { title: String(item.clientName ?? "").trim() || "Sin nombre", detail: String(item.folio ?? "") },
        anchor: row,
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
            icon: "pencil",
            onClick: () => openNuevaCotizacion(item),
          },
          { separator: true },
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
              void rechazarConDeshacer([item]);
            },
          },
          { separator: true },
          ...documentContactItems(item, "Cotización de mantención Tostadores FICA"),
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
          numeroYFechaMenu(item, "mantencion"),
          { separator: true },
          {
            label: "Eliminar cotización",
            icon: "trash",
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
      if (!id) return;

      button.disabled = true;
      if (button.dataset.mantencionAction === "rechazar") {
        const item = items.find((entry) => entry.id === id);
        if (item) void rechazarConDeshacer([item]).finally(() => { button.disabled = false; });
        return;
      }

      void aprobarMantencion(id).then((result) => {
        if (!result.ok) {
          button.disabled = false;
          showToast({
            title: "Error al aprobar",
            message: result.error ?? "No se pudo aprobar la mantención.",
            tone: "error",
          });
          return;
        }

        showToast({
          title: "Mantención aprobada",
          message: "Quedó aprobada y sigue en Soporte técnico.",
          tone: "success",
          icon: "check",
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

  const abiertas = items.filter((item) => estadoSoporte(item) === "abierta");
  const enCurso = items.filter((item) => estadoSoporte(item) === "en_curso");
  const resueltas = items.filter((item) =>
    ["resuelta", "cerrada"].includes(estadoSoporte(item)),
  );
  const esteMes = items.filter((item) => isThisMonth(getSolicitudDate(item)));

  renderStats("soporte-stats", [
    { label: "Abiertas", value: conteo(abiertas.length, state, items.length > 0), icon: "clipboardList", tone: "warning" },
    { label: "En curso", value: conteo(enCurso.length, state, items.length > 0), icon: "play", tone: "info" },
    { label: "Resueltas", value: conteo(resueltas.length, state, items.length > 0), icon: "check", tone: "success" },
    { label: "Este mes", value: conteo(esteMes.length, state, items.length > 0), icon: "history" },
  ]);

  setNavBadge("soporte", abiertas.length);

  if (items.length === 0) {
    if (state.error) {
      renderPanelError("soporte-list", "No se pudieron cargar las solicitudes", state);
    } else if (state.loading) {
      renderPanelMessage(
        "soporte-list",
        renderLoadingState("Cargando solicitudes…"),
      );
    } else {
      renderPanelMessage(
        "soporte-list",
        htmlVacio({
          titulo: "Sin solicitudes de soporte",
          texto: "Las que lleguen desde la web aparecen aquí. También puedes cotizar una mantención.",
          accion: { texto: "Cotizar mantención", pulsa: '[data-action="nueva-cotizacion-mantencion"]', primaria: true },
        }),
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
      const estadoActual = estadoSoporte(item);
      const accionesEstado =
        estadoActual === "abierta"
          ? `<button class="btn btn--sm decision-btn decision-btn--approve" type="button" data-soporte-action="en_curso" data-id="${escapeHtml(item.id)}">${renderIcon("headphones", { size: 13 })} Atender</button>
             <button class="btn btn--sm decision-btn" type="button" data-soporte-action="resuelta" data-id="${escapeHtml(item.id)}">${renderIcon("check", { size: 13 })} Resolver</button>`
          : estadoActual === "en_curso"
            ? `<button class="btn btn--sm decision-btn decision-btn--approve" type="button" data-soporte-action="resuelta" data-id="${escapeHtml(item.id)}">${renderIcon("check", { size: 13 })} Resolver</button>`
            : "";
      const acciones = `<div class="cliente-actions action-cell">
        ${accionesEstado}
        <button type="button" class="cliente-contact" data-support-contactar="${escapeHtml(item.id)}" aria-haspopup="menu" ${!String(item.clientPhone ?? "").replace(/\D/g, "") && !String(item.clientEmail ?? "").trim() ? 'disabled title="Sin teléfono ni correo"' : ''}>
          ${renderIcon("messageCircle", { size: 16 })}<span>Contactar</span>${renderIcon("angleRight", { size: 12, className: "cliente-contact__chevron" })}
        </button>
      </div>`;

      return `<tr data-id="${escapeHtml(item.id)}">
        <td class="cell-client"><strong class="cell-client__name">${cliente}</strong><br><span class="cell-muted cell-client__muted">${contacto}</span>${origenSoporte(item)}</td>
        <td>${equipo}</td>
        <td>${categoria}</td>
        <td class="cell-fecha">${formatFecha(getSolicitudDate(item))}</td>
        <td>${estadoTexto({ ...item, estado: estadoActual }, "abierta")}</td>
        <td>${acciones}</td>
      </tr>`;
    });

  const panel = document.getElementById("soporte-list");
  if (!panel) return;

  panel.innerHTML = `
    ${htmlDatosDesactualizados(state)}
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
        anchor: btn,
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

      const estado = estadoSoporte(item);
      const principales: ContextMenuItem[] = [
        {
          label: "Ver ticket",
          icon: "eye",
          onClick: () => openSoporteModal(item),
        },
      ];

      const tieneTelefono = Boolean(String(item.clientPhone ?? "").replace(/\D/g, ""));
      const tieneCorreo = Boolean(String(item.clientEmail ?? "").trim());
      const contacto: ContextMenuItem = {
        label: "Contactar",
        icon: "messageCircle",
        ...(!tieneTelefono && !tieneCorreo ? { disabled: true, detail: "Sin teléfono ni correo" } : {}),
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
      };

      const estadoItems: ContextMenuItem[] = [];

      if (estado === "abierta") {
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
      } else if (estado === "en_curso") {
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

      const menuItems = agruparMenu(
        principales,
        estadoItems,
        [
          contacto,
          {
            label: "Cambiar fecha de creación",
            icon: "calendar",
            onClick: () => void editarFechaCreacion(item),
          },
        ],
        [{
          label: "Eliminar ticket",
          icon: "trash",
          danger: true,
          onClick: () =>
            void confirmarYEliminar(id, `el ticket de soporte de ${item.clientName ?? "este cliente"}.`),
        }],
      );

      openContextMenu({
        x: event.clientX,
        y: event.clientY,
        header: { title: String(item.clientName ?? "").trim() || "Sin nombre", detail: String(item.equipmentModel ?? "") },
        anchor: row,
        items: menuItems,
      });
    });
  });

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
