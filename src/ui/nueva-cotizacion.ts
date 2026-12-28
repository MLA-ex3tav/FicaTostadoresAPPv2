import { htmlVacio } from "./estado-vacio";
import { renderLoadingState } from "./loading-state";
import {
  catalogoRecibido,
  getPrecioLocal,
  getPrecioVariacion,
  getPrecioUsdVariacion,
  getNombreVariacion,
  getVariaciones,
  loadCatalogo,
  type ProductoCatalogo,
} from "../services/catalog";
import {
  getEstadoFolios,
  registrarOrdenTrabajo,
  type SolicitudRemota,
} from "../lib/web-api";
import { generarCotizacionPdf, descargarPdf, invalidarCotizacionPdf, invalidarOrdenTrabajoPdf } from "../services/cotizacion-pdf";
import { openPdfViewer } from "./pdf-viewer";
import { choosePdfMoneda } from "./pdf-currency";
import {
  actualizarCotizacionRemota,
  upsertLocalSolicitud,
} from "../services/solicitudes";
import { enqueueOp } from "../lib/offline-queue";
import { crearIdOrigen } from "../lib/origen-solicitud";
import { getNetworkState } from "../lib/network";
import { getDraft, saveDraft, clearDraft } from "../lib/drafts";
import { normalizeText } from "../lib/normalize-text";
import { documentFecha, formatIsoDate, toIsoDate, todayIso } from "../lib/document-date";
import { showToast } from "./toast";
import { renderIcon } from "./icons";
import { navigateTo } from "./sidebar";
import { showConfirmDialog } from "./confirm-dialog";
import { trapFocus } from "./focus-trap";
import { openOtEditorModal } from "./ot-editor-modal";
import {
  DEFAULT_PRODUCT_COLOR_ID,
  SIN_COLOR_ID,
  SIN_COLOR_LABEL,
  isSinColor,
  getProductColorById,
  getProductColorLabel,
  getProductColors,
} from "../lib/product-colors";
import {
  caretAfterDigits,
  countDigitsBefore,
  formatPhoneNumber,
} from "../lib/phone-format";
import {
  formatRut,
  cleanRut,
  countRutCharsBefore,
  caretAfterRutChars,
  validateRut,
} from "../lib/rut-format";
import {
  emailLocalPart,
  isValidEmail,
  needsEmailDomainCompletion,
  suggestEmailDomains,
} from "../lib/email-format";
import { buscarDirecciones, normalizarConsulta, obtenerDireccionesCacheadas, type GeoResult } from "../services/geocoding";
import { animate } from "motion";
import { animateModalIn, animateModalOut } from "./motion";
import { parseNumber } from "../lib/number";
import { quoteCurrencyFromDocument, storedPricesFromLine } from "../lib/quote-edit";
import {
  computeDocumentTotals,
  formatMoney,
  formatTipoCambio,
  getLastTipoCambio,
  normalizeMoneda,
  parseTipoCambio,
  priceInMoneda,
  roundMoney,
  setLastTipoCambio,
  type Moneda,
} from "../lib/currency";

const ORIGEN_FICA =
  "San Ramón Pc. 39 Lt. 12-19, Padre Las Casas, Chile";

interface ClienteDatos {
  name: string;
  phone: string;
  rut: string;
  email: string;
  comuna: string;
  region: string;
  country: string;
  address: string;
}

interface ItemSeleccionado {
  quantity: number;
  selectedColorId?: string;
  selectedColor?: string;
  variacionId?: string;
  /** Precio unitario USD ajustado a mano (o congelado al editar un documento USD). */
  precioManualUsd?: number;
  /** Equivalente CLP congelado en el documento original (ediciones históricas). */
  storedUnitPriceClp?: number;
  /** Tipo de mantención escrito a mano para cotizaciones de mantención. */
  tipoMantenimiento?: string;
}

interface EstadoWizard {
  mapPreview?: import("./quote-map").Destination;
  step: 1 | 2 | 3 | 4;
  productos: ProductoCatalogo[] | null;
  loading: boolean;
  query: string;
  seleccion: Record<string, ItemSeleccionado>;
  /** Productos de una cotización en edición que ya no están en el catálogo. */
  productosRespaldo: Record<string, ProductoCatalogo>;
  collapsing: string | null;
  cliente: ClienteDatos;
  clienteTipo: "empresa" | "persona";
  numeroCotizacion?: string;
  /** Fecha de emisión editable (AAAA-MM-DD). */
  fechaEmision: string;
  message: string;
  falla: string;
  generating: boolean;
  moneda: Moneda;
  tipoCambio: string;
  aplicaIva: boolean;
  esMantenimiento: boolean;
  precioMantenimiento: string;
}

/** La mantención agrega un paso propio para el tipo/precio antes de guardar. */
function totalPasos(state: EstadoWizard): number {
  return state.esMantenimiento ? 4 : 3;
}

/** Etiqueta visible de cada paso según el tipo de documento. */
function labelPaso(state: EstadoWizard, paso: number): string {
  if (paso === 1) return "Datos";
  if (paso === 2) return "Productos";
  if (state.esMantenimiento) return paso === 3 ? "Mantención" : "Guardar";
  return "Enviar";
}

const DRAFT_KIND = "cotizacion";

interface BorradorCotizacion {
  step: EstadoWizard["step"];
  query: string;
  cliente: ClienteDatos;
  clienteTipo: "empresa" | "persona";
  seleccion: Record<string, ItemSeleccionado>;
  numeroCotizacion?: string;
  fechaEmision?: string;
  message: string;
  falla?: string;
  moneda?: Moneda;
  tipoCambio?: string;
  aplicaIva?: boolean;
  esMantenimiento?: boolean;
  precioMantenimiento?: string;
}

let modal: HTMLElement | null = null;
let numeroAutomaticoPreview = "Se asigna al guardar";
let lastStep = 0;
let draftTimer: number | null = null;
/** true mientras se guarda/genera: evita que el autosave recree el borrador. */
let guardando = false;
let keydownHandler: ((event: KeyboardEvent) => void) | null = null;
let releaseFocusTrap: (() => void) | null = null;

/* ── Autocompletado de direcciones (OpenStreetMap / Nominatim) ── */

let addressTimer: number | null = null;
let addressController: AbortController | null = null;
let addressActiveIndex = -1;
let addressItems: GeoResult[] = [];

/** Id de la cotización que se está editando (null = nueva). */
let editingId: string | null = null;
/** Id de origen de la cotización en curso; un reintento reutiliza el mismo. */
let idOrigen = crearIdOrigen();
let editingItem: SolicitudRemota | null = null;

const ESTADOS_OT = ["aprobada_ot", "en_produccion", "terminada", "entregada"];

/** El wizard también edita OTs: en ese caso el número a modificar es el de OT. */
function esDocumentoOt(item: SolicitudRemota | null): boolean {
  if (!item) return false;
  return Boolean(item.enOT) || ESTADOS_OT.includes(String(item.estado ?? ""));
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

function formatPrecio(valor: number, moneda: Moneda = "CLP"): string {
  return formatMoney(valor, moneda);
}

function formatUsdInput(valor: number): string {
  return Number.isFinite(valor) ? valor.toFixed(2) : "";
}

function tipoCambioDe(state: EstadoWizard): number | null {
  return parseTipoCambio(state.tipoCambio);
}

/** Precio unitario de una línea en la moneda del documento. */
function precioLinea(
  state: EstadoWizard,
  product: ProductoCatalogo,
  variacionId: string | undefined,
  item?: ItemSeleccionado,
): number {
  const clp = getPrecioVariacion(product, variacionId);

  if (state.moneda !== "USD") {
    if (item?.storedUnitPriceClp !== undefined && item.storedUnitPriceClp > 0) {
      return item.storedUnitPriceClp;
    }
    return clp;
  }
  if (item?.precioManualUsd !== undefined && Number.isFinite(item.precioManualUsd)) {
    return roundMoney(item.precioManualUsd, "USD");
  }

  return priceInMoneda(clp, "USD", tipoCambioDe(state));
}

function precioLineaClp(
  product: ProductoCatalogo,
  variacionId: string | undefined,
  item?: ItemSeleccionado,
): number {
  if (item?.storedUnitPriceClp !== undefined && item.storedUnitPriceClp > 0) {
    return item.storedUnitPriceClp;
  }
  return getPrecioVariacion(product, variacionId);
}

function currencyFields(state: EstadoWizard): {
  moneda: Moneda;
  aplicaIva: boolean;
  tipoCambio?: number;
} {
  if (state.moneda === "USD") {
    return {
      moneda: "USD",
      aplicaIva: state.aplicaIva,
      tipoCambio: tipoCambioDe(state) ?? undefined,
    };
  }
  return { moneda: "CLP", aplicaIva: true };
}

function cleanState(): EstadoWizard {
  return {
    step: 1,
    productos: null,
    loading: true,
    query: "",
    seleccion: {},
    productosRespaldo: {},
    collapsing: null,
    cliente: { name: "", phone: "", rut: "", email: "", comuna: "", region: "", country: "", address: "" },
    clienteTipo: "persona",
    fechaEmision: todayIso(),
    message: "",
    falla: "",
    generating: false,
    moneda: "CLP",
    tipoCambio: getLastTipoCambio()?.toString() ?? "",
    aplicaIva: true,
    esMantenimiento: false,
    precioMantenimiento: "",
  };
}

function defaultItem(
  colorId?: string | null,
  color?: string | null,
  variacionId?: string,
): ItemSeleccionado {
  const id = colorId ?? DEFAULT_PRODUCT_COLOR_ID;
  return {
    quantity: 1,
    selectedColorId: id,
    selectedColor: color ?? getProductColorLabel(id) ?? "",
    variacionId: variacionId || undefined,
  };
}

/** Item por defecto para un producto: si tiene variaciones, se preselecciona la primera. */
function defaultItemParaProducto(product: ProductoCatalogo): ItemSeleccionado {
  const variaciones = getVariaciones(product);
  const colores = getProductColors(product);
  if (colores.length === 0) {
    // Producto sin colores (metálico): se marca "Sin color".
    return {
      quantity: 1,
      selectedColorId: SIN_COLOR_ID,
      selectedColor: SIN_COLOR_LABEL,
      variacionId: variaciones[0]?.id,
    };
  }
  return defaultItem(null, null, variaciones[0]?.id);
}

/** Busca el producto en el catálogo o, si fue retirado, en el respaldo guardado. */
function buscarProducto(
  state: EstadoWizard,
  productId: string,
): ProductoCatalogo | undefined {
  return (
    (state.productos ?? []).find((product) => product.id === productId) ??
    state.productosRespaldo[productId]
  );
}

function hasContent(state: EstadoWizard): boolean {
  return (
    Object.values(state.cliente).some((value) => value.trim()) ||
    Boolean(state.numeroCotizacion?.trim()) ||
    (state.fechaEmision !== todayIso()) ||
    state.message.trim().length > 0 ||
    Object.keys(state.seleccion).length > 0
  );
}

/* ── Autosave de borradores (sobrevive a cierres forzosos) ── */

function serializarBorrador(state: EstadoWizard): BorradorCotizacion {
  return {
    step: state.step,
    query: state.query,
    cliente: { ...state.cliente },
    clienteTipo: state.clienteTipo,
    seleccion: Object.fromEntries(
      Object.entries(state.seleccion).map(([id, item]) => [id, { ...item }]),
    ),
    numeroCotizacion: state.numeroCotizacion,
    fechaEmision: state.fechaEmision,
    message: state.message,
    falla: state.falla,
    moneda: state.moneda,
    tipoCambio: state.tipoCambio,
    aplicaIva: state.aplicaIva,
    esMantenimiento: state.esMantenimiento,
    precioMantenimiento: state.precioMantenimiento,
  };
}

function aplicarBorrador(state: EstadoWizard, data: BorradorCotizacion): void {
  state.numeroCotizacion = data.numeroCotizacion ?? "";
  if (toIsoDate(data.fechaEmision)) {
    state.fechaEmision = toIsoDate(data.fechaEmision);
  }
  if (data.step === 1 || data.step === 2 || data.step === 3 || data.step === 4) {
    state.step = data.step;
  }
  if (typeof data.query === "string") {
    state.query = data.query;
  }
  if (typeof data.message === "string") {
    state.message = data.message;
  }
  if (typeof data.falla === "string") {
    state.falla = data.falla;
  }
  if (data.clienteTipo === "empresa" || data.clienteTipo === "persona") {
    state.clienteTipo = data.clienteTipo;
  }
  if (typeof data.esMantenimiento === "boolean") {
    state.esMantenimiento = data.esMantenimiento;
  }
  if (typeof data.precioMantenimiento === "string") {
    state.precioMantenimiento = data.precioMantenimiento;
  }
  const currency = quoteCurrencyFromDocument(data);
  state.moneda = currency.moneda;
  state.aplicaIva = currency.aplicaIva;
  if (currency.tipoCambio) {
    state.tipoCambio = currency.tipoCambio;
  }
  if (data.cliente && typeof data.cliente === "object") {
    for (const key of Object.keys(state.cliente)) {
      const value = data.cliente[key as keyof ClienteDatos];
      if (typeof value === "string") {
        state.cliente[key as keyof ClienteDatos] = value;
      }
    }
  }
  if (data.seleccion && typeof data.seleccion === "object") {
    state.seleccion = {};
    for (const [productId, item] of Object.entries(data.seleccion)) {
      const rec = item as Partial<ItemSeleccionado> | undefined;
      state.seleccion[productId] = {
        quantity: Math.max(1, Number(rec?.quantity ?? 1) || 1),
        selectedColorId:
          typeof rec?.selectedColorId === "string"
            ? rec.selectedColorId
            : DEFAULT_PRODUCT_COLOR_ID,
        selectedColor:
          typeof rec?.selectedColor === "string" ? rec.selectedColor : "",
        variacionId: typeof rec?.variacionId === "string" ? rec.variacionId : undefined,
        ...(typeof rec?.precioManualUsd === "number" && Number.isFinite(rec.precioManualUsd)
          ? { precioManualUsd: rec.precioManualUsd }
          : {}),
        ...(typeof rec?.storedUnitPriceClp === "number" && Number.isFinite(rec.storedUnitPriceClp)
          ? { storedUnitPriceClp: rec.storedUnitPriceClp }
          : {}),
      };
    }
  }
}

/** Cancela un guardado de borrador pendiente (debounce). */
function cancelarBorradorPendiente(): void {
  if (draftTimer !== null) {
    window.clearTimeout(draftTimer);
    draftTimer = null;
  }
}

/** Guarda el borrador (debounced) cuando hay contenido y no es una edición. */
function scheduleSave(state: EstadoWizard): void {
  if (guardando) return;
  if (editingId) return;
  if (!hasContent(state)) return;

  cancelarBorradorPendiente();
  draftTimer = window.setTimeout(() => {
    draftTimer = null;
    if (guardando) return;
    void saveDraft(DRAFT_KIND, serializarBorrador(state));
  }, 400);
}

function seleccionItems(state: EstadoWizard): {
  product: ProductoCatalogo;
  item: ItemSeleccionado;
  quantity: number;
  selectedColorId?: string;
  selectedColor?: string;
  variacionId?: string;
}[] {
  const items: {
    product: ProductoCatalogo;
    item: ItemSeleccionado;
    quantity: number;
    selectedColorId?: string;
    selectedColor?: string;
    variacionId?: string;
  }[] = [];
  for (const [productId, item] of Object.entries(state.seleccion)) {
    const product = buscarProducto(state, productId);
    if (product) {
      items.push({
        product,
        item,
        quantity: item.quantity,
        selectedColorId: item.selectedColorId,
        selectedColor: item.selectedColor,
        variacionId: item.variacionId,
      });
    }
  }
  return items;
}

function totalProductos(state: EstadoWizard): number {
  return Object.values(state.seleccion).reduce((sum, item) => sum + item.quantity, 0);
}

function totalCotizacion(state: EstadoWizard): number {
  if (state.esMantenimiento) {
    return roundMoney(parseNumber(state.precioMantenimiento, 0), state.moneda);
  }
  return roundMoney(
    seleccionItems(state).reduce(
      (sum, entry) =>
        sum +
        precioLinea(state, entry.product, entry.variacionId, entry.item) *
          entry.quantity,
      0,
    ),
    state.moneda,
  );
}

function stepIndicator(step: number, esMantenimiento = false): string {
  const pasos = esMantenimiento
    ? ["Datos", "Productos", "Mantención", "Guardar"]
    : ["Datos", "Productos", "Enviar"];
  return `
    <div class="cotizacion-steps" aria-label="Progreso de la cotización">
      ${pasos
        .map((label, index) => {
          const numero = index + 1;
          const hecho = step > numero;
          const activo = step === numero;
          const linea = index > 0
            ? `<div class="cotizacion-step__line ${hecho ? "cotizacion-step__line--done" : ""}"></div>`
            : "";
          return `${linea}
      <div class="cotizacion-step ${activo ? "cotizacion-step--active" : hecho ? "cotizacion-step--done" : ""}">
        <span class="cotizacion-step__dot">${hecho ? "✓" : numero}</span>
        <span class="cotizacion-step__label">${label}</span>
      </div>`;
        })
        .join("")}
    </div>`;
}

function campoNombre(tipo: EstadoWizard["clienteTipo"]) {
  const esEmpresa = tipo === "empresa";
  const nombreLabel = esEmpresa ? "Razón social *" : "Nombre *";
  const nombrePlaceholder = esEmpresa ? "Ej. Fica Tostadores Ltda." : "Ej. Juan Pérez";
  return { esEmpresa, nombreLabel, nombrePlaceholder };
}

function renderStep1(state: EstadoWizard): string {
  const c = state.cliente;
  const { esEmpresa, nombreLabel, nombrePlaceholder } = campoNombre(state.clienteTipo);
  return `
    <section class="cotizacion-form">
      <div class="cotizacion-form__grid">
        <div class="cotizacion-field" data-cotizacion-field-wrap="tipo">
          <span class="cotizacion-field__label">Tipo de cliente</span>
          <div class="cotizacion-tipo" role="radiogroup" aria-label="Tipo de cliente">
            <button type="button" role="radio" aria-checked="${!esEmpresa}" data-cotizacion-tipo="persona" class="cotizacion-tipo__option${!esEmpresa ? " is-active" : ""}">
              ${renderIcon("users", { size: 16 })} Particular
            </button>
            <button type="button" role="radio" aria-checked="${esEmpresa}" data-cotizacion-tipo="empresa" class="cotizacion-tipo__option${esEmpresa ? " is-active" : ""}">
              ${renderIcon("box", { size: 16 })} Empresa
            </button>
          </div>
        </div>
        <div class="cotizacion-field">
          <label class="cotizacion-field__label" for="nc-fecha-emision">Fecha de emisión</label>
          <input
            id="nc-fecha-emision"
            class="cotizacion-field__input fica-date-input"
            type="text"
            value="${escapeHtml(formatIsoDate(state.fechaEmision || todayIso()))}"
            placeholder="DD-MM-AAAA"
            data-datepicker
            data-cotizacion-fecha
            readonly
          />
        </div>
        <div class="cotizacion-field" data-cotizacion-field-wrap="name">
          <label class="cotizacion-field__label" for="nc-name">${nombreLabel}</label>
          <input id="nc-name" class="cotizacion-field__input" type="text" value="${escapeHtml(c.name)}" placeholder="${nombrePlaceholder}" data-cotizacion-field="name" />
        </div>
        <div class="cotizacion-field" data-cotizacion-field-wrap="rut">
          <label class="cotizacion-field__label" for="nc-rut">RUT</label>
          <input id="nc-rut" class="cotizacion-field__input" type="text" value="${escapeHtml(c.rut)}" placeholder="Ej: 22.290.554-0" data-cotizacion-field="rut" />
        </div>
        <div class="cotizacion-field">
          <label class="cotizacion-field__label" for="nc-phone">Teléfono</label>
          <input id="nc-phone" class="cotizacion-field__input" type="tel" value="${escapeHtml(c.phone === "+" ? "" : c.phone)}" placeholder="+56 9 1234 5678" data-cotizacion-field="phone" />
        </div>
        <div class="cotizacion-field cotizacion-field--email" data-cotizacion-field-wrap="email">
          <label class="cotizacion-field__label" for="nc-email">Correo electrónico</label>
          <input id="nc-email" class="cotizacion-field__input" type="email" value="${escapeHtml(c.email)}" placeholder="cliente@correo.cl" data-cotizacion-field="email" autocomplete="off" spellcheck="false" />
          <span class="cotizacion-field__hint" data-email-hint aria-live="polite"></span>
          <div class="email-autocomplete" data-email-autocomplete role="listbox" aria-label="Sugerencias de dominio"></div>
        </div>
        <div class="cotizacion-field cotizacion-field--wide cotizacion-field--address">
          <div class="quote-map-heading">
            <label class="cotizacion-field__label" for="nc-address">Dirección</label>
            <button type="button" data-map-search aria-controls="nc-map">Buscar en mapa</button>
          </div>
          <input id="nc-address" class="cotizacion-field__input" type="text" value="${escapeHtml(c.address)}" placeholder="Calle, número, depto · Comuna, Región, País" data-cotizacion-field="address" autocomplete="off" spellcheck="false" />
          <span class="cotizacion-field__hint" data-address-hint aria-live="polite"></span>
          <div class="address-autocomplete" data-address-autocomplete role="listbox" aria-label="Sugerencias de dirección de OpenStreetMap"></div>
        </div>
        <div class="cotizacion-field--wide quote-map" id="nc-map"></div>
        <div class="cotizacion-field cotizacion-field--wide">
          <label class="cotizacion-field__label" for="nc-message">Observaciones</label>
          <textarea id="nc-message" class="cotizacion-field__input cotizacion-field__textarea" rows="3" placeholder="Notas para la cotización…" data-cotizacion-field="message">${escapeHtml(state.message)}</textarea>
        </div>
      </div>
    </section>`;
}

function formatCategoriaLabel(raw?: string | null): string {
  if (!raw) return "";
  const clean = raw.trim().toLowerCase();
  const map: Record<string, string> = {
    cafe: "Café",
    frutos: "Frutos secos",
    comercial: "Comercial",
    industrial: "Industrial",
    procesamiento: "Procesamiento",
    software: "Software",
    accesorios: "Accesorios",
    repuestos: "Repuestos",
  };
  if (map[clean]) return map[clean];
  return clean
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function renderCardMeta(product: ProductoCatalogo): string {
  if (product.retiradoDelCatalogo) {
    return `<div class="card-list__meta card-list__meta--text"><span class="card-meta-text">Producto fuera del catálogo actual</span></div>`;
  }

  const parts: string[] = [];

  // La categoría es opcional: si no tiene, no se muestra nada
  // (no usamos el catálogo como si fuera categoría).
  const catRaw = product.categoria ?? product.category;
  const categoriaTexto = formatCategoriaLabel(catRaw);
  if (categoriaTexto && categoriaTexto !== "—" && categoriaTexto !== "-") {
    parts.push(`Categoría: ${categoriaTexto}`);
  }

  const modelo = typeof product.modelo === "string" ? product.modelo.trim() : "";
  const name = typeof product.name === "string" ? product.name.trim() : "";
  if (modelo && modelo !== "—" && modelo !== "-" && modelo !== name) {
    parts.push(`Modelo: ${modelo}`);
  }

  const serie = typeof product.serie === "string" ? product.serie.trim() : "";
  if (serie && serie !== "—" && serie !== "-") {
    parts.push(`Serie: ${serie}`);
  }

  if (parts.length === 0) return "";
  return `<div class="card-list__meta card-list__meta--text">${parts
    .map((part) => `<span class="card-meta-text">${escapeHtml(part)}</span>`)
    .join("")}</div>`;
}

/** Renderiza solo la lista de productos del paso 2, sin recrear el buscador. */
function renderCatalogo(state: EstadoWizard): string {
  const term = normalizeText(state.query.trim());
  const productos = state.productos ?? [];
  const retirados = Object.values(state.productosRespaldo).filter(
    (product) =>
      state.seleccion[product.id] &&
      !productos.some((item) => item.id === product.id),
  );

  const list = [...productos, ...retirados].filter((product) => {
    if (!term) return true;
    return normalizeText(
      `${product.name ?? ""} ${product.modelo ?? ""} ${product.serie ?? ""} ${product.categoria ?? product.category ?? ""} ${product.catalog ?? product.catalogo ?? ""}`,
    ).includes(term);
  });

  return renderCardList(state, list);
}

function renderCardList(state: EstadoWizard, list: ProductoCatalogo[]): string {
  if (state.loading && state.productos === null) {
    return `
      ${renderLoadingState("Cargando catálogo…", "catalog")}`;
  } else if ((state.productos ?? []).length === 0) {
    return catalogoRecibido()
      ? htmlVacio({ titulo: "Aún no hay productos", texto: "Crea uno en Productos para poder cotizarlo." })
      : htmlVacio({
          titulo: "No se pudieron cargar los productos",
          texto: "Revisa la conexión a internet y vuelve a abrir la cotización.",
          icono: "alertCircle",
        });
  } else if (list.length === 0) {
    return htmlVacio({
      titulo: "Sin resultados",
      texto: `Ningún producto coincide con “${state.query.trim()}”.`,
      icono: "search",
      accion: { texto: "Limpiar búsqueda", pulsa: "[data-clear-cotizacion]" },
    });
  }

  return `
      <ul class="card-list">
        ${list.map((product) => {
          const id = escapeHtml(product.id);
          const name = escapeHtml(product.name ?? product.modelo ?? "Sin nombre");
          const metaHtml = renderCardMeta(product);
          const precioBase = getPrecioLocal(product);
          const variaciones = getVariaciones(product);
          const item = state.seleccion[product.id];
          const isSelected = Boolean(item);
          const quantity = item?.quantity ?? 0;
          const colores = getProductColors(product);
          const colorId = item?.selectedColorId ?? DEFAULT_PRODUCT_COLOR_ID;
          const colorLabel = getProductColorLabel(colorId) ?? item?.selectedColor ?? "Color";
          const variacionId = item?.variacionId ?? variaciones[0]?.id;
          const tipoCambio = tipoCambioDe(state);
          const precioBaseMoneda = priceInMoneda(precioBase, state.moneda, tipoCambio);
          const precioEfectivo = isSelected
            ? precioLinea(state, product, variacionId, item)
            : precioBaseMoneda;

          const variacionPicker =
            variaciones.length > 0
              ? `
                <div class="variacion-picker">
                  <div class="variacion-picker__label">Variación</div>
                  <div class="variacion-picker__options" role="radiogroup" aria-label="Variación de ${name}">
                    ${variaciones
                      .map((variacion) => {
                        const active = variacion.id === variacionId;
                        const rawPrice =
                          typeof variacion.price === "number" &&
                          Number.isFinite(variacion.price) &&
                          variacion.price > 0
                            ? variacion.price
                            : precioBase;
                        const vPrice = priceInMoneda(rawPrice, state.moneda, tipoCambio);
                        const vPriceUsd = getPrecioUsdVariacion(product, variacion.id);
                        return `
                          <button
                            type="button"
                            role="radio"
                            aria-checked="${active}"
                            class="variacion-picker__option${active ? " is-active" : ""}"
                            data-cotizacion-variacion="${id}"
                            data-variacion-id="${escapeHtml(variacion.id)}"
                            title="${escapeHtml(variacion.description ?? variacion.name)}"
                          >
                            <span class="variacion-picker__name">${escapeHtml(variacion.name)}</span>
                            <span class="variacion-picker__price">${formatPrecio(vPrice, state.moneda)}</span>
                            ${vPriceUsd > 0 ? `<span class="product-price--usd">${formatPrecio(vPriceUsd, "USD")}</span>` : ""}
                          </button>`;
                      })
                      .join("")}
                  </div>
                </div>`
              : "";

          return `
            <li class="card-list__item${isSelected ? " card-list__item--selected" : " card-list__item--tap"}" data-cotizacion-id="${id}">
              ${
                isSelected
                  ? `
                <button type="button" class="card-list__btn card-list__btn--static" data-cotizacion-toggle="${id}" aria-label="Deseleccionar ${name}">
                  <div class="card-list__top">
                    <div class="card-list__title">${name}</div>
                    <span class="card-list__add card-list__add--remove" aria-hidden="true">${renderIcon("add", { size: 14 })}</span>
                  </div>
                  ${metaHtml}
                  <div class="card-list__price">${formatPrecio(precioEfectivo, state.moneda)}</div>
                  ${getPrecioUsdVariacion(product, variacionId) > 0 ? `<div class="product-price--usd" data-cotizacion-usd-unit>${formatPrecio(getPrecioUsdVariacion(product, variacionId), "USD")}</div>` : ""}
                </button>
                <div class="card-list__expand">
                  ${variacionPicker}
                  <div class="qty-stepper">
                    <button type="button" class="qty-stepper__btn" data-cotizacion-dec="${id}" aria-label="Disminuir cantidad">−</button>
                    <span class="qty-stepper__value">${quantity}</span>
                    <button type="button" class="qty-stepper__btn" data-cotizacion-inc="${id}" aria-label="Aumentar cantidad">+</button>
                    <span class="qty-stepper__total">${formatPrecio(precioEfectivo * quantity, state.moneda)}${getPrecioUsdVariacion(product, variacionId) > 0 ? `<small class="product-price--usd" data-cotizacion-usd-total>${formatPrecio(getPrecioUsdVariacion(product, variacionId) * quantity, "USD")}</small>` : ""}</span>
                  </div>
                  ${state.moneda === "USD" ? `
                    <div style="display: flex; align-items: center; gap: 8px; margin-top: 8px; flex-wrap: wrap;">
                      <label class="cotizacion-field__label" for="nc-precio-${id}" style="margin: 0;">Precio unitario USD</label>
                      <input id="nc-precio-${id}" class="cotizacion-field__input" style="max-width: 140px;" type="text" inputmode="decimal" value="${formatUsdInput(precioEfectivo)}" data-cotizacion-precio-manual="${id}" aria-label="Precio unitario en USD de ${name}" />
                      ${item?.precioManualUsd !== undefined ? `<button type="button" class="btn-text" data-cotizacion-precio-reset="${id}" style="font-size: 0.78rem;">Usar conversión</button>` : ""}
                    </div>` : ""}
                  <div class="color-picker">
                    <div class="color-picker__dots" role="radiogroup" aria-label="Color de ${name}">
                      ${colores.map((color) => {
                        const active = color.id === colorId;
                        return `
                          <button type="button" role="radio" aria-checked="${active}" aria-label="Color ${color.name}"
                            class="color-picker__dot${active ? " color-picker__dot--active" : ""}"
                            style="background-color: ${color.hex}"
                            data-cotizacion-color="${id}" data-color-id="${color.id}"></button>`;
                      }).join("")}
                      <button type="button" role="radio" aria-checked="${isSinColor(colorId)}"
                        aria-label="Sin color" title="Sin color"
                        class="color-picker__dot${isSinColor(colorId) ? " color-picker__dot--active" : ""}"
                        style="background: linear-gradient(135deg, #e8e8e8 46%, #9ca3af 46%, #9ca3af 54%, #e8e8e8 54%)"
                        data-cotizacion-color="${id}" data-color-id="${SIN_COLOR_ID}"></button>
                    </div>
                    <span class="color-picker__label">${escapeHtml(colorLabel)}</span>
                  </div>
                </div>`
                  : `
                <button type="button" class="card-list__btn" data-cotizacion-toggle="${id}" aria-label="Seleccionar ${name}">
                  <div class="card-list__top">
                    <div class="card-list__title">${name}</div>
                    <span class="card-list__add" aria-hidden="true">${renderIcon("add", { size: 14 })}</span>
                  </div>
                  ${metaHtml}
                  <div class="card-list__price">${formatPrecio(precioBaseMoneda, state.moneda)}</div>
                  ${getPrecioUsdVariacion(product, undefined) > 0 ? `<div class="product-price--usd">${formatPrecio(getPrecioUsdVariacion(product, undefined), "USD")}</div>` : ""}
                </button>`
              }
            </li>`;
        }).join("")}
      </ul>`;
}

/** Reutiliza el render de la lista para obtener el HTML de una sola tarjeta. */
function renderSingleCardHtml(
  state: EstadoWizard,
  product: ProductoCatalogo,
): string {
  const wrap = document.createElement("template");
  wrap.innerHTML = renderCardList(state, [product]);
  const li = wrap.content.querySelector("li.card-list__item");
  return li ? (li as HTMLElement).outerHTML : "";
}

/** Centra la tarjeta en el área visible del modal si quedó fuera de vista. */
function centrarTarjetaEnVista(card: HTMLElement): void {
  if (!modal) return;
  const body = modal.querySelector<HTMLElement>(".cotizacion-modal__body");
  if (!body) return;

  const bodyRect = body.getBoundingClientRect();
  const cardRect = card.getBoundingClientRect();
  const margen = 12;
  const visible =
    cardRect.top >= bodyRect.top + margen &&
    cardRect.bottom <= bodyRect.bottom - margen;
  if (visible) return;

  const delta = cardRect.top - bodyRect.top;
  const objetivo =
    body.scrollTop + delta - (body.clientHeight - cardRect.height) / 2;
  body.scrollTo({ top: Math.max(0, objetivo), behavior: "smooth" });
}

/** Reemplaza solo la tarjeta indicada, sin re-renderizar toda la lista. */
function swapCardItem(
  state: EstadoWizard,
  productId: string,
  options?: { centrar?: boolean },
): void {
  if (!modal) return;

  const product = buscarProducto(state, productId);
  const li = modal.querySelector<HTMLElement>(
    `.card-list__item[data-cotizacion-id="${CSS.escape(productId)}"]`,
  );
  if (!li || !product) {
    renderModal(state);
    return;
  }

  const html = renderSingleCardHtml(state, product);
  if (!html) {
    renderModal(state);
    return;
  }

  const wrap = document.createElement("template");
  wrap.innerHTML = html;
  const next = wrap.content.firstElementChild as HTMLElement | null;
  if (!next) {
    renderModal(state);
    return;
  }

  li.replaceWith(next);
  bindCatalogo(state, next);
  actualizarTotalesEnModal(state);
  scheduleSave(state);

  if (options?.centrar) {
    requestAnimationFrame(() => centrarTarjetaEnVista(next));
  }
}

/** Actualiza contador, total y botón "seleccionar todos" del pie/encabezado. */
function actualizarTotalesEnModal(state: EstadoWizard): void {
  if (!modal) return;

  const total = totalProductos(state);

  const footerLabel = modal.querySelector<HTMLElement>(".cotizacion-modal-total__label");
  const footerValue = modal.querySelector<HTMLElement>(".cotizacion-modal-total__value");
  const nextBtn = modal.querySelector<HTMLButtonElement>("[data-cotizacion-next]");
  if (footerLabel) {
    footerLabel.textContent =
      state.esMantenimiento && state.step === 3
        ? "Precio mantención"
        : `Total (${total} item${total === 1 ? "" : "s"})`;
  }
  if (footerValue) footerValue.textContent = formatPrecio(totalCotizacion(state), state.moneda);
  if (nextBtn && state.step === 2) nextBtn.disabled = total === 0;
}

function renderStep2(state: EstadoWizard): string {
  return `
    <section class="cotizacion-form">
      <div class="search-field">
        <span class="search-field__icon" aria-hidden="true">${renderIcon("search", { size: 17 })}</span>
        <input class="search-input" type="search" aria-label="Buscar productos" placeholder="Buscar productos…" value="${escapeHtml(state.query)}" data-cotizacion-search />
        <button type="button" class="search-field__clear" data-clear-cotizacion aria-label="Limpiar búsqueda" title="Limpiar">${renderIcon("x", { size: 16 })}</button>
      </div>
      <div class="cotizacion-catalog" data-cotizacion-catalog>
        ${renderCatalogo(state)}
      </div>
    </section>`;
}

function renderStepMantencion(state: EstadoWizard): string {
  const items = seleccionItems(state);
  return `
    <section class="cotizacion-section">
      <h3 class="cotizacion-section__title">Tipo de mantención</h3>
      <div class="cotizacion-form__grid">
        <div class="cotizacion-field" style="grid-column: 1 / -1;">
          <label class="cotizacion-field__label" for="nc-falla">Falla reportada</label>
          <textarea
            id="nc-falla"
            class="cotizacion-field__input"
            rows="3"
            placeholder="Describe la falla o el motivo de la mantención"
            data-cotizacion-falla
          >${escapeHtml(state.falla)}</textarea>
        </div>
        ${items.map(({ product, item }) => {
          const id = escapeHtml(product.id);
          const nombre = escapeHtml(product.name ?? product.modelo ?? "Producto");
          return `
            <div class="cotizacion-field">
              <label class="cotizacion-field__label" for="nc-tipo-mantencion-${id}">${nombre}</label>
              <input
                id="nc-tipo-mantencion-${id}"
                class="cotizacion-field__input"
                type="text"
                value="${escapeHtml(item.tipoMantenimiento ?? "")}"
                placeholder="Ej. Mantención preventiva"
                data-cotizacion-tipo-mantenimiento="${id}"
                aria-label="Tipo de mantención de ${nombre}"
              />
            </div>`;
        }).join("")}
        <div class="cotizacion-field" style="grid-column: 1 / -1;">
          <label class="cotizacion-field__label" for="nc-precio-mantencion">Precio total mantención (${state.moneda})</label>
          <input
            id="nc-precio-mantencion"
            class="cotizacion-field__input"
            type="text"
            inputmode="decimal"
            value="${escapeHtml(state.precioMantenimiento)}"
            placeholder="${state.moneda === "USD" ? "Ej. 1500.00" : "Ej. 1700000"}"
            data-cotizacion-precio-mantenimiento
          />
        </div>
      </div>
    </section>`;
}

function renderStep3(state: EstadoWizard): string {
  const items = seleccionItems(state);
  const total = totalProductos(state);
  const esEmpresa = state.clienteTipo === "empresa";
  const telefono = state.cliente.phone.trim() === "+" ? "" : state.cliente.phone.trim();

  const campo = (label: string, value: string, wide = false) => {
    const limpio = value.trim();
    return `
      <div class="quote-review__field${wide ? " quote-review__field--wide" : ""}">
        <span class="quote-review__label">${label}</span>
        <strong class="quote-review__value${limpio ? "" : " is-empty"}">${escapeHtml(limpio || "—")}</strong>
      </div>`;
  };

  const productRows = items
    .map(({ product, item, quantity, selectedColorId, selectedColor, variacionId }) => {
      const name = escapeHtml(product.name ?? product.modelo ?? "Producto");
      const colorLabel = getProductColorLabel(selectedColorId) ?? selectedColor ?? "";
      const variacionName = getNombreVariacion(product, variacionId);
      const tipoMantenimiento = item.tipoMantenimiento?.trim();
      const detalle = [
        variacionName ? escapeHtml(variacionName) : "",
        colorLabel ? escapeHtml(colorLabel) : "",
        tipoMantenimiento ? escapeHtml(tipoMantenimiento) : "",
      ].filter(Boolean).join(" · ");
      const precio = precioLinea(state, product, variacionId, item);
      return `
        <div class="quote-review__item">
          <div class="quote-review__item-main">
            <strong class="quote-review__item-name">${name}</strong>
            ${detalle ? `<span class="quote-review__item-meta">${detalle}</span>` : ""}
          </div>
          <div class="quote-review__item-side">
            ${state.esMantenimiento ? "" : `<strong class="quote-review__item-price">${formatPrecio(precio * quantity, state.moneda)}</strong>`}
            <span class="quote-review__item-qty">× ${quantity}</span>
          </div>
        </div>`;
    })
    .join("");

  return `
    <section class="quote-review">
      <div class="quote-review__grid">
        <article class="quote-review__card">
          <header class="quote-review__card-head">
            <h4 class="quote-review__card-title">Cliente</h4>
            <span class="quote-review__card-meta">${esEmpresa ? "Empresa" : "Particular"}</span>
          </header>
          <div class="quote-review__fields">
            ${campo(esEmpresa ? "Razón social" : "Nombre", state.cliente.name, true)}
            ${campo("RUT", state.cliente.rut)}
            ${campo("Teléfono", telefono)}
            ${campo("E-mail", state.cliente.email, true)}
            ${campo("Dirección", state.cliente.address, true)}
            ${campo("Comuna", state.cliente.comuna)}
            ${campo("Región", state.cliente.region)}
            ${campo("País", state.cliente.country, true)}
          </div>
        </article>
        <article class="quote-review__card">
          <header class="quote-review__card-head">
            <h4 class="quote-review__card-title">Productos</h4>
            <span class="quote-review__card-meta">${total} producto${total === 1 ? "" : "s"}</span>
          </header>
          <div class="quote-review__items">
            ${productRows || `<p class="quote-review__empty">Sin productos seleccionados.</p>`}
          </div>
          <div class="quote-review__total">
            <span>Total estimado</span>
            <strong>${formatPrecio(totalCotizacion(state), state.moneda)}</strong>
          </div>
        </article>
      </div>
      ${state.message.trim() ? `
        <article class="quote-review__card quote-review__note">
          <span class="quote-review__label">Observaciones</span>
          <p>${escapeHtml(state.message)}</p>
        </article>` : ""}
    </section>`;
}

function renderFooter(state: EstadoWizard): string {
  if (state.step === 1) {
    return `
      <button type="button" class="btn btn--primary" data-cotizacion-next>
        Siguiente →
      </button>`;
  }

  if (state.step === 2) {
    const total = totalProductos(state);
    return `
      <button type="button" class="btn btn--secondary" data-cotizacion-back>← Atrás</button>
      <div class="cotizacion-modal-total">
        <span class="cotizacion-modal-total__label">Total (${total} item${total === 1 ? "" : "s"})</span>
        <strong class="cotizacion-modal-total__value">${formatPrecio(totalCotizacion(state), state.moneda)}</strong>
      </div>
      <button type="button" class="btn btn--primary" data-cotizacion-next ${total === 0 ? "disabled" : ""}>
        Continuar →
      </button>`;
  }

  if (state.esMantenimiento && state.step === 3) {
    return `
      <button type="button" class="btn btn--secondary" data-cotizacion-back>← Atrás</button>
      <div class="cotizacion-modal-total">
        <span class="cotizacion-modal-total__label">Precio mantención</span>
        <strong class="cotizacion-modal-total__value">${formatPrecio(totalCotizacion(state), state.moneda)}</strong>
      </div>
      <button type="button" class="btn btn--primary" data-cotizacion-next>
        Continuar →
      </button>`;
  }

  return `
    <button type="button" class="btn quote-footer-back" data-cotizacion-back ${state.generating ? "disabled" : ""}>← Atrás</button>
    <div class="quote-footer-actions">
      <button type="button" class="btn btn--primary quote-footer-save" data-cotizacion-save ${state.generating ? "disabled" : ""}>
        ${renderIcon("check", { size: 16 })} <span data-save-label>${state.generating ? "Procesando…" : "Guardar"}</span>
      </button>
    </div>`;
}

/**
 * Deselecciona una tarjeta colapsando su parte expandida y reemplazándola en
 * su sitio por la versión compacta. Antes se desvanecía y la lista entera se
 * re-renderizaba, lo que hacía que la tarjeta "desapareciera y reapareciera".
 */
function colapsarYQuitar(state: EstadoWizard, productId: string): void {
  if (state.collapsing) return;
  state.collapsing = productId;

  const item = modal?.querySelector<HTMLElement>(
    `.card-list__item[data-cotizacion-id="${CSS.escape(productId)}"]`,
  );
  const product = state.productos?.find((p) => p.id === productId);

  const finalizar = (): void => {
    delete state.seleccion[productId];
    state.collapsing = null;
    if (product) {
      swapCardItem(state, productId);
    } else {
      renderModal(state);
    }
  };

  const expand = item?.querySelector<HTMLElement>(".card-list__expand");

  if (item && expand && product) {
    const altura = expand.offsetHeight;
    expand.style.overflow = "hidden";
    animate(
      expand,
      {
        height: [altura, 0],
        opacity: [1, 0],
        paddingTop: [10, 0],
        paddingBottom: [14, 0],
        borderTopWidth: [1, 0],
      },
      { duration: 0.2, ease: [0.4, 0, 0.2, 1] },
    );
    window.setTimeout(finalizar, 210);
  } else {
    finalizar();
  }
}

/** Actualiza en el DOM solo el item del producto (cantidad/color) sin re-renderizar la lista. */
function actualizarItemEnModal(
  state: EstadoWizard,
  productId: string,
  options?: { skipManualInput?: boolean },
): void {
  if (!modal) return;

  const li = modal.querySelector<HTMLElement>(
    `.card-list__item[data-cotizacion-id="${CSS.escape(productId)}"]`,
  );
  const item = state.seleccion[productId];
  const product = buscarProducto(state, productId);

  if (li && item && product) {
    const precioEfectivo = precioLinea(state, product, item.variacionId, item);
    const precioUsd = getPrecioUsdVariacion(product, item.variacionId);
    const value = li.querySelector<HTMLElement>(".qty-stepper__value");
    const total = li.querySelector<HTMLElement>(".qty-stepper__total");
    if (value) value.textContent = String(item.quantity);
    if (total) total.innerHTML = `${formatPrecio(precioEfectivo * item.quantity, state.moneda)}${precioUsd > 0 ? `<small class="product-price--usd" data-cotizacion-usd-total>${formatPrecio(precioUsd * item.quantity, "USD")}</small>` : ""}`;

    const cardPrice = li.querySelector<HTMLElement>(".card-list__btn .card-list__price");
    if (cardPrice) cardPrice.textContent = formatPrecio(precioEfectivo, state.moneda);
    const usdUnit = li.querySelector<HTMLElement>("[data-cotizacion-usd-unit]");
    if (usdUnit) {
      if (precioUsd > 0) usdUnit.textContent = formatPrecio(precioUsd, "USD");
      else usdUnit.remove();
    } else if (precioUsd > 0) {
      const price = li.querySelector<HTMLElement>(".card-list__btn .card-list__price");
      price?.insertAdjacentHTML("afterend", `<div class="product-price--usd" data-cotizacion-usd-unit>${formatPrecio(precioUsd, "USD")}</div>`);
    }

    if (!options?.skipManualInput) {
      const manualInput = li.querySelector<HTMLInputElement>("[data-cotizacion-precio-manual]");
      if (manualInput) manualInput.value = formatUsdInput(precioEfectivo);
    }

    const variacionId = item.variacionId;
    li.querySelectorAll<HTMLButtonElement>(".variacion-picker__option").forEach((opt) => {
      const active = opt.dataset.variacionId === variacionId;
      opt.classList.toggle("is-active", active);
      opt.setAttribute("aria-checked", String(active));
    });

    const colorId = item.selectedColorId ?? DEFAULT_PRODUCT_COLOR_ID;
    li.querySelectorAll<HTMLButtonElement>(".color-picker__dot").forEach((dot) => {
      const active = dot.dataset.colorId === colorId;
      dot.classList.toggle("color-picker__dot--active", active);
      dot.setAttribute("aria-checked", String(active));
    });
    const colorLabel = li.querySelector<HTMLElement>(".color-picker__label");
    if (colorLabel) {
      colorLabel.textContent = getProductColorLabel(colorId) ?? item.selectedColor ?? "Color";
    }
  }

  actualizarTotalesEnModal(state);
  scheduleSave(state);
}

function marcarCampoError(field: string): void {
  const wrap = modal?.querySelector<HTMLElement>(
    `[data-cotizacion-field-wrap="${field}"]`,
  );
  wrap?.classList.add("cotizacion-field--error");
}

function limpiarCampoError(field: string): void {
  const wrap = modal?.querySelector<HTMLElement>(
    `[data-cotizacion-field-wrap="${field}"]`,
  );
  wrap?.classList.remove("cotizacion-field--error");
}

type CampoCliente = "name" | "rut" | "email";

/** Devuelve el primer dato inválido del cliente, o null si está correcto. */
function problemaCliente(state: EstadoWizard): CampoCliente | null {
  if (!state.cliente.name.trim()) return "name";
  if (state.cliente.rut.trim() && !validateRut(state.cliente.rut)) return "rut";
  if (state.cliente.email.trim() && !isValidEmail(state.cliente.email)) return "email";
  return null;
}

function mostrarErrorCliente(campo: CampoCliente): void {
  marcarCampoError(campo);
  const input = modal?.querySelector<HTMLInputElement>(
    `[data-cotizacion-field="${campo}"]`,
  );
  input?.focus();

  const mensajes: Record<CampoCliente, { title: string; message: string }> = {
    name: {
      title: "Falta el nombre del cliente",
      message: "Completa el nombre o razón social para continuar.",
    },
    rut: {
      title: "RUT inválido",
      message: "Revisa el RUT: el dígito verificador no coincide.",
    },
    email: {
      title: "Correo inválido",
      message: "Revisa el correo del cliente (ejemplo: nombre@dominio.cl).",
    },
  };

  showToast({ ...mensajes[campo], tone: "warning" });
}

function avanzarPaso(state: EstadoWizard): void {
  if (state.step === 1) {
    const problema = problemaCliente(state);
    if (problema) {
      mostrarErrorCliente(problema);
      return;
    }
  }
  // Contacto obligatorio: teléfono o correo, al menos uno.
  if (
    state.step === 1 &&
    (state.cliente.phone.trim() === "" || state.cliente.phone.trim() === "+") &&
    !state.cliente.email.trim()
  ) {
    showToast({
      title: "Falta el contacto",
      message: "Ingresa el teléfono o el correo del cliente (al menos uno).",
      tone: "warning",
    });
    return;
  }
  if (state.step === 1 && state.moneda === "USD" && !tipoCambioDe(state)) {
    const rateInput = modal?.querySelector<HTMLInputElement>("#nc-tipo-cambio");
    rateInput?.focus();
    showToast({
      title: "Falta el tipo de cambio",
      message: "Ingresa el valor del dólar en CLP para cotizar en USD.",
      tone: "warning",
    });
    return;
  }
  if (state.step === 2 && Object.keys(state.seleccion).length === 0) {
    showToast({
      title: "Selecciona productos",
      message: "Agrega al menos un producto para continuar.",
      tone: "warning",
    });
    return;
  }
  if (state.esMantenimiento && state.step === 3) {
    const sinTipo = seleccionItems(state).find(({ item }) => !item.tipoMantenimiento?.trim());
    if (sinTipo) {
      showToast({
        title: "Falta el tipo de mantención",
        message: "Escribe el tipo de mantención de cada producto antes de continuar.",
        tone: "warning",
      });
      modal
        ?.querySelector<HTMLInputElement>(
          `[data-cotizacion-tipo-mantenimiento="${CSS.escape(sinTipo.product.id)}"]`,
        )
        ?.focus();
      return;
    }
    if (parseNumber(state.precioMantenimiento, 0) <= 0) {
      showToast({
        title: "Falta el precio de mantención",
        message: "Escribe el precio total de la cotización de mantención.",
        tone: "warning",
      });
      modal?.querySelector<HTMLInputElement>("[data-cotizacion-precio-mantenimiento]")?.focus();
      return;
    }
  }
  state.step = (state.step + 1) as EstadoWizard["step"];
  renderModal(state);
}

function actualizarClearCotizacion(root: HTMLElement | null, query: string): void {
  const clearBtn = root?.querySelector<HTMLButtonElement>("[data-clear-cotizacion]");
  if (!clearBtn) return;
  clearBtn.classList.toggle("is-visible", query.length > 0);
}

/** Enlaza los eventos de los items del catálogo (dentro de [data-cotizacion-catalog]). */
function bindCatalogo(state: EstadoWizard, scope?: HTMLElement): void {
  if (!modal) return;
  const root = scope ?? modal.querySelector<HTMLElement>("[data-cotizacion-catalog]");
  if (!root) return;

  root.querySelectorAll<HTMLButtonElement>("[data-cotizacion-inc]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.cotizacionInc;
      if (!id) return;
      const item = state.seleccion[id];
      if (item) {
        item.quantity += 1;
      } else {
        const product = state.productos?.find((p) => p.id === id);
        state.seleccion[id] = product ? defaultItemParaProducto(product) : defaultItem();
      }
      actualizarItemEnModal(state, id);
    });
  });

  root.querySelectorAll<HTMLButtonElement>("[data-cotizacion-dec]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.cotizacionDec;
      if (!id) return;
      const item = state.seleccion[id];
      if (!item) return;
      const next = item.quantity - 1;
      if (next <= 0) {
        colapsarYQuitar(state, id);
      } else {
        item.quantity = next;
        actualizarItemEnModal(state, id);
      }
    });
  });

  root.querySelectorAll<HTMLButtonElement>("[data-cotizacion-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.cotizacionToggle;
      if (!id) return;
      const item = state.seleccion[id];
      if (item) {
        colapsarYQuitar(state, id);
      } else {
        if (state.esMantenimiento) {
          // Una sola máquina por cotización de mantención.
          const anterior = Object.keys(state.seleccion)[0];
          state.seleccion = {};
          const product = state.productos?.find((p) => p.id === id);
          state.seleccion[id] = product ? defaultItemParaProducto(product) : defaultItem();
          if (anterior && root.closest("[data-cotizacion-catalog]")?.querySelector(`[data-cotizacion-id="${CSS.escape(anterior)}"]`)) {
            swapCardItem(state, anterior);
          }
          swapCardItem(state, id);
          return;
        }
        const product = state.productos?.find((p) => p.id === id);
        state.seleccion[id] = product ? defaultItemParaProducto(product) : defaultItem();
        swapCardItem(state, id, { centrar: true });
      }
    });
  });

  root.querySelectorAll<HTMLButtonElement>("[data-cotizacion-variacion]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.cotizacionVariacion;
      const variacionId = btn.dataset.variacionId;
      if (!id || !variacionId) return;
      const item = state.seleccion[id];
      if (!item) return;
      item.variacionId = variacionId;
      delete item.precioManualUsd;
      delete item.storedUnitPriceClp;
      actualizarItemEnModal(state, id);
    });
  });

  root.querySelectorAll<HTMLInputElement>("[data-cotizacion-precio-manual]").forEach((input) => {
    input.addEventListener("input", () => {
      const id = input.dataset.cotizacionPrecioManual;
      if (!id) return;
      const item = state.seleccion[id];
      if (!item) return;

      const parsed = parseNumber(input.value, NaN);
      if (!Number.isFinite(parsed) || parsed < 0) {
        delete item.precioManualUsd;
      } else {
        item.precioManualUsd = roundMoney(parsed, "USD");
      }
      actualizarItemEnModal(state, id, { skipManualInput: true });
    });
  });

  root.querySelectorAll<HTMLButtonElement>("[data-cotizacion-precio-reset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.cotizacionPrecioReset;
      if (!id) return;
      const item = state.seleccion[id];
      if (item) {
        delete item.precioManualUsd;
        delete item.storedUnitPriceClp;
      }
      swapCardItem(state, id);
    });
  });

  root.querySelectorAll<HTMLButtonElement>("[data-cotizacion-color]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.cotizacionColor;
      const colorId = btn.dataset.colorId;
      if (!id || !colorId) return;
      const item = state.seleccion[id];
      if (!item) return;
      item.selectedColorId = colorId;
      item.selectedColor = isSinColor(colorId)
        ? SIN_COLOR_LABEL
        : (getProductColorById(colorId)?.name ?? item.selectedColor);
      actualizarItemEnModal(state, id);
    });
  });
}

function bindEvents(state: EstadoWizard): void {
  if (!modal) return;

  modal.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-cotizacion-field]")
    .forEach((input) => {
      input.addEventListener("input", () => {
        const field = input.dataset.cotizacionField as keyof ClienteDatos | "message" | "numeroCotizacion";
        if (field === "numeroCotizacion") {
          state.numeroCotizacion = input.value;
          scheduleSave(state);
          return;
        }
        if (field === "phone") {
          const caret = input.selectionStart ?? input.value.length;
          const digitsBefore = countDigitsBefore(input.value, caret);
          const result = formatPhoneNumber(input.value);
          input.value = result.formatted;
          state.cliente.phone = result.formatted;
          const next = caretAfterDigits(input.value, digitsBefore);
          input.setSelectionRange(next, next);
          return;
        }
        if (field === "rut") {
          const caret = input.selectionStart ?? input.value.length;
          const charsBefore = countRutCharsBefore(input.value, caret);
          const clean = cleanRut(input.value);
          const formatted = clean.length >= 2 ? formatRut(clean) : clean;
          input.value = formatted;
          state.cliente.rut = formatted;
          const next = caretAfterRutChars(formatted, charsBefore);
          input.setSelectionRange(next, next);
          limpiarCampoError("rut");
          scheduleSave(state);
          return;
        }
        if (field === "email") {
          state.cliente.email = input.value;
          actualizarAutocompleteEmail(state, input as HTMLInputElement);
          limpiarCampoError("email");
          scheduleSave(state);
          return;
        }
        if (field === "message") {
          state.message = input.value;
        } else {
          state.cliente[field] = input.value;
        }

        if (field === "address") {
          cancelarBusquedaDireccion();
          state.mapPreview = undefined;
          renderAddressMap(state);
          programarBusquedaDireccion(state, input as HTMLInputElement);
        }

        if (field === "name" && input.value.trim()) {
          limpiarCampoError("name");
        }

        scheduleSave(state);
      });
    });

  modal.querySelector<HTMLInputElement>("[data-cotizacion-fecha]")?.addEventListener("input", (event) => {
    const input = event.currentTarget as HTMLInputElement;
    state.fechaEmision = toIsoDate(input.value) || todayIso();
    scheduleSave(state);
  });

  modal.querySelector<HTMLInputElement>("[data-cotizacion-auto]")?.addEventListener("change", (event) => {
    const manual = (event.currentTarget as HTMLInputElement).checked;
    const label = modal?.querySelector<HTMLElement>(".quote-number__mode-label");
    if (label) label.textContent = manual ? "Manual" : "Automático";
    const preview = modal?.querySelector<HTMLElement>(".quote-number__preview");
    if (preview) preview.hidden = manual;
    const input = modal?.querySelector<HTMLInputElement>("#nc-numero");
    if (input) {
      input.hidden = !manual;
      if (manual) {
        if (!state.numeroCotizacion) {
          const prefijo = esDocumentoOt(editingItem)
            ? /^OT[\s-]*/i
            : state.esMantenimiento
              ? /^CM[\s-]*/i
              : /^(?:CO|CT)[\s-]*/i;
          const preview = numeroAutomaticoPreview.trim();
          // Si el preview aún no es un folio real, dejar vacío para escribir.
          const esFolioReal = esDocumentoOt(editingItem)
            ? /^OT[\s-]*\d+/i.test(preview)
            : state.esMantenimiento
              ? /^CM[\s-]*\d+/i.test(preview)
              : /^(?:CO|CT)[\s-]*\d+/i.test(preview);
          state.numeroCotizacion = esFolioReal ? preview.replace(prefijo, "") : "";
        }
        input.value = state.numeroCotizacion;
        input.focus();
      } else {
        state.numeroCotizacion = "";
      }
    }
    scheduleSave(state);
  });

  modal.querySelector<HTMLTextAreaElement>("[data-cotizacion-falla]")?.addEventListener("input", (event) => {
    state.falla = (event.currentTarget as HTMLTextAreaElement).value;
    scheduleSave(state);
  });

  modal.querySelector<HTMLInputElement>("[data-cotizacion-precio-mantenimiento]")?.addEventListener("input", (event) => {
    state.precioMantenimiento = (event.currentTarget as HTMLInputElement).value;
    actualizarTotalesEnModal(state);
    scheduleSave(state);
  });

  modal.querySelectorAll<HTMLInputElement>("[data-cotizacion-tipo-mantenimiento]").forEach((input) => {
    input.addEventListener("input", () => {
      const id = input.dataset.cotizacionTipoMantenimiento;
      if (!id) return;
      const item = state.seleccion[id];
      if (!item) return;
      item.tipoMantenimiento = input.value;
      scheduleSave(state);
    });
  });

  modal.querySelectorAll<HTMLButtonElement>("[data-cotizacion-tipo]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tipo = btn.dataset.cotizacionTipo;
      if (tipo !== "empresa" && tipo !== "persona") return;
      if (state.clienteTipo === tipo) return;
      state.clienteTipo = tipo;
      const group = btn.closest('[role="radiogroup"]');
      group?.querySelectorAll<HTMLButtonElement>("[data-cotizacion-tipo]").forEach(option => {
        const active = option.dataset.cotizacionTipo === tipo;
        option.classList.toggle("is-active", active);
        option.setAttribute("aria-checked", String(active));
      });
      const { nombreLabel, nombrePlaceholder } = campoNombre(tipo);
      const label = modal?.querySelector('label[for="nc-name"]');
      const input = modal?.querySelector<HTMLInputElement>("#nc-name");
      if (label) label.textContent = nombreLabel;
      if (input) input.placeholder = nombrePlaceholder;
      scheduleSave(state);
    });
  });

  modal.querySelectorAll<HTMLButtonElement>("[data-cotizacion-moneda]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = normalizeMoneda(btn.dataset.cotizacionMoneda);
      if (next === state.moneda) return;
      state.moneda = next;
      if (next === "USD" && !state.tipoCambio.trim()) {
        const last = getLastTipoCambio();
        if (last) state.tipoCambio = String(last);
      }
      renderModal(state);
    });
  });

  const tipoCambioInput = modal.querySelector<HTMLInputElement>("[data-cotizacion-tipo-cambio]");
  if (tipoCambioInput) {
    tipoCambioInput.addEventListener("input", () => {
      state.tipoCambio = tipoCambioInput.value;
      const hint = modal?.querySelector<HTMLElement>("[data-tipo-cambio-hint]");
      const parsed = parseTipoCambio(tipoCambioInput.value);
      if (hint) {
        hint.textContent = parsed
          ? formatTipoCambio(parsed)
          : "Ingresa el tipo de cambio para convertir los precios del catálogo.";
      }
      scheduleSave(state);
    });
  }

  modal.querySelector<HTMLInputElement>("[data-cotizacion-iva]")?.addEventListener("change", (event) => {
    state.aplicaIva = (event.currentTarget as HTMLInputElement).checked;
    scheduleSave(state);
  });

  const emailInput = modal.querySelector<HTMLInputElement>("#nc-email");
  if (emailInput) {    emailInput.addEventListener("keydown", (event) => {
      const box = modal?.querySelector<HTMLElement>("[data-email-autocomplete]");
      const isOpen = Boolean(box?.classList.contains("is-open"));

      if (event.key === "Escape") {
        ocultarAutocompleteEmail();
        return;
      }

      if (event.key === "Enter" || event.key === "Tab") {
        const value = emailInput.value;
        const hasAt = value.includes("@");

        if (!hasAt && value.trim()) {
          event.preventDefault();
          event.stopPropagation();
          const full = `${value.trim()}@gmail.com`;
          emailInput.value = full;
          state.cliente.email = full;
          emailInput.setSelectionRange(full.length, full.length);
          ocultarAutocompleteEmail();
          return;
        }

        const first = box?.querySelector<HTMLButtonElement>("[data-email-domain]");
        if (isOpen && first) {
          event.preventDefault();
          event.stopPropagation();
          const domain = first.dataset.emailDomain;
          if (domain) aplicarSugerenciaEmail(state, emailInput, domain);
        }
      }
    });
    emailInput.addEventListener("blur", () => {
      window.setTimeout(() => {
        ocultarAutocompleteEmail();
        const value = emailInput.value;
        if (!value.includes("@") && value.trim()) {
          const full = `${value.trim()}@gmail.com`;
          emailInput.value = full;
          state.cliente.email = full;
        }
      }, 150);
    });
  }

  const addressInput = modal.querySelector<HTMLInputElement>("#nc-address");
  if (addressInput) {
    renderAddressMap(state);
    modal.querySelector("[data-map-search]")?.addEventListener("click", () => {
      void searchAddressMap(state, addressInput);
    });
    addressInput.addEventListener("keydown", (event) => {
      const box = modal?.querySelector<HTMLElement>("[data-address-autocomplete]");
      const isOpen = Boolean(box?.classList.contains("is-open"));

      if (event.key === "Escape" && isOpen) {
        event.preventDefault();
        event.stopPropagation();
        ocultarAutocompleteDireccion();
        return;
      }

      if ((event.key === "ArrowDown" || event.key === "ArrowUp") && isOpen && addressItems.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        const delta = event.key === "ArrowDown" ? 1 : -1;
        addressActiveIndex =
          (addressActiveIndex + delta + addressItems.length) % addressItems.length;
        actualizarItemActivoDireccion();
        return;
      }

      if (event.key === "Enter" && isOpen && addressActiveIndex >= 0) {
        event.preventDefault();
        event.stopPropagation();
        aplicarDireccionSeleccionada(state, addressActiveIndex);
      }
    });
    addressInput.addEventListener("blur", () => {
      window.setTimeout(() => {
        ocultarAutocompleteDireccion();
      }, 150);
    });
  }

  modal.querySelector<HTMLInputElement>("[data-cotizacion-search]")?.addEventListener("input", (event) => {
    state.query = (event.target as HTMLInputElement).value;
    const catalogWrap = modal?.querySelector<HTMLElement>("[data-cotizacion-catalog]");
    if (!catalogWrap) return;
    catalogWrap.innerHTML = renderCatalogo(state);
    bindCatalogo(state);
    actualizarClearCotizacion(modal, state.query);
  });

  modal.querySelector<HTMLButtonElement>("[data-clear-cotizacion]")?.addEventListener("click", () => {
    state.query = "";
    const catalogWrap = modal?.querySelector<HTMLElement>("[data-cotizacion-catalog]");
    if (!catalogWrap) return;
    catalogWrap.innerHTML = renderCatalogo(state);
    bindCatalogo(state);
    actualizarClearCotizacion(modal, "");
  });


  bindCatalogo(state);

  modal.querySelector<HTMLButtonElement>("[data-cotizacion-back]")?.addEventListener("click", () => {
    state.step = (state.step - 1) as EstadoWizard["step"];
    renderModal(state);
  });

  modal.querySelector<HTMLButtonElement>("[data-cotizacion-next]")?.addEventListener("click", () => {
    avanzarPaso(state);
  });

  modal.querySelector<HTMLButtonElement>("[data-cotizacion-save]")?.addEventListener("click", () => {
    void generar(state, false);
  });
}

function ocultarAutocompleteEmail(): void {
  const box = modal?.querySelector<HTMLElement>("[data-email-autocomplete]");
  if (box) {
    box.innerHTML = "";
    box.classList.remove("is-open");
  }
  modal?.querySelector<HTMLElement>("[data-email-hint]")?.classList.remove("is-visible");
}

function aplicarSugerenciaEmail(
  state: EstadoWizard,
  input: HTMLInputElement,
  domain: string,
): void {
  const value = input.value;
  const at = value.lastIndexOf("@");
  if (at === -1) return;
  const local = emailLocalPart(value);
  const full = `${local}@${domain}`;
  input.value = full;
  state.cliente.email = full;
  input.setSelectionRange(full.length, full.length);
  ocultarAutocompleteEmail();
  input.focus();
}

function actualizarAutocompleteEmail(
  state: EstadoWizard,
  input: HTMLInputElement,
): void {
  if (!modal) return;
  const box = modal.querySelector<HTMLElement>("[data-email-autocomplete]");
  const hint = modal.querySelector<HTMLElement>("[data-email-hint]");
  if (!box) return;

  const value = input.value;

  if (!needsEmailDomainCompletion(value)) {
    ocultarAutocompleteEmail();
    return;
  }

  const domains = suggestEmailDomains(value);
  if (domains.length === 0) {
    ocultarAutocompleteEmail();
    return;
  }

  const at = value.lastIndexOf("@");
  const typed = at >= 0 ? value.slice(at + 1).toLowerCase() : "";
  const typedNormalized = typed.replace(/[^a-z0-9]/g, "");

  // Si el usuario ya escribió gran parte del dominio, completar solo el más cercano
  if (typed.length >= 2 && domains.length > 1 && typedNormalized.length >= 2) {
    const exact = domains.filter((domain) =>
      domain.startsWith(typedNormalized),
    );
    if (exact.length === 1 && hint) {
      hint.textContent = `¿${exact[0]}?`;
      hint.classList.add("is-visible");
    } else if (hint) {
      hint.classList.remove("is-visible");
    }
  } else if (hint) {
    hint.classList.remove("is-visible");
  }

  box.innerHTML = domains
    .map(
      (domain) => `
        <button type="button" class="email-autocomplete__item" role="option" data-email-domain="${escapeHtml(domain)}">
          <span class="email-autocomplete__at" aria-hidden="true">@</span>
          ${escapeHtml(domain)}
        </button>`,
    )
    .join("");

  box.classList.add("is-open");

  box.querySelectorAll<HTMLButtonElement>("[data-email-domain]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const domain = btn.dataset.emailDomain;
      if (domain) aplicarSugerenciaEmail(state, input, domain);
    });
    btn.addEventListener("mousedown", (event) => {
      event.preventDefault();
      const domain = btn.dataset.emailDomain;
      if (domain) aplicarSugerenciaEmail(state, input, domain);
    });
  });
}

/* ── Autocompletado de dirección (OpenStreetMap / Nominatim) ── */

function cancelarBusquedaDireccion(): void {
  if (addressTimer !== null) {
    window.clearTimeout(addressTimer);
    addressTimer = null;
  }
  addressController?.abort();
  addressController = null;
}

function ocultarAutocompleteDireccion(): void {
  if (!modal) return;
  const box = modal.querySelector<HTMLElement>("[data-address-autocomplete]");
  if (box) {
    box.innerHTML = "";
    box.classList.remove("is-open");
  }
  modal.querySelector<HTMLElement>("[data-address-hint]")?.classList.remove("is-visible");
  addressActiveIndex = -1;
  addressItems = [];
}

function renderDireccionHint(text: string, tone?: "info" | "error"): void {
  const hint = modal?.querySelector<HTMLElement>("[data-address-hint]");
  if (!hint) return;
  hint.textContent = text;
  hint.classList.add("is-visible");
  hint.classList.toggle("cotizacion-field__hint--info", tone === "info");
  hint.classList.toggle("cotizacion-field__hint--error", tone === "error");
}

/** Muestra una animación de carga mientras se buscan direcciones. */
function mostrarCargaDireccion(): void {
  const hint = modal?.querySelector<HTMLElement>("[data-address-hint]");
  if (!hint) return;
  hint.innerHTML = `
    <span class="cotizacion-field__spinner" aria-hidden="true"></span>
    <span>Buscando…</span>`;
  hint.classList.add("is-visible");
  hint.classList.remove("cotizacion-field__hint--info", "cotizacion-field__hint--error");
}

function actualizarItemActivoDireccion(): void {
  const box = modal?.querySelector<HTMLElement>("[data-address-autocomplete]");
  if (!box) return;
  box.querySelectorAll<HTMLButtonElement>("[data-address-index]").forEach((btn) => {
    const index = Number(btn.dataset.addressIndex);
    const active = index === addressActiveIndex;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
}

function addressMapPreview(item: GeoResult, approximate: boolean) {
  const lat = Number(item.lat);
  const lon = Number(item.lon);
  if (!String(item.lat).trim() || !String(item.lon).trim() ||
      !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85 || Math.abs(lon) > 180) return;
  return { lat, lon, approximate };
}

let disposeQuoteMap: (() => void) | undefined;

function renderAddressMap(state: EstadoWizard): void {
  const panel = modal?.querySelector<HTMLElement>("#nc-map");
  const button = modal?.querySelector<HTMLButtonElement>("[data-map-search]");
  if (!panel || !button) return;
  button.textContent = "Buscar en mapa";
  button.disabled = !state.cliente.address.trim();
  const preview = state.mapPreview;
  const key = preview ? [preview.lat, preview.lon, preview.approximate].join(",") : "base";
  if (panel.dataset.location === key) return;
  panel.dataset.location = key;
  void import("./quote-map").then(({ mountQuoteMap }) => {
    if (panel !== modal?.querySelector("#nc-map") || panel.dataset.location !== key) return;
    disposeQuoteMap?.();
    disposeQuoteMap = mountQuoteMap(panel, preview);
  }).catch(() => {
    if (panel.dataset.location !== key) return;
    delete panel.dataset.location;
    panel.textContent = "No se pudo cargar el mapa.";
  });
}

async function searchAddressMap(state: EstadoWizard, input: HTMLInputElement): Promise<void> {
  const button = modal?.querySelector<HTMLButtonElement>("[data-map-search]");
  if (!button) return;
  cancelarBusquedaDireccion();
  ocultarAutocompleteDireccion();
  const query = input.value.trim();
  if (!query) return;
  const controller = new AbortController();
  addressController = controller;
  const timeout = window.setTimeout(() => controller.abort(), 8000);
  button.disabled = true;
  button.textContent = "Buscando…";
  try {
    const [match] = await buscarDirecciones(query, controller.signal);
    if (addressController !== controller || !input.isConnected || input.value.trim() !== query) return;
    state.mapPreview = match && addressMapPreview(match, true);
    if (!state.mapPreview) renderDireccionHint("No se encontró la ubicación. Prueba con calle, número y comuna.", "error");
  } catch {
    if (addressController === controller) renderDireccionHint("No se pudo consultar OpenStreetMap. Vuelve a intentarlo.", "error");
  } finally {
    window.clearTimeout(timeout);
    if (addressController === controller && input.isConnected) {
      addressController = null;
      renderAddressMap(state);
    }
  }
}

function aplicarDireccionSeleccionada(state: EstadoWizard, index: number): void {
  const item = addressItems[index];
  if (!item || !modal) return;
  const input = modal.querySelector<HTMLInputElement>("#nc-address");
  if (!input) return;

  cancelarBusquedaDireccion();
  state.cliente.address = item.formattedAddress;
  state.mapPreview = addressMapPreview(item, false);
  renderAddressMap(state);
  input.value = item.formattedAddress;

  if (item.comuna && !state.cliente.comuna.trim()) {
    state.cliente.comuna = item.comuna;
    const comunaInput = modal.querySelector<HTMLInputElement>("#nc-comuna");
    if (comunaInput) comunaInput.value = item.comuna;
  }

  if (item.region && !state.cliente.region.trim()) {
    state.cliente.region = item.region;
    const regionInput = modal.querySelector<HTMLInputElement>("#nc-region");
    if (regionInput) regionInput.value = item.region;
  }

  if (item.country && !state.cliente.country.trim()) {
    state.cliente.country = item.country;
    const countryInput = modal.querySelector<HTMLInputElement>("#nc-country");
    if (countryInput) countryInput.value = item.country;
  }

  ocultarAutocompleteDireccion();
  input.focus();
  scheduleSave(state);
}

function renderAutocompleteDireccion(state: EstadoWizard, results: GeoResult[]): void {
  if (!modal) return;
  const box = modal.querySelector<HTMLElement>("[data-address-autocomplete]");
  if (!box) return;

  if (results.length === 0) {
    ocultarAutocompleteDireccion();
    renderDireccionHint("Sin resultados en OpenStreetMap", "info");
    return;
  }

  addressItems = results;
  addressActiveIndex = 0;

  box.innerHTML = `
    ${results
      .map(
        (result, index) => `
        <button
          type="button"
          class="address-autocomplete__item ${index === 0 ? "is-active" : ""}"
          role="option"
          aria-selected="${index === 0 ? "true" : "false"}"
          data-address-index="${index}"
        >
          <span class="address-autocomplete__marker" aria-hidden="true">${renderIcon("mapPoint", { size: 15 })}</span>
          <span class="address-autocomplete__text">
            <span class="address-autocomplete__main">${escapeHtml(result.formattedAddress)}</span>
            ${result.region || result.country
              ? `<span class="address-autocomplete__sub">${escapeHtml(
                  [result.region, result.country].filter(Boolean).join(" · "),
                )}</span>`
              : ""}
          </span>
        </button>`,
      )
      .join("")}
    <div class="address-autocomplete__attribution">Datos de © OpenStreetMap</div>
  `;
  box.classList.add("is-open");

  box.querySelectorAll<HTMLButtonElement>("[data-address-index]").forEach((btn) => {
    btn.addEventListener("mousedown", (event) => {
      event.preventDefault();
      const index = Number(btn.dataset.addressIndex);
      aplicarDireccionSeleccionada(state, index);
    });
  });
}

async function buscarDireccionesAsync(
  state: EstadoWizard,
  input: HTMLInputElement,
  value: string,
): Promise<void> {
  addressController?.abort();
  const controller = new AbortController();
  addressController = controller;

  const box = modal?.querySelector<HTMLElement>("[data-address-autocomplete]");
  const hasPreview = Boolean(box?.classList.contains("is-open"));
  if (!hasPreview) {
    mostrarCargaDireccion();
  }

  const timeout = window.setTimeout(() => controller.abort(), 8000);

  try {
    const results = await buscarDirecciones(value, controller.signal);
    window.clearTimeout(timeout);
    if (controller.signal.aborted) return;
    if (input.value.trim() !== value) return;
    renderAutocompleteDireccion(state, results);
  } catch (error) {
    window.clearTimeout(timeout);
    if (controller.signal.aborted) return;
    console.error("[geocoding] Error al buscar dirección:", error);
    ocultarAutocompleteDireccion();
    renderDireccionHint("No se pudo consultar OpenStreetMap", "error");
  }
}

/** Muestra al instante resultados cacheados si la consulta extiende una anterior. */
function previsualizarDireccionDesdeCache(state: EstadoWizard, value: string): boolean {
  if (value.trim().length < 3) return false;
  const norm = normalizarConsulta(value);
  for (let len = norm.length - 1; len >= 3; len--) {
    const hit = obtenerDireccionesCacheadas(norm.slice(0, len));
    if (hit && hit.length > 0) {
      renderAutocompleteDireccion(state, hit);
      return true;
    }
  }
  return false;
}

function programarBusquedaDireccion(state: EstadoWizard, input: HTMLInputElement): void {
  if (addressTimer !== null) {
    window.clearTimeout(addressTimer);
  }
  const value = input.value.trim();
  if (value.length < 3) {
    ocultarAutocompleteDireccion();
    return;
  }
  previsualizarDireccionDesdeCache(state, value);
  addressTimer = window.setTimeout(() => {
    addressTimer = null;
    void buscarDireccionesAsync(state, input, value);
  }, 200);
}

function actualizarGuardado(state: EstadoWizard): void {
  modal?.querySelectorAll<HTMLButtonElement>("[data-cotizacion-back], [data-cotizacion-save]")
    .forEach(button => { button.disabled = state.generating; });
  const label = modal?.querySelector("[data-save-label]");
  if (label) label.textContent = state.generating ? "Procesando…" : "Guardar";
}

function renderModal(state: EstadoWizard): void {
  if (!modal) return;

  cancelarBusquedaDireccion();

  const body = modal.querySelector<HTMLElement>(".cotizacion-modal__body");
  const footer = modal.querySelector<HTMLElement>(".cotizacion-modal__footer");
  const stepsEl = modal.querySelector<HTMLElement>(".cotizacion-modal__steps");
  const subtitle = modal.querySelector<HTMLElement>(".cotizacion-modal__subtitle");
  const numberEl = modal.querySelector<HTMLElement>("[data-cotizacion-number]");
  if (!body || !footer || !stepsEl) return;

  modal.dataset.quoteStep = String(state.step);
  const currentScrollTop = body.scrollTop;
  const stepChanged = lastStep !== state.step;
  lastStep = state.step;
  if (numberEl) {
    const esOt = esDocumentoOt(editingItem);
    const esMantenimiento = state.esMantenimiento;
    const numeroLabel = esOt
      ? "Número de orden de trabajo manual"
      : esMantenimiento
        ? "Número de mantención manual"
        : "Número de cotización manual";
    const numeroPlaceholder = esOt
      ? "Ej. OT 01286"
      : esMantenimiento
        ? "Ej. CM 00001"
        : "Ej. CO 03240";
    const switchLabel = esOt
      ? "Modificar número de orden de trabajo"
      : esMantenimiento
        ? "Modificar número de mantención"
        : "Modificar número de cotización";
    numberEl.innerHTML = `
      <div class="quote-number quote-number--row">
        <span class="quote-number__mode-label">${state.numeroCotizacion?.trim() ? "Manual" : "Automático"}</span>
        <strong class="quote-number__preview" ${state.numeroCotizacion?.trim() ? "hidden" : ""}>${escapeHtml(numeroAutomaticoPreview)}</strong>
        <input id="nc-numero" type="text" inputmode="numeric" maxlength="14" value="${escapeHtml(state.numeroCotizacion ?? "")}" placeholder="${numeroPlaceholder}" aria-label="${numeroLabel}" data-cotizacion-field="numeroCotizacion" ${state.numeroCotizacion?.trim() ? "" : "hidden"} />
        <label class="quote-number-switch" title="Actívalo para modificar el número manualmente.">
          <input type="checkbox" data-cotizacion-auto ${state.numeroCotizacion?.trim() ? "checked" : ""} aria-label="${switchLabel}" />
        </label>
      </div>`;
  }
  if (stepChanged) {
    stepsEl.innerHTML = stepIndicator(state.step, state.esMantenimiento);
    animateSteps(stepsEl);
  }
  if (subtitle) {
    subtitle.textContent = `Paso ${state.step} de ${totalPasos(state)} · ${labelPaso(state, state.step)}`;
  }

  disposeQuoteMap?.();
  disposeQuoteMap = undefined;
  body.innerHTML =
    state.step === 1 ? renderStep1(state)
    : state.step === 2 ? renderStep2(state)
    : state.esMantenimiento && state.step === 3 ? renderStepMantencion(state)
    : renderStep3(state);

  footer.innerHTML = renderFooter(state);

  bindEvents(state);
  actualizarClearCotizacion(modal, state.query);
  scheduleSave(state);

  if (!stepChanged && body) {
    body.scrollTop = currentScrollTop;
  }

  if (state.step === 1) {
    const emailInput = modal.querySelector<HTMLInputElement>("#nc-email");
    if (emailInput) {
      actualizarAutocompleteEmail(state, emailInput);
    }
  }
}

function animateSteps(stepsEl: HTMLElement): void {
  const dots = stepsEl.querySelectorAll<HTMLElement>(".cotizacion-step__dot");
  const labels = stepsEl.querySelectorAll<HTMLElement>(".cotizacion-step__label");
  const lines = stepsEl.querySelectorAll<HTMLElement>(".cotizacion-step__line--done");

  dots.forEach((dot, index) => {
    animate(
      dot,
      { opacity: [0, 1], scale: [0.5, 1] },
      { duration: 0.24, delay: index * 0.06, ease: [0.16, 1, 0.3, 1] },
    );
  });

  labels.forEach((label, index) => {
    animate(
      label,
      { opacity: [0, 1], transform: ["translateX(-4px)", "none"] },
      { duration: 0.22, delay: 0.06 + index * 0.06, ease: [0.16, 1, 0.3, 1] },
    );
  });

  lines.forEach((line, index) => {
    animate(
      line,
      { scaleX: [0, 1], transformOrigin: "left center" },
      { duration: 0.4, delay: 0.08 + index * 0.08, ease: [0.22, 1, 0.36, 1] },
    );
  });
}

async function generar(state: EstadoWizard, conPdf = true): Promise<void> {
  if (state.generating) return;

  const problema = problemaCliente(state);
  if (problema) {
    if (state.step !== 1) {
      state.step = 1;
      renderModal(state);
    }
    mostrarErrorCliente(problema);
    return;
  }

  if (state.esMantenimiento) {
    const sinTipo = seleccionItems(state).find(({ item }) => !item.tipoMantenimiento?.trim());
    if (sinTipo) {
      showToast({
        title: "Falta el tipo de mantención",
        message: "Escribe el tipo de mantención de cada producto antes de guardar.",
        tone: "warning",
      });
      const input = modal?.querySelector<HTMLInputElement>(
        `[data-cotizacion-tipo-mantenimiento="${CSS.escape(sinTipo.product.id)}"]`,
      );
      input?.focus();
      return;
    }
    if (parseNumber(state.precioMantenimiento, 0) <= 0) {
      showToast({
        title: "Falta el precio de mantención",
        message: "Escribe el precio total de la cotización de mantención.",
        tone: "warning",
      });
      modal?.querySelector<HTMLInputElement>("[data-cotizacion-precio-mantenimiento]")?.focus();
      return;
    }
  }
  const tipoCambio = tipoCambioDe(state);
  if (state.moneda === "USD" && !tipoCambio) {
    showToast({
      title: "Falta el tipo de cambio",
      message: "Ingresa el valor del dólar en CLP para cotizar en USD.",
      tone: "warning",
    });
    return;
  }
  const numeroManualTexto = state.numeroCotizacion?.trim() ?? "";
  const esOt = esDocumentoOt(editingItem);
  const prefijoNumero = esOt
    ? /^OT[\s-]*/i
    : state.esMantenimiento
      ? /^CM[\s-]*/i
      : /^(?:CO|CT)[\s-]*/i;
  const numeroManualLimpio = numeroManualTexto.replace(prefijoNumero, "");
  if (numeroManualTexto) {
    const numero = Number(numeroManualLimpio);
    if (!/^\d{1,9}$/.test(numeroManualLimpio) || !Number.isSafeInteger(numero) || numero < 1) {
      showToast({
        title: "Número inválido",
        message: esOt
          ? "Ingresa un número de orden de trabajo válido, por ejemplo OT 01286."
          : state.esMantenimiento
            ? "Ingresa un número de mantención válido, por ejemplo CM 00001."
            : "Ingresa un número de cotización válido, por ejemplo CO 03240.",
        tone: "warning",
      });
      return;
    }
  }
  state.generating = true;
  // Bloquea el autosave: al terminar se limpia el borrador y no debe recrearse.
  guardando = true;
  cancelarBorradorPendiente();
  actualizarGuardado(state);

  try {
    const items = seleccionItems(state);
    const direccionCompleta = state.cliente.address.trim();
    const destino = direccionCompleta || "Por acordar con el cliente";

    const productsPayload = items.map(
      ({ product, item, quantity, selectedColorId, selectedColor, variacionId }) => {
        const nombreVariacion = getNombreVariacion(product, variacionId);
        return {
          productId: product.id,
          name: product.name ?? product.modelo ?? "Producto",
          quantity,
          unitPrice: state.esMantenimiento ? 0 : precioLinea(state, product, variacionId, item),
          unitPriceClp: state.esMantenimiento ? 0 : precioLineaClp(product, variacionId, item),
          ...(state.moneda === "USD" && item.precioManualUsd !== undefined
            ? { precioManual: true }
            : {}),
          ...(selectedColorId ? { selectedColorId } : {}),
          ...(selectedColor ? { selectedColor } : {}),
          ...(variacionId ? { variacionId } : {}),
          ...(variacionId && nombreVariacion ? { variacionName: nombreVariacion } : {}),
          ...(state.esMantenimiento && item.tipoMantenimiento?.trim()
            ? { tipoMantenimiento: item.tipoMantenimiento.trim() }
            : {}),
        };
      },
    );

    // Toda cotización creada aquí queda pendiente: solo pasa a OT cuando se
    // aprueba explícitamente (el cliente no siempre termina comprando).
    const quoteEstado = "pendiente";
    const quoteEnOT = false;

    const common = {
      fechaEmision: state.fechaEmision || todayIso(),
      ...(numeroManualTexto
        ? esOt
          ? {
              numeroOtManual: `OT ${String(Number(numeroManualLimpio)).padStart(4, "0")}`,
              folioOt: `OT ${String(Number(numeroManualLimpio)).padStart(4, "0")}`,
            }
          : { numeroCotizacion: numeroManualTexto }
        : {}),
      clientName: state.cliente.name.trim(),
      clientPhone:
        state.cliente.phone.trim() === "+" ? "" : state.cliente.phone.trim(),
      clientRut: state.cliente.rut.trim(),
      clientEmail: state.cliente.email.trim(),
      clientComuna: state.cliente.comuna.trim(),
      clientRegion: state.cliente.region.trim(),
      clientCountry: state.cliente.country.trim(),
      clientAddress: direccionCompleta,
      clienteTipo: state.clienteTipo,
      message: state.message.trim(),
      falla: state.falla.trim(),
      esMantenimiento: state.esMantenimiento,
      ...(state.esMantenimiento
        ? { precioMantenimiento: parseNumber(state.precioMantenimiento, 0) }
        : {}),
      ...currencyFields(state),
      ...(state.moneda === "USD" && tipoCambio
        ? { tipoCambioFecha: new Date().toISOString().slice(0, 10) }
        : {}),
      shipping: {
        origin: ORIGEN_FICA,
        originZip: "4780000",
        destination: destino,
      },
      products: productsPayload,
    };

    // Totales del documento para reflejar la cotización en la lista sin
    // releer Firestore (el servidor calcula los mismos valores).
    const mantenimientoMonto = state.esMantenimiento
      ? parseNumber(state.precioMantenimiento, 0)
      : 0;
    const totalesDocumento = computeDocumentTotals(
      state.esMantenimiento && mantenimientoMonto > 0
        ? [{ quantity: 1, unitPrice: mantenimientoMonto }]
        : productsPayload.map((line) => ({
            quantity: Number(line.quantity) || 0,
            unitPrice: Number(line.unitPrice) || 0,
          })),
      state.moneda === "USD" ? "USD" : "CLP",
      state.moneda === "USD" ? state.aplicaIva : true,
    );

    // Sin conexión: la cotización se guarda en la cola offline durable y se
    // enviará automáticamente cuando se recupere la red.
    if (getNetworkState() === "offline") {
      if (editingId && editingItem) {
        const estado = String(editingItem.estado ?? "pendiente");
        await enqueueOp("update_cotizacion", {
          id: editingId,
          campos: {
            ...common,
            estado,
            enOT: Boolean(editingItem.enOT),
          },
        });
      } else {
        const quoteId = idOrigen;
        await enqueueOp("registrar_ot", {
          payload: {
            id: quoteId,
            ...common,
            estado: quoteEstado,
            enOT: quoteEnOT,
          },
        });
        // Se muestra al instante en la lista, con la misma id que usará el
        // servidor; el refresco la reemplaza por la copia real.
        upsertLocalSolicitud({
          id: quoteId,
          ...common,
          subtotal: totalesDocumento.subtotal,
          total: totalesDocumento.total,
          pricing: totalesDocumento,
          estado: quoteEstado,
          enOT: quoteEnOT,
          createdAt: new Date().toISOString(),
          pendienteSync: true,
        } as SolicitudRemota);
        idOrigen = crearIdOrigen();
      }

      if (state.moneda === "USD" && tipoCambio) {
        setLastTipoCambio(tipoCambio);
      }
      cancelarBorradorPendiente();
      void clearDraft(DRAFT_KIND);
      editingId = null;
      editingItem = null;
      closeNuevaCotizacion();
      navigateTo(state.esMantenimiento ? "soporte" : "cotizaciones");
      showToast({
        title: "Cotización guardada localmente",
        message: "Sin conexión: se enviará a la web automáticamente al reconectar.",
        tone: "info",
        icon: "fileText",
        durationMs: 6000,
      });
      return;
    }

    let item: SolicitudRemota;
    let editando = false;

    if (editingId && editingItem) {
      // Edición in-place: PATCH al mismo documento (no se crea una copia).
      editando = true;
      invalidarCotizacionPdf(editingId);
      invalidarOrdenTrabajoPdf(editingId);
      const estado = String(editingItem.estado ?? "pendiente");
      const update = await actualizarCotizacionRemota(editingId, {
        ...common,
        estado,
        enOT: Boolean(editingItem.enOT),
      });

      if (!update.ok) {
        guardando = false;
        state.generating = false;
        actualizarGuardado(state);
        showToast({
          title: "Error al guardar cambios",
          message: update.error ?? "No se pudo actualizar la cotización.",
          tone: "error",
        });
        return;
      }

      const folioActualizado =
        !esOt && numeroManualTexto
          ? `CO ${String(Number(numeroManualLimpio)).padStart(5, "0")}`
          : String(editingItem.folio ?? editingItem.id ?? editingId);
      item = {
        id: editingId,
        folio: folioActualizado,
        ...common,
        subtotal: totalesDocumento.subtotal,
        total: totalesDocumento.total,
        pricing: totalesDocumento,
        estado,
        enOT: Boolean(editingItem.enOT),
        createdAt: String(
          editingItem.createdAt ?? new Date().toISOString(),
        ),
      };
    } else {
      const quoteId = idOrigen;
      // Las cotizaciones creadas desde esta app quedan pendientes en Cotizaciones.
      const payload = {
        id: quoteId,
        ...common,
        estado: quoteEstado,
        enOT: quoteEnOT,
      };
      const registro = await registrarOrdenTrabajo(payload);
      if (!registro.ok) throw new Error(registro.error ?? "No se pudo guardar la cotización.");
      idOrigen = crearIdOrigen();

      const folioCreado =
        registro.data?.folio ??
        (numeroManualTexto
          ? `CO ${String(Number(numeroManualLimpio)).padStart(5, "0")}`
          : undefined);
      item = {
        id: registro.data?.docId ?? registro.data?.id ?? quoteId,
        ...(folioCreado ? { folio: folioCreado } : {}),
        ...(registro.data?.folioOt ? { folioOt: registro.data.folioOt } : {}),
        ...common,
        subtotal: registro.data?.subtotal ?? totalesDocumento.subtotal,
        total: registro.data?.total ?? totalesDocumento.total,
        pricing: registro.data?.pricing ?? totalesDocumento,
        estado: quoteEstado,
        enOT: quoteEnOT,
        createdAt: new Date().toISOString(),
      };
    }

    upsertLocalSolicitud(item);

    // A partir de aquí la cotización ya existe en el servidor. Si falla la
    // generación del PDF o el envío del correo, un reintento debe editar este
    // mismo documento (no crear una segunda cotización).
    editingId = item.id;
    editingItem = item;

    if (state.moneda === "USD" && tipoCambio) {
      setLastTipoCambio(tipoCambio);
    }

    if (!conPdf) {
      const numeroGuardado = String(item.folio ?? item.id);
      showToast({
        title: state.esMantenimiento ? "Mantención guardada" : "Cotización guardada",
        message: state.esMantenimiento
          ? `La mantención ${numeroGuardado} quedó registrada en Soporte Técnico.`
          : `La cotización ${numeroGuardado} quedó registrada en Cotizaciones.`,
        tone: "success",
        icon: "check",
      });
      editingId = null;
      editingItem = null;
      cancelarBorradorPendiente();
      void clearDraft(DRAFT_KIND);
      closeNuevaCotizacion();
      navigateTo(state.esMantenimiento ? "soporte" : "cotizaciones");
      return;
    }
    // La mantención ya tiene su moneda en el documento: no hace falta preguntar.
    const monedaPdf = state.esMantenimiento
      ? item.moneda === "USD"
        ? "USD"
        : "CLP"
      : await choosePdfMoneda(item);
    if (!monedaPdf) {
      editingId = null;
      editingItem = null;
      cancelarBorradorPendiente();
      void clearDraft(DRAFT_KIND);
      closeNuevaCotizacion();
      navigateTo(state.esMantenimiento ? "soporte" : "cotizaciones");
      return;
    }

    const pdf = await generarCotizacionPdf(item, monedaPdf);

    const numeroVisible = String(item.folio ?? item.id);
    showToast({
      title: editando
        ? state.esMantenimiento
          ? "Mantención actualizada"
          : "Cotización actualizada"
        : state.esMantenimiento
          ? "Mantención generada"
          : "Cotización generada",
      message: state.esMantenimiento
        ? editando
          ? `La mantención ${numeroVisible} se actualizó. Para ver el PDF, ábrela desde su menú.`
          : `La mantención ${numeroVisible} quedó registrada en Soporte Técnico. Para ver el PDF, ábrela desde su menú.`
        : editando
          ? `La cotización ${numeroVisible} se actualizó. Para ver el PDF, haz clic en la fila de la cotización.`
          : `La cotización ${numeroVisible} quedó registrada en Cotizaciones. Para ver el PDF, haz clic en la fila de la cotización.`,
      tone: "success",
      icon: "fileText",
      durationMs: 8000,
      actions: [
        { label: "Ver PDF", onClick: () => openPdfViewer(pdf), primary: true },
        { label: "Descargar PDF", onClick: () => descargarPdf(pdf) },
      ],
    });

    // Envío de correo: la cotización NO se envía al crearla ni al editarla.
    // El envío automático ocurre únicamente al aprobarla (mover a OT).

    editingId = null;
    editingItem = null;
    cancelarBorradorPendiente();
    void clearDraft(DRAFT_KIND);
    closeNuevaCotizacion();
    navigateTo(state.esMantenimiento ? "soporte" : "cotizaciones");
  } catch (error) {
    console.error("Error al generar cotización:", error);
    showToast({
      title: conPdf ? "Error al generar el PDF" : "Error al guardar",
      message: error instanceof Error ? error.message : "No se pudo crear la cotización.",
      tone: "error",
    });
    guardando = false;
    state.generating = false;
    actualizarGuardado(state);
  }
}

function syncStateToEditingItem(state: EstadoWizard): SolicitudRemota | null {
  if (!editingItem) return null;

  const items = seleccionItems(state);
  const productsPayload = items.map(
    ({ product, item, quantity, selectedColorId, selectedColor, variacionId }) => {
      const nombreVariacion = getNombreVariacion(product, variacionId);
      const unitPrice = precioLinea(state, product, variacionId, item);
      return {
        id: product.id,
        productId: product.id,
        name: product.name ?? product.modelo ?? "Producto",
        description: product.description ?? "",
        quantity,
        unitPrice: state.esMantenimiento ? 0 : unitPrice,
        unitPriceClp: state.esMantenimiento ? 0 : precioLineaClp(product, variacionId, item),
        price: state.esMantenimiento ? 0 : unitPrice,
        total: unitPrice * quantity,
        ...(state.moneda === "USD" && item.precioManualUsd !== undefined
          ? { precioManual: true }
          : {}),
        ...(selectedColorId ? { selectedColorId } : {}),
        ...(selectedColor ? { selectedColor } : {}),
        ...(variacionId ? { variacionId } : {}),
        ...(variacionId && nombreVariacion ? { variacionName: nombreVariacion } : {}),
        ...(state.esMantenimiento && item.tipoMantenimiento?.trim()
          ? { tipoMantenimiento: item.tipoMantenimiento.trim() }
          : {}),
      };
    },
  );

  const rawAddress = state.cliente.address.trim();
  const rawComuna = state.cliente.comuna.trim();
  const direccionCompleta = rawAddress || rawComuna;

  editingItem.fechaEmision = state.fechaEmision || todayIso();
  editingItem.clientName = state.cliente.name.trim();
  editingItem.clientPhone = state.cliente.phone.trim() === "+" ? "" : state.cliente.phone.trim();
  editingItem.clientRut = state.cliente.rut.trim();
  editingItem.clientEmail = state.cliente.email.trim();
  editingItem.clientComuna = rawComuna;
  editingItem.clientRegion = state.cliente.region.trim();
  editingItem.clientCountry = state.cliente.country.trim();
  editingItem.clientAddress = direccionCompleta;
  editingItem.clienteTipo = state.clienteTipo;
  editingItem.message = state.message.trim();
  editingItem.falla = state.falla.trim();
  editingItem.esMantenimiento = state.esMantenimiento;
  editingItem.precioMantenimiento = state.esMantenimiento
    ? parseNumber(state.precioMantenimiento, 0)
    : 0;
  editingItem.moneda = state.moneda;
  editingItem.aplicaIva = state.moneda === "USD" ? state.aplicaIva : true;
  if (state.moneda === "USD") {
    editingItem.tipoCambio = tipoCambioDe(state);
    editingItem.tipoCambioFecha = new Date().toISOString().slice(0, 10);
  }
  if (productsPayload.length > 0) {
    editingItem.products = productsPayload as any;
  }

  return editingItem;
}

export function openNuevaCotizacion(
  editar?: SolicitudRemota,
  options?: { mantenimiento?: boolean },
): void {
  closeNuevaCotizacion();

  guardando = false;
  cancelarBorradorPendiente();

  editingId = editar?.id ?? null;
  idOrigen = crearIdOrigen();
  editingItem = editar ?? null;

  const state = cleanState();
  state.esMantenimiento = options?.mantenimiento ?? editar?.esMantenimiento === true;
  numeroAutomaticoPreview = "Se asigna al guardar";

  if (editar) {
    // Al editar, el número vigente es el del documento (no el próximo correlativo).
    // Si es una OT, el número propio es folioOt; el folio CO es solo histórico.
    const folioActual = esDocumentoOt(editar)
      ? String(editar.folioOt ?? "").trim()
      : String(editar.folio ?? editar.id ?? "").trim();
    if (folioActual) numeroAutomaticoPreview = folioActual;
    state.fechaEmision = toIsoDate(editar.fechaEmision) || documentFecha(editar);
    state.clienteTipo = editar.clienteTipo === "empresa" ? "empresa" : "persona";
    state.cliente = {
      name: String(editar.clientName ?? ""),
      phone: String(editar.clientPhone ?? ""),
      rut: String(editar.clientRut ?? ""),
      email: String(editar.clientEmail ?? ""),
      comuna: String(editar.clientComuna ?? ""),
      region: String(editar.clientRegion ?? ""),
      country: String(editar.clientCountry ?? ""),
      address: String(editar.clientAddress ?? ""),
    };
    state.message = String(editar.message ?? "");
    state.falla = String(editar.falla ?? "");
    state.precioMantenimiento = editar.precioMantenimiento !== undefined && editar.precioMantenimiento !== null
      ? String(editar.precioMantenimiento)
      : "";
    const currency = quoteCurrencyFromDocument(editar);
    state.moneda = currency.moneda;
    state.aplicaIva = currency.aplicaIva;
    if (currency.tipoCambio) {
      state.tipoCambio = currency.tipoCambio;
    }

    if (Array.isArray(editar.products)) {
      for (const product of editar.products) {
        if (!product || typeof product !== "object") continue;
        const rec = product as Record<string, unknown>;
        const productId = String(rec.productId ?? rec.id ?? "");
        const qty = Math.max(1, Number(rec.quantity ?? 1) || 1);
        if (productId) {
          const seleccion = defaultItem(
            typeof rec.selectedColorId === "string" ? rec.selectedColorId : null,
            typeof rec.selectedColor === "string" ? rec.selectedColor : null,
            typeof rec.variacionId === "string" ? rec.variacionId : undefined,
          );
          seleccion.quantity = qty;
          if (typeof rec.tipoMantenimiento === "string" && rec.tipoMantenimiento.trim()) {
            seleccion.tipoMantenimiento = rec.tipoMantenimiento.trim();
          }

          // Congela los importes del documento original al editar: el catálogo
          // puede haber cambiado de precio desde que se emitió la cotización.
          const precios = storedPricesFromLine(rec, state.moneda);
          Object.assign(seleccion, precios);

          // Respaldo por si el producto fue retirado del catálogo.
          const nombre = String(rec.name ?? "").trim();
          if (!state.productosRespaldo[productId]) {
            state.productosRespaldo[productId] = {
              id: productId,
              name: nombre || "Producto",
              modelo: nombre || undefined,
              listPrice: precios.storedUnitPriceClp,
              retiradoDelCatalogo: true,
            };
          }

          state.seleccion[productId] = seleccion;
        }
      }
    }
    if (!state.esMantenimiento && Object.values(state.seleccion).some((item) => item.tipoMantenimiento)) {
      state.esMantenimiento = true;
    }
  }

  const modalTitle = state.esMantenimiento
    ? editingId
      ? "Editar cotización de mantención"
      : "Nueva cotización de mantención"
    : editingId
      ? "Editar cotización"
      : "Nueva cotización";

  modal = document.createElement("div");
  modal.className = "cotizacion-modal";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-label", modalTitle);

  modal.innerHTML = `
    <div class="cotizacion-modal__panel">
      <header class="cotizacion-modal__header">
        <div class="cotizacion-modal__header-info">
          <span class="cotizacion-modal__icon" aria-hidden="true">${renderIcon("fileText", { size: 20 })}</span>
          <div>
            <div class="cotizacion-modal__title">${modalTitle}</div>
            <div class="cotizacion-modal__subtitle">Paso 1 de 3 · Datos</div>
          </div>
        </div>
        <div class="cotizacion-modal__header-actions">
          <div class="cotizacion-modal__header-number" data-cotizacion-number></div>
          ${editingItem ? `
            <button type="button" class="btn btn--secondary btn--sm" data-action="switch-to-ot" title="Ir a editar Orden de Trabajo (Pagos, Despacho, etc.)">
              ${renderIcon("gear", { size: 14 })} Editar OT
            </button>
          ` : ""}
          <button type="button" class="app-close-btn cotizacion-modal__close-btn" data-cotizacion-close aria-label="Cerrar" title="Cerrar">
            ${renderIcon("x", { size: 18 })}
          </button>
        </div>
      </header>
      <div class="cotizacion-modal__steps"></div>
      <div class="cotizacion-modal__body"></div>
      <footer class="cotizacion-modal__footer"></footer>
    </div>`;

  const solicitarDescarte = async (): Promise<boolean> => {
    if (!hasContent(state)) return true;

    const confirmado = await showConfirmDialog({
      title: "¿Salir sin guardar?",
      layout: "compact",
      message: "La cotización tiene cambios sin guardar. Si la descartas, perderás lo que has ingresado.",
      confirmText: "Descartar",
      cancelText: "Continuar editando",
      tone: "danger",
    });

    if (confirmado) {
      void clearDraft(DRAFT_KIND);
    }

    return confirmado;
  };

  // Botón para cambiar a Editar Orden de Trabajo sin perder cambios y guardando la cotización
  const switchToOtBtn = modal.querySelector<HTMLButtonElement>("[data-action='switch-to-ot']");
  switchToOtBtn?.addEventListener("click", async () => {
    if (switchToOtBtn.disabled) return;

    const item = syncStateToEditingItem(state);
    if (!item || !editingId) return;

    const common = {
      fechaEmision: item.fechaEmision,
      clientName: item.clientName,
      clientPhone: item.clientPhone,
      clientRut: item.clientRut,
      clientEmail: item.clientEmail,
      clientComuna: item.clientComuna,
      clientRegion: item.clientRegion,
      clientCountry: item.clientCountry,
      clientAddress: item.clientAddress,
      clienteTipo: item.clienteTipo,
      message: item.message,
      moneda: item.moneda,
      aplicaIva: item.aplicaIva,
      tipoCambio: item.tipoCambio,
      tipoCambioFecha: item.tipoCambioFecha,
      products: item.products,
    };

    switchToOtBtn.disabled = true;
    try {
      invalidarCotizacionPdf(editingId);
      invalidarOrdenTrabajoPdf(editingId);
      const result = await actualizarCotizacionRemota(editingId, {
        ...common,
        estado: String(item.estado ?? "aprobada_ot"),
        enOT: Boolean(item.enOT ?? true),
      } as any);

      if (!result.ok) {
        showToast({
          title: "No se pudo guardar antes de abrir la OT",
          message:
            result.error ??
            "Revisa la conexión e inténtalo de nuevo. No se cerró el editor.",
          tone: "error",
        });
        return;
      }
    } finally {
      if (switchToOtBtn.isConnected) switchToOtBtn.disabled = false;
    }

    closeNuevaCotizacion();
    navigateTo("ot");
    openOtEditorModal(item);
  });

  modal.querySelector<HTMLButtonElement>("[data-cotizacion-close]")?.addEventListener("click", async () => {
    if (await solicitarDescarte()) {
      closeNuevaCotizacion();
    }
  });

  let pressOnBackdrop = false;
  modal.addEventListener("pointerdown", (event) => {
    pressOnBackdrop = event.target === modal;
  });

  modal.addEventListener("click", async (event) => {
    if (event.target === modal && pressOnBackdrop && !state.generating) {
      if (await solicitarDescarte()) {
        closeNuevaCotizacion();
      }
    }
  });

  const onKeyDown = async (event: KeyboardEvent): Promise<void> => {
    if (event.key === "Escape" && !state.generating) {
      if (await solicitarDescarte()) {
        closeNuevaCotizacion();
      }
      return;
    }

    // Enter para avanzar de paso / generar (fuera de inputs de texto)
    if (event.key === "Enter" && !state.generating) {
      const target = event.target as HTMLElement | null;
      const isTextInput = Boolean(
        target?.closest("input, textarea, select, [contenteditable='true']"),
      );

      // En paso 1, Enter dentro de un input avanza (comportamiento de formulario).
      if (state.step === 1 && isTextInput) {
        const isTextarea = Boolean(target?.closest("textarea"));
        if (!isTextarea) {
          event.preventDefault();
          avanzarPaso(state);
        }
        return;
      }

      if (isTextInput) return;

      event.preventDefault();
      if (state.step === 1 || state.step === 2 || (state.esMantenimiento && state.step === 3)) {
        avanzarPaso(state);
      } else if (state.step === totalPasos(state)) {
        const save = modal?.querySelector<HTMLButtonElement>("[data-cotizacion-save]");
        if (save && !save.disabled) {
          save.click();
        }
      }
    }
  };
  document.addEventListener("keydown", onKeyDown);
  keydownHandler = onKeyDown;

  document.body.classList.add("modal-open");
  document.body.appendChild(modal);
  const openedModal = modal;
  releaseFocusTrap = trapFocus(modal);
  renderModal(state);

  if (!editar) {
    void getEstadoFolios().then((result) => {
      if (modal !== openedModal) return;
      const contador = state.esMantenimiento
        ? result.data?.mantenimiento
        : result.data?.cotizacion;
      if (result.ok && contador?.folio) {
        numeroAutomaticoPreview = contador.folio;
        const previewEl = modal?.querySelector<HTMLElement>(".quote-number__preview");
        if (previewEl) previewEl.textContent = numeroAutomaticoPreview;
      }
    });
  }

  animateModalIn(modal, ".cotizacion-modal__panel");

  // Borrador guardado de una sesión anterior (solo cotizaciones nuevas).
  if (!editar) {
    void (async () => {
      const draft = await getDraft<BorradorCotizacion>(DRAFT_KIND);
      if (modal !== openedModal || !draft || !draft.data) return;
      if (Boolean(draft.data.esMantenimiento) !== state.esMantenimiento) return;

      const restaurar = await showConfirmDialog({
        title: "Borrador encontrado",
        message: `Hay una cotización sin terminar guardada el ${new Date(draft.updatedAt).toLocaleString()}. ¿Quieres reanudarla?`,
        confirmText: "Reanudar",
        cancelText: "Descartar",
        tone: "info",
        icon: "fileText",
      });

      if (modal !== openedModal) return;
      if (restaurar) {
        aplicarBorrador(state, draft.data);
        renderModal(state);
      } else {
        void clearDraft(DRAFT_KIND);
      }
    })();
  }

  const actualizarCatalogo = () => {
    if (state.step === 1) return;
    const catalog = openedModal.querySelector<HTMLElement>("[data-cotizacion-catalog]");
    if (!catalog) return renderModal(state);
    catalog.innerHTML = renderCatalogo(state);
    bindCatalogo(state, catalog);
    actualizarTotalesEnModal(state);
  };
  void loadCatalogo()
    .then((productos) => {
      if (modal !== openedModal) return;
      state.productos = productos;
      state.loading = false;

      // El respaldo solo es necesario para productos que ya no existen.
      for (const id of Object.keys(state.productosRespaldo)) {
        if (productos.some((product) => product.id === id)) {
          delete state.productosRespaldo[id];
        }
      }

      actualizarCatalogo();
    })
    .catch((error) => {
      if (modal !== openedModal) return;
      console.error("Error al cargar el catálogo:", error);
      state.productos = [];
      state.loading = false;
      actualizarCatalogo();
      showToast({
        title: "No se pudo cargar el catálogo",
        message: error instanceof Error ? error.message : String(error),
        tone: "error",
      });
    });
}

export function closeNuevaCotizacion(): void {
  const el = modal;
  if (!el) return;
  modal = null;

  if (keydownHandler) {
    document.removeEventListener("keydown", keydownHandler);
    keydownHandler = null;
  }
  releaseFocusTrap?.();
  releaseFocusTrap = null;
  cancelarBusquedaDireccion();
  disposeQuoteMap?.();
  disposeQuoteMap = undefined;
  void animateModalOut(el, ".cotizacion-modal__panel").then(() => {
    // Solo el modal que se está cerrando, nunca uno abierto después.
    el.remove();
    if (!modal) {
      editingId = null;
      editingItem = null;
      document.body.classList.remove("modal-open");
    }
  });
}

export function initNuevaCotizacion(): void {
  document
    .querySelector<HTMLButtonElement>('[data-action="nueva-cotizacion"]')
    ?.addEventListener("click", () => openNuevaCotizacion());
  document
    .querySelector<HTMLButtonElement>('[data-action="nueva-cotizacion-mantencion"]')
    ?.addEventListener("click", () => openNuevaCotizacion(undefined, { mantenimiento: true }));
}
