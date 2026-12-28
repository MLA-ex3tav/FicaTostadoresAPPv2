import { htmlSinResultados, htmlVacio } from "./estado-vacio";
import { documentContactItems } from "./document-contact";
import { renderLoadingState } from "./loading-state";
import type { SolicitudRemota } from "../lib/web-api";
import {
  getOtDate,
  getSolicitudDate,
  subscribeSolicitudes,
  eliminarSolicitudRemota,
  avanzarEstadoSolicitud,
  marcarModificacionOt,
  actualizarCotizacionRemota,
  type SolicitudesState,
} from "../services/solicitudes";
import { sortNewestFirst } from "../lib/recency";
import { coincideBusquedaSolicitud } from "../lib/solicitud-search";
import {
  obtenerCotizacionPdf,
  obtenerOrdenTrabajoPdf,
  invalidarCotizacionPdf,
  invalidarOrdenTrabajoPdf,
} from "../services/cotizacion-pdf";
import { choosePdfMoneda, abrirPdfConMonedas } from "./pdf-currency";
import { animate } from "motion";
import { showToast } from "./toast";
import { textoCorreoDocumento } from "./correo-aprobacion";
import { htmlDatosDesactualizados, htmlErrorCarga } from "./error-carga";
import { toastEmailError, toastPdfError } from "./toast-messages";
import { enviarCorreo, getGmailEmail } from "../lib/email";
import { enviarConAvion } from "./correo-vuelo";
import { renderIcon } from "./icons";
import { setNavBadge } from "./sidebar";
import { agruparMenu, openContextMenu, type ContextMenuItem } from "./context-menu";
import { openNuevaCotizacion } from "./nueva-cotizacion";
import { tieneCotizacion } from "../lib/origen-solicitud";
import { showConfirmDialog, showPromptDialog } from "./confirm-dialog";
import { compartirPdf } from "./pdf-share";
import { conLoader } from "./loader";
import { openOtEditorModal } from "./ot-editor-modal";
import { pageSlice, renderPagination, resetPage, setPage, PAGE_SIZE } from "./pagination";
import { registerFocusRevealer, focusSolicitud } from "./focus";
import { editarFechaCreacion } from "./date-edit";
import { isTauriDev } from "../lib/runtime";

const OT_ESTADO_LABELS: Record<string, string> = {
  aprobada_ot: "Por iniciar",
  en_produccion: "En producción",
  terminada: "Terminada",
  entregada: "Entregada",
};

const OT_ESTADOS = ["aprobada_ot", "en_produccion", "terminada", "entregada"];

function escapeHtml(value: unknown): string {
  const entities: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };

  return String(value ?? "").replace(/[&<>"']/g, (char) => entities[char] ?? char);
}

function formatFecha(date: Date | null): string {
  if (!date) return "—";

  return date.toLocaleDateString("es-CL", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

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

function otEstadoLabel(item: SolicitudRemota): string {
  const estado = typeof item.estado === "string" && item.estado.trim()
    ? item.estado
    : "aprobada_ot";

  return OT_ESTADO_LABELS[estado] ?? estado;
}

function otEstadoClass(estado: string): string {
  switch (estado) {
    case "entregada":
    case "terminada":
      return "status-text status-text--done";
    case "en_produccion":
      return "status-text status-text--progress";
    default:
      return "status-text status-text--pending";
  }
}

function otEstadoTexto(item: SolicitudRemota): string {
  const estado = typeof item.estado === "string" && item.estado.trim()
    ? item.estado
    : "aprobada_ot";

  return `<span class="${otEstadoClass(estado)}">${escapeHtml(otEstadoLabel(item))}</span>`;
}

function siguienteEstado(estado: string): string | null {
  switch (estado) {
    case "aprobada_ot":
      return "en_produccion";
    case "en_produccion":
      return "terminada";
    case "terminada":
      return "entregada";
    default:
      return null;
  }
}

function siguienteLabel(estado: string): string {
  switch (estado) {
    case "aprobada_ot":
      return "Iniciar producción";
    case "en_produccion":
      return "Marcar terminada";
    case "terminada":
      return "Marcar entregada";
    default:
      return "—";
  }
}

interface OtStatCard {
  id: string;
  label: string;
  value: string;
  tone?: string;
  active?: boolean;
}

let currentOtFilter: string | null = null;
let lastOtState: SolicitudesState | null = null;

let otSearchQuery = "";
let otSearchWired = false;

const OT_PAG_KEY = "ot";

function filtrarBusquedaOt(items: SolicitudRemota[]): SolicitudRemota[] {
  return items.filter((item) => coincideBusquedaSolicitud(item, otSearchQuery));
}

function aplicarBusquedaOt(): void {
  const clearBtn = document.querySelector<HTMLButtonElement>('[data-clear="ot-search"]');
  clearBtn?.classList.toggle("is-visible", otSearchQuery.length > 0);
}

function wireSearchOt(): void {
  const searchInput = document.getElementById("ot-search") as HTMLInputElement | null;
  const clearBtn = document.querySelector<HTMLButtonElement>('[data-clear="ot-search"]');
  if (!searchInput || otSearchWired) return;
  otSearchWired = true;

  searchInput.disabled = false;
  searchInput.value = otSearchQuery;

  searchInput.addEventListener("input", () => {
    otSearchQuery = searchInput.value;
    resetPage(OT_PAG_KEY);
    if (lastOtState) renderOT(lastOtState);
  });

  clearBtn?.addEventListener("click", () => {
    searchInput.value = "";
    otSearchQuery = "";
    resetPage(OT_PAG_KEY);
    if (lastOtState) renderOT(lastOtState);
    searchInput.focus();
  });

  aplicarBusquedaOt();
}

function renderStats(containerId: string, stats: OtStatCard[]): void {
  const el = document.getElementById(containerId);
  if (!el) return;

  el.innerHTML = stats
    .map(
      (card) => `
      <article
        class="stat-card stat-card--interactive${card.active ? " stat-card--active" : ""}${card.tone ? ` stat-card--tone-${card.tone}` : ""}"
        data-ot-filter="${escapeHtml(card.id)}"
        role="button"
        tabindex="0"
        aria-pressed="${card.active ? "true" : "false"}"
        title="${card.active ? `Filtro activo: ${card.label} (clic para ver todas)` : `Filtrar por: ${card.label}`}"
      >
        <div class="stat-card__label">${escapeHtml(card.label)}</div>
        <div class="stat-card__value${card.tone ? ` stat-card__value--${card.tone}` : ""}">${escapeHtml(card.value)}</div>
        ${card.active ? `<span class="stat-card__active-indicator" title="Filtro seleccionado"></span>` : ""}
      </article>`,
    )
    .join("");

  el.querySelectorAll<HTMLElement>("[data-ot-filter]").forEach((cardEl) => {
    const filterId = cardEl.dataset.otFilter;
    if (!filterId) return;

    const toggle = () => {
      if (currentOtFilter === filterId) {
        currentOtFilter = null;
      } else {
        currentOtFilter = filterId;
      }
      resetPage(OT_PAG_KEY);
      if (lastOtState) {
        renderOT(lastOtState);
      }
    };

    cardEl.addEventListener("click", (e) => {
      e.preventDefault();
      toggle();
    });

    cardEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        toggle();
      }
    });
  });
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

/** Cambia el folio propio de una OT desde el menú contextual. */
async function cambiarNumeroOt(item: SolicitudRemota, id: string): Promise<void> {
  const actual = String(item.folioOt ?? "").replace(/\D/g, "");
  const valor = await showPromptDialog({
    title: "Cambiar número de OT",
    fieldLabel: "Número de orden de trabajo",
    message: "Escribe solo el número. Se guardará con el formato OT 0000.",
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
  if (!numero || Number(numero) < 1) {
    showToast({
      title: "Número inválido",
      message: "Ingresa un número de OT válido.",
      tone: "warning",
    });
    return;
  }

  if (Number(numero) === Number(actual) && actual) {
    return;
  }

  // Aviso inmediato con la copia local (el servidor vuelve a validar).
  const folioSolicitado = `OT ${String(Number(numero)).padStart(4, "0")}`;
  const ocupante = lastOtState?.cotizaciones.find(
    (entry) =>
      entry.id !== id &&
      String(entry.folioOt ?? "").trim() === folioSolicitado,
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
    focusSolicitud("ot", String(ocupante.id));
    return;
  }

  const res = await conLoader(
    actualizarCotizacionRemota(id, { numeroOtManual: numero }),
    "Actualizando número…",
  );
  if (!res.ok) {
    if (res.ocupante) {
      focusSolicitud("ot", res.ocupante.id);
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

  invalidarOrdenTrabajoPdf(id);
  invalidarCotizacionPdf(id);
}

function listaOt(state: SolicitudesState): SolicitudRemota[] {
  return sortNewestFirst(
    state.cotizaciones.filter((item) => {
      const estado = typeof item.estado === "string" && item.estado.trim()
        ? item.estado
        : "";
      return OT_ESTADOS.includes(estado);
    }),
    (item) => getOtDate(item)?.getTime() ?? 0,
  );
}

function coincideFiltroOt(item: SolicitudRemota, filtro: string): boolean {
  return filtro === "modificacion"
    ? Boolean(item.necesitaModificacion)
    : item.estado === filtro;
}

/** Deja visible la OT pedida: quita el filtro si la oculta y salta a su página. */
function revelarOt(id: string): void {
  if (!lastOtState) return;

  const items = listaOt(lastOtState);
  const index = items.findIndex((item) => item.id === id);
  if (index < 0) return;

  const objetivo = items[index];
  if (currentOtFilter && !coincideFiltroOt(objetivo, currentOtFilter)) {
    currentOtFilter = null;
  }
  if (otSearchQuery && !coincideBusquedaSolicitud(objetivo, otSearchQuery)) {
    otSearchQuery = "";
    const input = document.getElementById("ot-search") as HTMLInputElement | null;
    if (input) input.value = "";
  }

  const filtro = currentOtFilter;
  const visibles = filtrarBusquedaOt(
    filtro ? items.filter((item) => coincideFiltroOt(item, filtro)) : items,
  );
  const posicion = visibles.findIndex((item) => item.id === id);
  if (posicion < 0) return;

  setPage(OT_PAG_KEY, Math.floor(posicion / PAGE_SIZE) + 1);
  renderOT(lastOtState);
}

function renderOT(state: SolicitudesState): void {
  lastOtState = state;

  const items = listaOt(state);

  const porIniciar = items.filter((item) => item.estado === "aprobada_ot");
  const enProduccion = items.filter((item) => item.estado === "en_produccion");
  const terminadas = items.filter((item) => item.estado === "terminada");
  const entregadas = items.filter((item) => item.estado === "entregada");
  const pendientesMod = items.filter((item) => Boolean(item.necesitaModificacion));

  setNavBadge("ot", pendientesMod.length);

  const statsList: OtStatCard[] = [];
  if (pendientesMod.length > 0) {
    statsList.push({
      id: "modificacion",
      label: "Requieren cambio",
      value: String(pendientesMod.length),
      tone: "warning",
      active: currentOtFilter === "modificacion",
    });
  }
  statsList.push(
    { id: "aprobada_ot", label: "Por iniciar", value: String(porIniciar.length), tone: "warning", active: currentOtFilter === "aprobada_ot" },
    { id: "en_produccion", label: "En producción", value: String(enProduccion.length), tone: "info", active: currentOtFilter === "en_produccion" },
    { id: "terminada", label: "Terminadas", value: String(terminadas.length), tone: "accent", active: currentOtFilter === "terminada" },
    { id: "entregada", label: "Entregadas", value: String(entregadas.length), tone: "success", active: currentOtFilter === "entregada" },
  );

  // Sin datos por un error no es cero.
  if (state.error && items.length === 0) statsList.forEach((card) => { card.value = "—"; });
  renderStats("ot-stats", statsList);

  const panel = document.getElementById("ot-list");
  if (!panel) return;

  if (items.length === 0) {
    if (state.loading) {
      panel.innerHTML = `
        ${renderLoadingState("Cargando órdenes…")}`;
    } else if (state.error) {
      panel.innerHTML = htmlErrorCarga("No se pudieron cargar las órdenes de trabajo", state);
    } else {
      panel.innerHTML = htmlVacio({
        titulo: "Aún no hay órdenes de trabajo",
        texto: "Al aprobar una cotización, su orden aparece aquí.",
        accion: { texto: "Ir a Cotizaciones", pulsa: '.nav-item[data-view="cotizaciones"]' },
      });
    }
    return;
  }

  aplicarBusquedaOt();

  const filtro = currentOtFilter;
  const filteredItems = filtrarBusquedaOt(
    filtro ? items.filter((item) => coincideFiltroOt(item, filtro)) : items,
  );

  if (filteredItems.length === 0) {
    if (otSearchQuery.trim()) {
      panel.innerHTML = htmlSinResultados(
        `Ninguna orden coincide con “${otSearchQuery.trim()}”.`,
        "ot-search",
      );
      return;
    }

    const activeCard = statsList.find((c) => c.id === currentOtFilter);
    const activeLabel = activeCard ? activeCard.label : "esta categoría";
    panel.innerHTML = `
      <div class="empty-state">
        <div class="empty-state__icon" aria-hidden="true">${renderIcon("information", { size: 26 })}</div>
        <h2 class="empty-state__title">Sin órdenes en "${escapeHtml(activeLabel)}"</h2>
        <p class="empty-state__text">No hay órdenes de trabajo en esta etapa actualmente.</p>
        <div class="empty-state__actions"><button type="button" class="btn btn--secondary" id="ot-btn-clear-empty">
          Mostrar todas (${items.length})
        </button></div>
      </div>`;

    panel.querySelector("#ot-btn-clear-empty")?.addEventListener("click", () => {
      currentOtFilter = null;
      renderOT(state);
    });
    return;
  }

  const activeCard = statsList.find((c) => c.id === currentOtFilter);
  const filterBannerHtml = activeCard
    ? `<div class="ot-filter-bar">
        <div class="ot-filter-bar__badge">
          <span>Filtrando por: <strong>${escapeHtml(activeCard.label)}</strong> (${filteredItems.length} de ${items.length})</span>
        </div>
        <button type="button" class="ot-filter-bar__clear" id="ot-btn-clear-filter" title="Quitar filtro">
          ${renderIcon("close", { size: 14 })} Mostrar todas
        </button>
      </div>`
    : "";

  const rows = pageSlice(OT_PAG_KEY, filteredItems)
    .map((item) => {
      const cliente = escapeHtml(item.clientName ?? "Sin nombre");
      // En OT se muestra primero el folio propio; si es una OT antigua sin
      // folio OT, se indica el número de cotización de origen con prefijo CO.
      const folioOt = String(item.folioOt ?? "").replace(/\D/g, "");
      const folioOrigen = String(item.folio ?? "").replace(/\D/g, "");
      const numero = folioOt
        ? `OT ${folioOt}`
        : folioOrigen
          ? `CO ${folioOrigen}`
          : "OT —";
      const estado = typeof item.estado === "string" && item.estado.trim()
        ? item.estado
        : "aprobada_ot";
      const next = siguienteEstado(estado);
      const needsMod = Boolean(item.necesitaModificacion);

      const modAlertHtml = needsMod
        ? `<div class="ot-mod-alert-box" title="Pendiente de modificación">
            <span class="ot-mod-alert-box__icon" aria-hidden="true">${renderIcon("alertCircle", { size: 14 })}</span>
            <span class="ot-mod-alert-box__text">${escapeHtml(item.motivoModificacion || "Requiere modificación")}</span>
          </div>`
        : "";

      const acciones = `
        <div class="action-cell" style="display:flex;align-items:center;gap:6px;">
          ${needsMod ? `
            <button type="button" class="btn btn--sm decision-btn decision-btn--warning" data-resolver-mod="${escapeHtml(item.id)}" title="Marcar modificación como atendida / resuelta">
              ${renderIcon("check", { size: 14 })} Resolver cambio
            </button>
          ` : ""}
          ${next ? `
            <button type="button" class="btn btn--sm decision-btn decision-btn--stage" data-avanzar="${escapeHtml(item.id)}" data-next="${next}">
              ${renderIcon("play", { size: 14 })} ${siguienteLabel(estado)}
            </button>
          ` : ""}
        </div>
      `;

      return `<tr data-id="${escapeHtml(item.id)}">
        <td><strong>${cliente}</strong><br><span class="cell-muted">${escapeHtml(numero)}</span>${modAlertHtml}</td>
        <td>${escapeHtml(resumirProductos(item))}</td>
        <td class="cell-fecha">${formatFecha(getSolicitudDate(item))}</td>
        <td>${otEstadoTexto(item)}</td>
        <td>${acciones}</td>
      </tr>`;
    })
    .join("");

  panel.innerHTML = `
    ${htmlDatosDesactualizados(state)}
    ${filterBannerHtml}
    <div class="data-table-wrap">
      <table class="data-table">
        <thead><tr><th>Cliente / OT</th><th>Productos</th><th>Fecha</th><th>Etapa</th><th>Acciones</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <div class="pagination-anchor" data-ot-pager></div>
  `;

  const otTbody = panel.querySelector<HTMLTableSectionElement>("tbody");
  if (otTbody && filteredItems.length <= 200) {
    animate(
      otTbody,
      { opacity: [0.4, 1] },
      { duration: 0.3, ease: [0.16, 1, 0.3, 1] },
    );
  }

  const otPager = panel.querySelector<HTMLElement>("[data-ot-pager]");
  if (otPager) {
    renderPagination(otPager, OT_PAG_KEY, filteredItems.length, () => {
      if (lastOtState) renderOT(lastOtState);
    });
  }

  panel.querySelector("#ot-btn-clear-filter")?.addEventListener("click", () => {
    currentOtFilter = null;
    resetPage(OT_PAG_KEY);
    renderOT(state);
  });

  const abrirPdf = async (id: string): Promise<void> => {
    const item = items.find((ot) => ot.id === id);
    if (!item) return;

    try {
      await abrirPdfConMonedas(
        item,
        (moneda) => obtenerOrdenTrabajoPdf(item, moneda),
        { onEdit: () => openOtEditorModal(item), editLabel: "Editar OT" },
      );
    } catch (error) {
      console.error("Error al generar PDF de OT:", error);
      toastPdfError("No se pudo generar la Orden de Trabajo.");
    }
  };

  const abrirCotizacionPdf = async (id: string): Promise<void> => {
    const item = items.find((ot) => ot.id === id);
    if (!item) return;

    try {
      await abrirPdfConMonedas(
        item,
        (moneda) => obtenerCotizacionPdf(item, moneda),
        { onEdit: () => openNuevaCotizacion(item) },
      );
    } catch (error) {
      console.error("Error al generar PDF de Cotización:", error);
      toastPdfError("No se pudo generar la cotización.");
    }
  };

  const avanzar = async (id: string, nextEstado: string): Promise<void> => {
    const result = await avanzarEstadoSolicitud(id, nextEstado);
    if (!result.ok) {
      showToast({
        title: "Error al actualizar OT",
        message: result.error ?? "Ocurrió un error al cambiar la etapa de producción.",
        tone: "error",
      });
    } else if (result.queued) {
      showToast({
        title: "Cambio guardado sin conexión",
        message: "La nueva etapa se enviará automáticamente cuando se recupere la conexión.",
        tone: "info",
      });
    }
  };

  const eliminar = async (id: string, nombreCliente: string): Promise<void> => {
    const confirmado = await showConfirmDialog({
      title: "¿Eliminar orden de trabajo?",
      message: `Se eliminará permanentemente la OT de ${nombreCliente}. Esta acción no se puede deshacer.`,
      confirmText: "Sí, eliminar",
      cancelText: "Cancelar",
      tone: "danger",
    });
    if (!confirmado) return;

    const result = await conLoader(
      eliminarSolicitudRemota(id),
      "Eliminando…",
    );
    if (!result.ok) {
      showToast({
        title: "Error al eliminar OT",
        message: result.error ?? "No se pudo eliminar la orden de trabajo.",
        tone: "error",
      });
    }
  };

  panel.querySelectorAll<HTMLButtonElement>('[data-resolver-mod]').forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const id = btn.dataset.resolverMod;
      if (!id) return;

      btn.disabled = true;
      try {
        const res = await conLoader(marcarModificacionOt(id, false), "Resolviendo modificación…");
        if (!res.ok) {
          showToast({
            title: "No se pudo actualizar la OT",
            message: res.error ?? "No se pudo actualizar el estado de la OT.",
            tone: "error",
          });
        }
      } finally {
        btn.disabled = false;
      }
    });
  });

  panel.querySelectorAll<HTMLButtonElement>('[data-personalizar]').forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.dataset.personalizar;
      if (!id) return;
      const item = items.find((ot) => ot.id === id);
      if (item) {
        openOtEditorModal(item);
      }
    });
  });

  panel.querySelectorAll<HTMLButtonElement>('[data-avanzar]').forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const id = btn.dataset.avanzar;
      const nextEstado = btn.dataset.next;
      if (!id || !nextEstado) return;

      btn.disabled = true;
      const originalText = btn.textContent;
      btn.textContent = "Actualizando…";

      try {
        await avanzar(id, nextEstado);
      } finally {
        btn.disabled = false;
        btn.textContent = originalText ?? "—";
      }
    });
  });

  panel.querySelectorAll<HTMLTableRowElement>("tbody tr[data-id]").forEach((row) => {
    row.addEventListener("click", (event) => {
      const id = row.dataset.id;
      if (!id) return;

      const target = event.target as HTMLElement;
      if (target.closest("button")) return;

      event.preventDefault();
      event.stopPropagation();
      void abrirPdf(id);
    });

    row.addEventListener("contextmenu", (event) => {
      const id = row.dataset.id;
      if (!id) return;

      const item = items.find((ot) => ot.id === id);
      if (!item) return;

      event.preventDefault();
      event.stopPropagation();

      const estado = typeof item.estado === "string" && item.estado.trim()
        ? item.estado
        : "aprobada_ot";
      const next = siguienteEstado(estado);
      const emailOt: ContextMenuItem = {
        label: "Enviar la OT por correo",
        icon: "send",
        onClick: () => {
          void (async () => {
            const monedaPdf = await choosePdfMoneda(item);
            if (!monedaPdf) return;
            await enviarConAvion(String(item.clientEmail), async () => {
              const { pdf } = await obtenerOrdenTrabajoPdf(item, monedaPdf);
              await enviarCorreo({
                to: String(item.clientEmail),
                ...textoCorreoDocumento(item, "orden de trabajo", pdf.fileName, await getGmailEmail()),
                pdf,
              });
            });
          })().catch((error) => {
            toastEmailError(error instanceof Error ? error.message : String(error));
          });
        },
      };
      const principales: ContextMenuItem[] = [
        { label: "Ver PDF de OT", icon: "fileText", onClick: () => void abrirPdf(id) },
        { label: "Editar OT", icon: "pencil", onClick: () => openOtEditorModal(item) },
        ...(isTauriDev()
          ? [{
              label: "Regenerar PDF de OT",
              icon: "refresh" as const,
              onClick: () => {
                invalidarOrdenTrabajoPdf(id);
                invalidarCotizacionPdf(id);
                void abrirPdf(id);
              },
            }]
          : []),
      ];
      const cambios: ContextMenuItem[] = [];

      if (item.necesitaModificacion) {
        cambios.push({
          label: "Resolver cambio pendiente",
          icon: "check",
          onClick: async () => {
            const res = await conLoader(marcarModificacionOt(id, false), "Resolviendo modificación…");
            if (!res.ok) {
              showToast({
                title: "No se pudo resolver la modificación",
                message: res.error ?? "No se pudo resolver la modificación.",
                tone: "error",
              });
            }
          },
        });
      }
      cambios.push({
        label: item.necesitaModificacion ? "Editar el cambio pendiente" : "Solicitar cambio",
        icon: "alertCircle",
        onClick: async () => {
          const motivo = await showPromptDialog({
            title: item.necesitaModificacion ? "Editar el cambio pendiente" : "Solicitar cambio en la OT",
            defaultValue: item.necesitaModificacion ? String(item.motivoModificacion ?? "") : "",
            fieldLabel: "Cambio solicitado",
            message: "Describe qué necesitas modificar. La orden quedará marcada con un cambio pendiente.",
            placeholder: "Ej: Modificar capacidad, reajustar pagos, cambiar color de equipo o fecha de entrega...",
            confirmText: "Guardar solicitud",
            cancelText: "Cancelar",
            tone: "warning",
            icon: "alertCircle",
          });
          if (motivo !== null && motivo.trim()) {
            const res = await conLoader(marcarModificacionOt(id, true, motivo.trim()), "Guardando pendiente…");
            if (!res.ok) {
              showToast({ title: "No se pudo guardar el cambio", message: res.error ?? "Intenta nuevamente.", tone: "error" });
            } else {
              showToast({
                title: "OT marcada para modificación",
                message: "La OT figura ahora con solicitud de cambio.",
                tone: "warning",
              });
            }
          }
        },
      });

      const etapa: ContextMenuItem[] = [];
      if (next) {
        etapa.push({
          label: siguienteLabel(estado),
          icon: "play",
          onClick: () => void avanzar(id, next),
        });
      }
      if (estado === "en_produccion" || estado === "terminada") {
        const enProduccion = estado === "en_produccion";
        etapa.push({
          label: enProduccion ? "Devolver a «Por iniciar»" : "Devolver a producción",
          icon: "history",
          onClick: () => void avanzar(id, enProduccion ? "aprobada_ot" : "en_produccion"),
        });
      }

      const conCotizacion = tieneCotizacion(item);
      const compartir: ContextMenuItem[] = [
          ...(conCotizacion ? [{
            label: "Compartir cotización",
            icon: "clipboardList" as const,
            onClick: () => {
              void (async () => {
                const monedaPdf = await choosePdfMoneda(item);
                if (!monedaPdf) return;
                const { pdf } = await obtenerCotizacionPdf(item, monedaPdf);
                await compartirPdf(item, pdf);
              })().catch(() => {
                toastPdfError("No se pudo generar la cotización.");
              });
            },
          }] : []),
          {
            label: "Compartir OT",
            icon: "fileText",
            onClick: () => {
              void (async () => {
                const monedaPdf = await choosePdfMoneda(item);
                if (!monedaPdf) return;
                const { pdf } = await obtenerOrdenTrabajoPdf(item, monedaPdf);
                await compartirPdf(item, pdf);
              })().catch(() => {
                toastPdfError("No se pudo generar la Orden de Trabajo.");
              });
            },
          },
      ];

      const documentos: ContextMenuItem[] = [
        ...(conCotizacion ? [{
          label: "Ver cotización",
          icon: "clipboardList" as const,
          onClick: () => void abrirCotizacionPdf(id),
        },
          ...(isTauriDev()
            ? [{
                label: "Regenerar PDF de cotización",
                icon: "refresh" as const,
                onClick: () => {
                  invalidarCotizacionPdf(id);
                  invalidarOrdenTrabajoPdf(id);
                  void abrirCotizacionPdf(id);
                },
              }]
            : []),
        { separator: true as const }] : []),
        ...compartir,
      ];

      const menuItems = agruparMenu(
        principales,
        [...etapa, ...cambios],
        [
          ...documentContactItems(item, "Orden de trabajo Tostadores FICA", { email: emailOt }),
          { label: "Documentos PDF", icon: "fileText", children: documentos },
          {
            label: "Número y fecha",
            icon: "hash",
            children: [
              { label: "Cambiar N° de OT", icon: "hash", onClick: () => void cambiarNumeroOt(item, id) },
              { label: "Cambiar fecha de creación", icon: "calendar", onClick: () => void editarFechaCreacion(item) },
            ],
          },
        ],
        [{
          label: "Eliminar OT",
          icon: "trash",
          danger: true,
          onClick: () => void eliminar(id, String(item.clientName ?? "este cliente")),
        }],
      );

      openContextMenu({
        x: event.clientX,
        y: event.clientY,
        header: { title: String(item.clientName ?? "").trim() || "Sin nombre", detail: String(item.folioOt ?? item.folio ?? "") },
        anchor: row,
        items: menuItems,
      });
    });
  });
}

export function initOTView(): void {
  wireSearchOt();

  document
    .querySelector<HTMLButtonElement>('[data-action="nueva-ot"]')
    ?.addEventListener("click", () => {
      openOtEditorModal(
        {
          id: "",
          clientName: "",
          clientPhone: "",
          clientEmail: "",
          clientRut: "",
          clientAddress: "",
          clienteTipo: "persona",
          message: "",
          products: [],
          estado: "aprobada_ot",
          enOT: true,
          createdAt: new Date().toISOString(),
        } as unknown as SolicitudRemota,
        { mode: "create" },
      );
    });

  subscribeSolicitudes((state) => {
    resetPage(OT_PAG_KEY);
    renderOT(state);
  });

  registerFocusRevealer("ot", revelarOt);
}
