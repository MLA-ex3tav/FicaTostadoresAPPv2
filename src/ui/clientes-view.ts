import { htmlSinResultados, htmlVacio } from "./estado-vacio";
import "./clientes-actions.css";
import { renderLoadingState } from "./loading-state";
import { avanzarEstadoSolicitud, getSolicitudDate, eliminarSolicitudRemota, subscribeSolicitudes, type SolicitudesState } from "../services/solicitudes";
import type { SolicitudRemota } from "../lib/web-api";
import { obtenerCotizacionPdf, obtenerOrdenTrabajoPdf, descargarPdf } from "../services/cotizacion-pdf";
import { renderIcon } from "./icons";
import { showToast } from "./toast";
import { htmlErrorCarga } from "./error-carga";
import { toastEmailError, toastPdfError } from "./toast-messages";
import { showConfirmDialog } from "./confirm-dialog";
import { choosePdfMoneda, abrirPdfConMonedas } from "./pdf-currency";
import { openContextMenu, type ContextMenuItem } from "./context-menu";
import { renderRowsChunked, scrollActualContenido } from "./chunk-render";
import { pageSlice, renderPagination, resetPage } from "./pagination";
import { getGmailEmail, enviarCorreo } from "../lib/email";
import { enviarConAvion } from "./correo-vuelo";
import { enviarWhatsAppMensaje } from "../lib/contact";
import { animateModalIn, animateModalOut } from "./motion";
import { trapFocus } from "./focus-trap";
import { openNuevaCotizacion } from "./nueva-cotizacion";
import { dobleLinea } from "./lista";
import { supportContactIcon } from "./support-contact";
import { tieneCotizacion } from "../lib/origen-solicitud";
import { openOtEditorModal } from "./ot-editor-modal";
import { formatIssueCategory, openSoporteModal } from "./soporte-modal";
import { compartirPdf } from "./pdf-share";
import { formatMoney, normalizeMoneda, type Moneda } from "../lib/currency";
import { sortNewestFirst } from "../lib/recency";
import { isValidEmail } from "../lib/email-format";
import { buildClienteGroups } from "../lib/clientes-groups";

let clienteSearchQuery = "";
let clienteSearchWired = false;
let lastClientesState: SolicitudesState | null = null;

const CLIENTES_PAG_KEY = "clientes";

function filtrarClientes(clientes: ClienteInfo[]): ClienteInfo[] {
  const term = clienteSearchQuery.trim().toLowerCase();
  if (!term) return clientes;
  return clientes.filter((c) => {
    const texto = [c.name, c.phone, c.email].filter(Boolean).join(" ").toLowerCase();
    return texto.includes(term);
  });
}

function aplicarFiltroClientes(): void {
  const clearBtn = document.querySelector<HTMLButtonElement>('[data-clear="clientes-search"]');
  clearBtn?.classList.toggle("is-visible", clienteSearchQuery.length > 0);
}

function wireSearchClientes(): void {
  const searchInput = document.getElementById("clientes-search") as HTMLInputElement | null;
  const clearBtn = document.querySelector<HTMLButtonElement>('[data-clear="clientes-search"]');
  if (!searchInput || clienteSearchWired) return;
  clienteSearchWired = true;

  searchInput.disabled = false;
  searchInput.value = clienteSearchQuery;

  searchInput.addEventListener("input", () => {
    clienteSearchQuery = searchInput.value;
    resetPage(CLIENTES_PAG_KEY);
    if (lastClientesState) void renderClientes(lastClientesState);
  });

  clearBtn?.addEventListener("click", () => {
    searchInput.value = "";
    clienteSearchQuery = "";
    resetPage(CLIENTES_PAG_KEY);
    if (lastClientesState) void renderClientes(lastClientesState);
    searchInput.focus();
  });
}

interface ClienteInfo {
  key: string;
  name: string;
  phone: string;
  email: string;
  total: number;
  ultimaFecha: Date | null;
  /** Documentos que pertenecen al cliente. */
  items: SolicitudRemota[];
  /** IDs que son tickets de soporte (para etiquetarlos correctamente). */
  soporteIds: Set<string>;
}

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

/** Contacta a un cliente por WhatsApp o correo con un mensaje (sin adjunto). */
async function contactarCliente(
  _state: SolicitudesState,
  cliente: ClienteInfo,
  canal: "whatsapp" | "correo",
): Promise<void> {
  if (canal === "whatsapp") {
    await enviarWhatsAppMensaje(
      cliente.phone,
      `Hola ${cliente.name}, te contactamos desde Empresas FICA.`,
    );
    return;
  }

  const email = cliente.email.trim();
  if (!email) return;

  if (!isValidEmail(email)) {
    showToast({
      title: "Correo inválido",
      message: "El correo guardado para este cliente no es válido. Corrígelo en una cotización u OT.",
      tone: "warning",
    });
    return;
  }

  const firma = `\n\nSaludos,\nEmpresas Fica\n${await getGmailEmail()}`;
  const body = `Hola ${cliente.name},\n\nTe contactamos desde Empresas FICA.${firma}`;

  try {
    await enviarConAvion(email, () =>
      enviarCorreo({
        to: email,
        subject: "Contacto · Empresas Fica",
        body,
      }),
    );
  } catch (error) {
    toastEmailError(error instanceof Error ? error.message : String(error));
  }
}

function buildClientes(state: SolicitudesState): ClienteInfo[] {
  const allItems = [
    ...(Array.isArray(state.cotizaciones) ? state.cotizaciones : []),
    ...(Array.isArray(state.soporte) ? state.soporte : []),
  ];
  const soporteIds = new Set(
    (Array.isArray(state.soporte) ? state.soporte : []).map((item) => item.id),
  );
  const { groups } = buildClienteGroups(allItems);
  const clientes: ClienteInfo[] = [];

  for (const group of groups) {
    const items = group.items.filter(
      (item) => typeof item.clientName === "string" && item.clientName.trim(),
    );
    if (items.length === 0) continue;

    const ordenados = sortNewestFirst(
      items,
      (item) => getSolicitudDate(item)?.getTime() ?? 0,
    );
    const latest = ordenados[0];
    const phone =
      ordenados
        .map((item) =>
          typeof item.clientPhone === "string" ? item.clientPhone.trim() : "",
        )
        .find(Boolean) ?? "";
    const email =
      ordenados
        .map((item) =>
          typeof item.clientEmail === "string" ? item.clientEmail.trim() : "",
        )
        .find(Boolean) ?? "";

    clientes.push({
      key: group.key,
      name: String(latest.clientName ?? "").trim(),
      phone,
      email,
      total: items.length,
      ultimaFecha: getSolicitudDate(latest),
      items,
      soporteIds: new Set(
        items.filter((item) => soporteIds.has(item.id)).map((item) => item.id),
      ),
    });
  }

  return clientes.sort(
    (a, b) =>
      (b.ultimaFecha?.getTime() ?? 0) - (a.ultimaFecha?.getTime() ?? 0) ||
      b.total - a.total,
  );
}

function formatFecha(date: Date | null): string {
  if (!date) return "—";
  return date.toLocaleDateString("es-CL", { day: "2-digit", month: "short", year: "numeric" });
}

function formatPrecio(valor: number, moneda: Moneda = "CLP"): string {
  return formatMoney(valor, moneda);
}

const HISTORIAL_ESTADOS: Record<string, string> = {
  pendiente: "Pendiente",
  en_revision: "En revisión",
  en_cotizacion: "En cotización",
  aprobada: "Aprobada",
  aprobada_ot: "Aprobada (OT)",
  en_produccion: "En producción",
  terminada: "Terminada",
  entregada: "Entregada",
  rechazada: "Rechazada",
  completada: "Completada",
  abierta: "Abierta",
  en_curso: "En curso",
  resuelta: "Resuelta",
  cerrada: "Cerrada",
};

function historialEstadoTexto(estado: unknown): string {
  const key = typeof estado === "string" && estado.trim() ? estado : "pendiente";
  const done = ["aprobada", "aprobada_ot", "terminada", "entregada", "completada", "resuelta", "cerrada"].includes(key);
  const error = key === "rechazada";
  const progress = ["en_cotizacion", "en_produccion", "en_curso"].includes(key);

  const cls = done
    ? "status-text status-text--done"
    : error
      ? "status-text status-text--error"
      : progress
        ? "status-text status-text--progress"
        : "status-text status-text--pending";

  return `<span class="${cls}">${escapeHtml(HISTORIAL_ESTADOS[key] ?? key)}</span>`;
}

/** Número y tipo del documento más reciente: «OT 1290 · Orden de trabajo». */
function documentoTexto(item: SolicitudRemota, esSoporte: boolean): string {
  const esOT = !esSoporte && esSolicitudOT(item);
  const tipo = esSoporte
    ? "Soporte"
    : esOT
      ? "Orden de trabajo"
      : item.esMantenimiento === true
        ? "Mantención"
        : "Cotización";
  const folio = esOT
    ? String(item.folioOt ?? "")
    : esSoporte || tieneCotizacion(item)
      ? String(item.folio ?? item.id ?? "")
      : "";
  // Los registros antiguos guardan «COT-»; en las listas siempre se lee «CO».
  const numero = folio.trim().replace(/^COT\b/i, "CO").replace(/^([A-Za-z]+)-/, "$1 ");
  return [numero, tipo].filter(Boolean).join(" · ");
}

function botonContacto(cliente: ClienteInfo, canal: "whatsapp" | "correo"): string {
  const esWhatsapp = canal === "whatsapp";
  const disponible = Boolean(esWhatsapp ? cliente.phone : cliente.email);
  const nombre = esWhatsapp ? "WhatsApp" : "Correo";
  const titulo = disponible ? nombre : esWhatsapp ? "Sin teléfono" : "Sin correo";
  return `<button type="button" class="cliente-canal" data-cliente-canal="${canal}" title="${titulo}" aria-label="${nombre}: ${escapeHtml(cliente.name)}" ${disponible ? "" : "disabled"}>${
    esWhatsapp ? supportContactIcon("whatsapp") : renderIcon("mail", { size: 17 })
  }</button>`;
}

async function renderClientes(state: SolicitudesState): Promise<void> {
  lastClientesState = state;

  const panel = document.getElementById("clientes-list");
  if (!panel) return;

  let todosLosClientes: ClienteInfo[];
  try {
    todosLosClientes = buildClientes(state);
  } catch (error) {
    console.error("Error al agrupar clientes:", error);
    panel.innerHTML = `
      <div class="empty-state">
        <div class="empty-state__icon" aria-hidden="true">${renderIcon("alertCircle", { size: 26 })}</div>
        <h2 class="empty-state__title">No se pudieron cargar los clientes</h2>
        <p class="empty-state__text">Ocurrió un error al agrupar las solicitudes. Recarga la app; si persiste, revisa la consola.</p>
      </div>`;
    return;
  }

  const clientes = filtrarClientes(todosLosClientes);

  if (clientes.length === 0) {
    if (state.loading) {
      panel.innerHTML = `
        ${renderLoadingState("Cargando clientes…")}`;
    } else if (state.error && todosLosClientes.length === 0) {
      panel.innerHTML = htmlErrorCarga("No se pudieron cargar los clientes", state);
    } else if (todosLosClientes.length > 0) {
      panel.innerHTML = htmlSinResultados(
        `Ningún cliente coincide con “${clienteSearchQuery.trim()}”.`,
        "clientes-search",
      );
    } else {
      panel.innerHTML = htmlVacio({
        titulo: "Aún no hay clientes",
        texto: "Se agregan solos con cada cotización o solicitud, de la app o de la web.",
        accion: { texto: "Nueva cotización", pulsa: '[data-action="nueva-cotizacion"]', primaria: true },
      });
    }
    return;
  }

  const pageClientes = pageSlice(CLIENTES_PAG_KEY, clientes);

  const rows = pageClientes.map((c) => {
      const actividad = c.total === 1 ? "1 solicitud" : `${c.total} solicitudes`;

      const ultima = sortNewestFirst(c.items, (item) => getSolicitudDate(item)?.getTime() ?? 0)[0];
      const contacto = c.phone || c.email
        ? dobleLinea(c.phone || c.email, c.phone ? c.email : "")
        : `<span class="cell-muted">Sin datos</span>`;

      return `<tr data-cliente-key="${escapeHtml(c.key)}">
        <td class="cell-client"><strong class="cell-client__name" title="${escapeHtml(c.name)}">${escapeHtml(c.name)}</strong><span class="cell-client__muted">${actividad}</span></td>
        <td class="lista__contacto">${contacto}</td>
        <td class="lista__documento">${dobleLinea(documentoTexto(ultima, c.soporteIds.has(ultima.id)), formatFecha(c.ultimaFecha))}</td>
        <td class="lista__estado lista__extra">${historialEstadoTexto(ultima.estado)}</td>
        <td class="lista__acciones lista__acciones--canales"><div class="cliente-actions">${botonContacto(c, "whatsapp")}${botonContacto(c, "correo")}</div></td>
      </tr>`;
    });

  const scrollTop = scrollActualContenido();
  panel.innerHTML = `
    <div class="data-table-wrap">
      <table class="data-table lista">
        <thead><tr><th>Cliente</th><th class="lista__contacto">Contacto</th><th class="lista__documento">Última solicitud</th><th class="lista__estado lista__extra">Estado</th><th class="lista__acciones lista__acciones--canales">Contactar</th></tr></thead>
        <tbody></tbody>
      </table>
    </div>
    <div class="pagination-anchor" data-clientes-pager></div>
  `;

  const tbody = panel.querySelector<HTMLTableSectionElement>("tbody");
  if (!tbody) return;

  const completado = await renderRowsChunked(tbody, rows, 50, scrollTop);
  if (!completado) return;

  aplicarFiltroClientes();

  const pagerEl = panel.querySelector<HTMLElement>("[data-clientes-pager]");
  if (pagerEl) {
    renderPagination(pagerEl, CLIENTES_PAG_KEY, clientes.length, () => {
      if (lastClientesState) void renderClientes(lastClientesState);
    });
  }

  const contactItems = (cliente: ClienteInfo): ContextMenuItem[] => [
    { label: "WhatsApp", icon: "messageCircle", disabled: !cliente.phone, onClick: () => void contactarCliente(state, cliente, "whatsapp") },
    { label: "Correo", icon: "mail", disabled: !cliente.email, onClick: () => void contactarCliente(state, cliente, "correo") },
  ];
  panel.querySelectorAll<HTMLButtonElement>("[data-cliente-canal]").forEach((btn) => {
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      const key = btn.closest<HTMLElement>("[data-cliente-key]")?.dataset.clienteKey;
      const cliente = clientes.find((c) => c.key === key);
      if (cliente) void contactarCliente(state, cliente, btn.dataset.clienteCanal === "correo" ? "correo" : "whatsapp");
    });
  });

  const eliminarCliente = async (cliente: ClienteInfo): Promise<void> => {
    const ids = cliente.items
      .map((item) => item.id)
      .filter((id): id is string => Boolean(id));

    if (ids.length === 0) {
      showToast({
        title: "Sin solicitudes",
        message: "Este cliente no tiene solicitudes para eliminar.",
        tone: "warning",
      });
      return;
    }

    const confirmado = await showConfirmDialog({
      title: "¿Eliminar cliente?",
      message: `Se eliminarán permanentemente ${ids.length} solicitud(es) de ${cliente.name}. Esta acción no se puede deshacer.`,
      confirmText: "Sí, eliminar",
      cancelText: "Cancelar",
      tone: "danger",
    });
    if (!confirmado) return;

    let ok = 0;
    for (const id of ids) {
      const result = await eliminarSolicitudRemota(id);
      if (result.ok) ok++;
    }

    showToast({
      title: ok === ids.length ? "Cliente eliminado" : "Eliminación parcial",
      message:
        ok === ids.length
          ? `Se eliminaron ${ids.length} solicitud(es) de ${cliente.name}.`
          : `Se eliminaron ${ok} de ${ids.length} solicitud(es).`,
      tone: ok === ids.length ? "success" : "warning",
    });
  };

  panel.querySelectorAll<HTMLButtonElement>("[data-cliente-eliminar]").forEach((btn) => {
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      const key = btn.dataset.clienteEliminar;
      const cliente = key ? clientes.find((c) => c.key === key) : undefined;
      if (cliente) void eliminarCliente(cliente);
    });
  });

  panel.querySelectorAll<HTMLTableRowElement>("tbody tr[data-cliente-key]").forEach((row) => {
    row.addEventListener("click", () => {
      const key = row.dataset.clienteKey;
      const cliente = key ? clientes.find((c) => c.key === key) : undefined;
      if (cliente) openHistorialCliente(cliente);
    });

    row.addEventListener("contextmenu", (event) => {
      const key = row.dataset.clienteKey;
      if (!key) return;

      event.preventDefault();
      event.stopPropagation();

      const cliente = clientes.find((c) => c.key === key);

      const menuItems: ContextMenuItem[] = [
        {
          label: "Ver historial",
          icon: "history",
          onClick: () => {
            if (cliente) openHistorialCliente(cliente);
          },
        },
        {
          label: "Ver datos",
          icon: "users",
          onClick: () => {
            if (!cliente) return;
            const latest = sortNewestFirst(cliente.items, (it) => getSolicitudDate(it)?.getTime() ?? 0)[0];
            const fields = [
              ["Nombre", cliente.name], ["Teléfono", cliente.phone], ["Correo", cliente.email],
              ["RUT", latest?.clientRut], ["Comuna", latest?.clientComuna], ["Dirección", latest?.clientAddress],
            ];
            void showConfirmDialog({
              title: "Datos del cliente",
              tone: "info",
              messageHtml: fields.map(([label, value]) =>
                "<strong>" + label + "</strong> " + escapeHtml(value || "—")
              ).join("<br>"),
              cancelText: "Cerrar",
              confirmText: "Ver historial",
            }).then((open) => { if (open) openHistorialCliente(cliente); });
          },
        },
      ];

      if (cliente) {
        menuItems.push(
          { separator: true },
          cliente.phone || cliente.email
            ? { label: "Contactar", icon: "messageCircle", children: contactItems(cliente) }
            : { label: "Contactar", icon: "messageCircle", disabled: true, detail: "Sin teléfono ni correo" },
        );
      }

      menuItems.push({ separator: true });

      menuItems.push({
        label: "Eliminar cliente",
        icon: "trash",
        danger: true,
        onClick: () => {
          if (cliente) void eliminarCliente(cliente);
        },
      });

      openContextMenu({ x: event.clientX, y: event.clientY, items: menuItems, header: cliente ? { title: cliente.name, detail: `${cliente.total} ${cliente.total === 1 ? "solicitud" : "solicitudes"}` } : undefined, anchor: row });
    });
  });
}

/** ¿La solicitud corresponde a una OT (se edita con el editor de OT)? */
function esSolicitudOT(item: SolicitudRemota): boolean {
  if (item.enOT === true) return true;
  const estado = String(item.estado ?? "");
  return ["aprobada_ot", "en_produccion", "terminada", "entregada"].includes(estado);
}

async function generarPdfDeSolicitud(item: SolicitudRemota) {
  const moneda = await choosePdfMoneda(item);
  if (!moneda) return null;
  return esSolicitudOT(item)
    ? await obtenerOrdenTrabajoPdf(item, moneda)
    : await obtenerCotizacionPdf(item, moneda);
}

/** Abre el PDF del documento (cotización u OT) con su botón de edición. */
async function abrirPdfDeSolicitud(item: SolicitudRemota): Promise<void> {
  const esOT = esSolicitudOT(item);
  try {
    await abrirPdfConMonedas(
      item,
      (moneda) =>
        esOT
          ? obtenerOrdenTrabajoPdf(item, moneda)
          : obtenerCotizacionPdf(item, moneda),
      esOT
        ? { onEdit: () => openOtEditorModal(item), editLabel: "Editar OT" }
        : { onEdit: () => openNuevaCotizacion(item) },
    );
  } catch (error) {
    console.error("Error al generar PDF:", error);
    toastPdfError();
  }
}

/** Descarga el PDF del documento (cotización u OT). */
async function descargarPdfDeSolicitud(item: SolicitudRemota): Promise<void> {
  const resultado = await generarPdfDeSolicitud(item);
  if (!resultado) return;
  const { pdf } = resultado;
  descargarPdf(pdf);
  showToast({
    title: "PDF descargado",
    message: `Se guardó ${pdf.fileName}.`,
    tone: "success",
    icon: "fileText",
  });
}

/** Comparte (descarga + WhatsApp/correo) el PDF del documento. */
async function compartirPdfDeSolicitud(item: SolicitudRemota): Promise<void> {
  const resultado = await generarPdfDeSolicitud(item);
  if (!resultado) return;
  await compartirPdf(item, resultado.pdf);
}

function openHistorialCliente(cliente: ClienteInfo): void {
  const items = sortNewestFirst(
    cliente.items,
    (item) => getSolicitudDate(item)?.getTime() ?? 0,
  );
  const nombre = cliente.name || "Cliente";
  const telefonoCliente = cliente.phone;
  const correoCliente = cliente.email;

  const overlay = document.createElement("div");
  overlay.className = "cliente-historial";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", `Historial de ${nombre}`);

  const rows = items
    .map((item) => {
      const moneda: Moneda = normalizeMoneda(item.moneda);
      const productos = Array.isArray(item.products) ? item.products : [];
      const productItems = productos
        .map((product) => {
          if (!product || typeof product !== "object") return null;
          const rec = product as Record<string, unknown>;
          const pname = String(
            rec.name ?? rec.modelo ?? rec.productId ?? "Producto",
          );
          const qty = Math.max(1, Number(rec.quantity ?? 1) || 1);
          const unit = Number(rec.unitPrice ?? rec.price ?? rec.listPrice ?? 0) || 0;
          return { name: pname, qty, unit, subtotal: qty * unit };
        })
        .filter((p): p is { name: string; qty: number; unit: number; subtotal: number } => p !== null);

      const totalLineas = productItems.reduce(
        (acc, p) => acc + (p.subtotal > 0 ? p.subtotal : 0),
        0,
      );
      const totalDocumento = Number(item.total);
      const total =
        Number.isFinite(totalDocumento) && totalDocumento > 0
          ? totalDocumento
          : totalLineas;
      const folio = String(item.folio ?? item.id ?? "—");
      const folioOt = String(item.folioOt ?? "").trim();
      const esOT = esSolicitudOT(item);
      const esSoporte =
        cliente.soporteIds.has(item.id) ||
        Boolean(
          String(item.equipmentModel ?? "").trim() ||
            String(item.issueCategory ?? "").trim() ||
            String(item.folio ?? "").toUpperCase().startsWith("SOP"),
        );
      const tipoDocumento = esSoporte
        ? "Soporte"
        : esOT
          ? "Orden de trabajo"
          : "Cotización";
      const estadoItem = String(item.estado ?? "");
      const puedeVolverAProduccion = estadoItem === "terminada" || estadoItem === "entregada";
      const etiquetaTotal = esOT ? "Total OT" : "Total Cotización";
      const tipoClase = esSoporte ? "soporte" : esOT ? "ot" : "cotizacion";
      const folioPrincipal = esOT && folioOt ? folioOt : folio;
      const folioOrigen = esOT && folioOt && folioOt !== folio ? folio : "";
      const soporteEquipo = String(
        item.equipmentModel ?? item.modelo ?? "Equipo no especificado",
      ).trim();
      const soporteCategoria = formatIssueCategory(item.issueCategory);
      const soporteDescripcion = String(
        item.issueDescription ?? item.message ?? "",
      ).trim();

      return `
        <article class="cliente-historial__item" data-doc-type="${tipoClase}">
          <div class="cliente-historial__item-head">
            <div class="cliente-historial__document">
              <span class="cliente-historial__tipo">${tipoDocumento}</span>
              <div class="cliente-historial__folio-wrap">
                <span class="cliente-historial__folio cliente-historial__folio--principal">${escapeHtml(folioPrincipal)}</span>
                ${folioOrigen ? `<span class="cliente-historial__folio cliente-historial__folio--origen" title="Cotización de origen">${escapeHtml(folioOrigen)}</span>` : ""}
                ${esOT && !folioOt ? `<span class="cliente-historial__folio cliente-historial__folio--pending">OT pendiente</span>` : ""}
                ${historialEstadoTexto(item.estado)}
              </div>
            </div>
            <span class="cliente-historial__item-fecha">${formatFecha(getSolicitudDate(item))}</span>
          </div>

          <div class="cliente-historial__products">
            ${
              esSoporte
                ? `
                <div class="cliente-historial__support">
                  <div class="cliente-historial__support-row">
                    <span class="cliente-historial__support-label">Equipo</span>
                    <strong>${escapeHtml(soporteEquipo)}</strong>
                  </div>
                  <div class="cliente-historial__support-row">
                    <span class="cliente-historial__support-label">Tipo</span>
                    <span>${escapeHtml(soporteCategoria)}</span>
                  </div>
                  ${
                    soporteDescripcion
                      ? `<p class="cliente-historial__support-desc">${escapeHtml(
                          soporteDescripcion,
                        ).replace(/\n/g, "<br>")}</p>`
                      : ""
                  }
                </div>`
                : productItems.length > 0
                  ? productItems
                      .map(
                        (p) => `
                      <div class="cliente-historial__product-row">
                        <div class="cliente-historial__product-left">
                          <span class="cliente-historial__product-bullet" aria-hidden="true"></span>
                          <span class="cliente-historial__product-name">${escapeHtml(p.name)}</span>
                        </div>
                        <div class="cliente-historial__product-right">
                          <span class="cliente-historial__product-qty">×${p.qty}</span>
                          ${
                            p.subtotal > 0
                              ? `<span class="cliente-historial__product-price">${formatPrecio(p.subtotal, moneda)}</span>`
                              : ""
                          }
                        </div>
                      </div>`,
                      )
                      .join("")
                  : `<div class="cliente-historial__no-products">Sin productos registrados</div>`
            }
          </div>

          ${
            total > 0 && !esSoporte
              ? `
              <div class="cliente-historial__item-footer">
                <span class="cliente-historial__total-label">${etiquetaTotal}</span>
                <span class="cliente-historial__item-total">${formatPrecio(total, moneda)}</span>
              </div>`
              : ""
          }

          <div class="cliente-historial__item-actions">
            ${
              esSoporte
                ? `<button type="button" class="btn btn--secondary btn--sm" data-cliente-soporte="${escapeHtml(String(item.id))}">
                     ${renderIcon("headphones", { size: 14 })} Ver ticket
                   </button>`
                : `
            <button type="button" class="btn btn--secondary btn--sm" data-cliente-pdf="${escapeHtml(String(item.id))}">
              ${renderIcon("fileText", { size: 14 })} Ver PDF
            </button>
            <button type="button" class="btn btn--secondary btn--sm" data-cliente-download="${escapeHtml(String(item.id))}">
              ${renderIcon("download", { size: 14 })} Descargar
            </button>
            <button type="button" class="btn btn--secondary btn--sm" data-cliente-share="${escapeHtml(String(item.id))}">
              ${renderIcon("copy", { size: 14 })} Compartir
            </button>
            <button type="button" class="btn btn--secondary btn--sm" data-cliente-edit="${escapeHtml(String(item.id))}">
              ${renderIcon("pencil", { size: 14 })} ${esSolicitudOT(item) ? "Editar OT" : "Editar"}
            </button>
            ${puedeVolverAProduccion ? `
              <button type="button" class="btn btn--secondary btn--sm" data-cliente-produccion="${escapeHtml(String(item.id))}">
                ${renderIcon("play", { size: 14 })} Volver a producción
              </button>` : ""}
            `
            }
          </div>
        </article>`;
    });

  overlay.innerHTML = `
    <div class="cliente-historial__panel">
      <header class="cliente-historial__header">
        <div class="cliente-historial__icon" aria-hidden="true">${renderIcon("history", { size: 20 })}</div>
        <div class="cliente-historial__header-info">
          <h3 class="cliente-historial__title">Historial de ${escapeHtml(nombre)}</h3>
          <div class="cliente-historial__meta">
            <span class="cliente-historial__count-pill">${items.length} ${items.length === 1 ? "solicitud" : "solicitudes"}</span>
            ${telefonoCliente ? `<span class="cliente-historial__contact-chip">${escapeHtml(telefonoCliente)}</span>` : ""}
            ${correoCliente ? `<span class="cliente-historial__contact-chip">${escapeHtml(correoCliente)}</span>` : ""}
          </div>
        </div>
        <button type="button" class="app-close-btn cliente-historial__close" data-close aria-label="Cerrar" title="Cerrar">
          ${renderIcon("x", { size: 18 })}
        </button>
      </header>
      <div class="cliente-historial__list" data-hist-list></div>
      <div class="cliente-historial__pager" data-hist-pager></div>
    </div>
  `;

  let cerrado = false;
  const close = (): void => {
    if (cerrado) return;
    cerrado = true;
    releaseTrap();
    void animateModalOut(overlay, ".cliente-historial__panel").then(() => overlay.remove());
    document.removeEventListener("keydown", handleKey);
  };
  const handleKey = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  };

  overlay.querySelector("[data-close]")?.addEventListener("click", close);

  let pressOnBackdrop = false;
  overlay.addEventListener("pointerdown", (event) => {
    pressOnBackdrop = event.target === overlay;
  });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay && pressOnBackdrop) close();
  });
  document.addEventListener("keydown", handleKey);

  const findItem = (id: string | undefined): SolicitudRemota | undefined =>
    id ? items.find((it) => it.id === id) : undefined;
  const conError = (promise: Promise<void>): void => {
    void promise.catch((error) => {
      console.error("Error en acción de PDF del cliente:", error);
      toastPdfError("No se pudo recuperar el documento.");
    });
  };
  const manejar = (
    attr: string,
    fn: (item: SolicitudRemota) => void | Promise<void>,
  ): void => {
    overlay.querySelectorAll<HTMLButtonElement>(`[${attr}]`).forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = findItem(btn.getAttribute(attr) ?? undefined);
        if (!item) return;
        const result = fn(item);
        if (result instanceof Promise) conError(result);
      });
    });
  };

  const bindAcciones = (): void => {
    manejar("data-cliente-pdf", (item) => abrirPdfDeSolicitud(item));
    manejar("data-cliente-download", (item) => descargarPdfDeSolicitud(item));
    manejar("data-cliente-share", (item) => compartirPdfDeSolicitud(item));
    manejar("data-cliente-edit", (item) => {
      close();
      window.setTimeout(() => {
        if (esSolicitudOT(item)) openOtEditorModal(item);
        else openNuevaCotizacion(item);
      }, 160);
    });
    manejar("data-cliente-soporte", (item) => {
      close();
      window.setTimeout(() => openSoporteModal(item), 160);
    });

    overlay.querySelectorAll<HTMLButtonElement>("[data-cliente-produccion]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const item = findItem(btn.dataset.clienteProduccion);
        if (!item) return;

        const confirmado = await showConfirmDialog({
          title: "¿Volver a producción?",
          message: `La OT ${String(item.folioOt ?? item.folio ?? item.id ?? "")} volverá al estado "En producción".`,
          confirmText: "Volver a producción",
          cancelText: "Cancelar",
          tone: "warning",
        });
        if (!confirmado) return;

        const res = await avanzarEstadoSolicitud(String(item.id), "en_produccion");
        if (!res.ok) {
          showToast({
            title: "No se pudo actualizar",
            message: res.error ?? "Inténtalo nuevamente.",
            tone: "error",
          });
          return;
        }

        close();
      });
    });
  };

  const HISTORIAL_PAGE_SIZE = 5;
  const totalPages = Math.max(1, Math.ceil(items.length / HISTORIAL_PAGE_SIZE));
  let paginaActual = 1;
  const listEl = overlay.querySelector<HTMLElement>("[data-hist-list]");
  const pagerEl = overlay.querySelector<HTMLElement>("[data-hist-pager]");

  const renderPagina = (): void => {
    if (!listEl || !pagerEl) return;

    if (items.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state">
          <div class="empty-state__icon" aria-hidden="true">${renderIcon("information", { size: 26 })}</div>
          <h2 class="empty-state__title">Sin solicitudes</h2>
          <p class="empty-state__text">Este cliente aún no tiene cotizaciones ni solicitudes registradas.</p>
        </div>`;
      pagerEl.innerHTML = "";
      return;
    }

    const start = (paginaActual - 1) * HISTORIAL_PAGE_SIZE;
    listEl.innerHTML = rows.slice(start, start + HISTORIAL_PAGE_SIZE).join("");

    if (totalPages <= 1) {
      pagerEl.innerHTML = "";
    } else {
      const numeros = Array.from({ length: totalPages }, (_, index) => index + 1)
        .map((page) => `<button type="button" class="pagination__num${page === paginaActual ? " is-active" : ""}" data-page="${page}" aria-label="Página ${page}" ${page === paginaActual ? 'aria-current="page"' : ""}>${page}</button>`)
        .join("");

      pagerEl.innerHTML = `
        <div class="pagination" role="navigation" aria-label="Paginación del historial">
          <div class="pagination__controls">
            <button type="button" class="pagination__arrow" data-page="${paginaActual - 1}" aria-label="Página anterior" ${paginaActual <= 1 ? "disabled" : ""}>‹</button>
            ${numeros}
            <button type="button" class="pagination__arrow" data-page="${paginaActual + 1}" aria-label="Página siguiente" ${paginaActual >= totalPages ? "disabled" : ""}>›</button>
          </div>
        </div>`;

      pagerEl.querySelectorAll<HTMLButtonElement>("[data-page]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const target = Number(btn.dataset.page);
          if (!Number.isFinite(target) || target < 1 || target > totalPages || target === paginaActual) return;
          paginaActual = target;
          renderPagina();
          listEl.scrollTop = 0;
        });
      });
    }

    bindAcciones();
  };

  document.body.appendChild(overlay);
  const releaseTrap = trapFocus(overlay);
  renderPagina();
  animateModalIn(overlay, ".cliente-historial__panel");
}

export function initClientesView(): void {
  wireSearchClientes();
  subscribeSolicitudes((state) => {
    resetPage(CLIENTES_PAG_KEY);
    void renderClientes(state);
  });
}
