import "./ot-editor.css";
import type { SolicitudRemota, OtPagoItem, RegistroOrdenTrabajoPayload } from "../lib/web-api";
import { registrarOrdenTrabajo } from "../lib/web-api";
import { crearIdOrigen } from "../lib/origen-solicitud";
import { renderIcon } from "./icons";
import { showToast } from "./toast";
import { showConfirmDialog } from "./confirm-dialog";
import { conLoader } from "./loader";
import { actualizarCotizacionRemota, saveLocalOtCustomization, upsertLocalSolicitud } from "../services/solicitudes";
import { invalidarCotizacionPdf, invalidarOrdenTrabajoPdf, obtenerOrdenTrabajoPdf } from "../services/cotizacion-pdf";
import { generarOtPdf } from "../services/ot-pdf";
import { mountPdfViewer } from "./pdf-viewer";
import { abrirPdfConMonedas } from "./pdf-currency";
import { openContextMenu, type ContextMenuItem } from "./context-menu";
import { openNuevaCotizacion } from "./nueva-cotizacion";
import { createTabSlider } from "./tab-slider";
import { normalizeText } from "../lib/normalize-text";
import { documentFecha, formatIsoDate, toIsoDate, todayIso } from "../lib/document-date";
import { caretAfterRutChars, cleanRut, countRutCharsBefore, formatRut, validateRut } from "../lib/rut-format";
import { isValidEmail } from "../lib/email-format";
import {
  DEFAULT_PRODUCT_COLOR_ID,
  SIN_COLOR_ID,
  getProductColorLabel,
  getProductColors,
  isSinColor,
} from "../lib/product-colors";
import { getPrecioVariacion, loadCatalogo, findProducto, type ProductoCatalogo } from "../services/catalog";
import { animate } from "motion";
import { animateModalIn, animateModalOut, animatePanelIn, animatePanelOut } from "./motion";
import { parseNumber } from "../lib/number";
import {
  computeDocumentTotals,
  convertUsdToClp,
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
import { totalOt } from "../lib/saldo-ot";

let routeEl: HTMLElement | null = null;
let contentEl: HTMLElement | null = null;
let keydownHandler: ((e: KeyboardEvent) => void) | null = null;
let outsidePointerHandler: ((e: PointerEvent) => void) | null = null;
let previewViewer: ReturnType<typeof mountPdfViewer> | null = null;
let previewDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let dirty = false;

/** Límites para no superar el tamaño de un documento de Firestore. */
const MAX_COMPROBANTE_DATA_URL = 450_000;
const MAX_TOTAL_COMPROBANTES = 700_000;

const FORMAS_PAGO = [
  "Transferencia",
  "Efectivo",
  "Cheque",
  "Tarjeta de Crédito",
  "Tarjeta de Débito",
  "Webpay / Link",
  "Otro",
];

const BANCOS_EMPRESA = [
  "Banco de Chile",
  "Banco Estado",
  "Banco Santander",
  "Banco BCI",
  "Scotiabank",
  "Banco Itaú",
  "Banco Security",
  "Otro",
];

const FORMAS_ENTREGA = [
  "Retiro en taller",
  "Despacho propio FICA",
  "Starken (Por pagar)",
  "Chilexpress (Por pagar)",
  "Blue Express (Por pagar)",
  "Transportes Cruz del Sur",
  "Por acordar con el cliente",
];

const GARANTIAS = ["1 AÑO", "2 AÑOS", "6 MESES", "3 AÑOS", "SIN GARANTÍA"];

const ESTADO_LABELS: Record<string, string> = {
  aprobada_ot: "Por iniciar",
  en_produccion: "En producción",
  terminada: "Terminada",
  entregada: "Entregada",
};

function formatUsdInput(value: number): string {
  return Number.isFinite(value) ? value.toFixed(2) : "";
}

function formatMoneyInput(raw: unknown, moneda: Moneda = "CLP"): string {
  if (raw === undefined || raw === null || raw === "") return "";
  const str = String(raw).trim();
  if (!str) return "";
  if (moneda === "USD") {
    const parsed = parseNumber(str, NaN);
    if (Number.isFinite(parsed) && parsed > 0) return formatMoney(parsed, "USD");
    return str;
  }
  const digits = str.replace(/\D/g, "");
  if (digits.length > 0 && !/[a-zA-ZáéíóúÁÉÍÓÚñÑ]{3,}/.test(str.replace(/clp/i, ""))) {
    const num = parseInt(digits, 10);
    if (!isNaN(num) && num > 0) return `$ ${num.toLocaleString("es-CL")}`;
  }
  return str;
}

function generateId(): string {
  return "pago_" + Math.random().toString(36).substring(2, 9);
}

function processComprobanteFile(file: File): Promise<{ nombre: string; dataUrl: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("No se pudo leer el archivo"));
    reader.onload = () => {
      const rawUrl = String(reader.result ?? "");
      if (file.type.startsWith("image/")) {
        const img = new Image();
        img.onerror = () => resolve({ nombre: file.name, dataUrl: rawUrl });
        img.onload = () => {
          try {
            const maxDim = 1000;
            let w = img.naturalWidth;
            let h = img.naturalHeight;
            if (w > maxDim || h > maxDim) {
              if (w > h) {
                h = Math.round((h * maxDim) / w);
                w = maxDim;
              } else {
                w = Math.round((w * maxDim) / h);
                h = maxDim;
              }
            }
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            if (ctx) {
              ctx.drawImage(img, 0, 0, w, h);
              const compressed = canvas.toDataURL("image/jpeg", 0.75);
              resolve({ nombre: file.name, dataUrl: compressed });
              return;
            }
          } catch {}
          resolve({ nombre: file.name, dataUrl: rawUrl });
        };
        img.src = rawUrl;
      } else {
        resolve({ nombre: file.name, dataUrl: rawUrl });
      }
    };
    reader.readAsDataURL(file);
  });
}

function openComprobanteModal(nombre: string, dataUrl: string): void {
  const modal = document.createElement("div");
  modal.className = "precio-dialog";
  modal.style.zIndex = "25000";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");

  const isPdf = dataUrl.startsWith("data:application/pdf") || nombre.toLowerCase().endsWith(".pdf");

  modal.innerHTML = `
    <div class="precio-dialog__panel" style="max-width: 720px; max-height: 88vh; display: flex; flex-direction: column; overflow: hidden;">
      <header class="precio-dialog__header">
        <div class="precio-dialog__icon" aria-hidden="true">${renderIcon("fileText", { size: 18 })}</div>
        <div class="precio-dialog__head">
          <h3 class="precio-dialog__title">Comprobante de Pago</h3>
          <p class="precio-dialog__product" title="${escapeHtml(nombre)}">${escapeHtml(nombre)}</p>
        </div>
        <button title="Cerrar" type="button" class="app-close-btn precio-dialog__close" data-action="close-comp" aria-label="Cerrar">
          ${renderIcon("x", { size: 18 })}
        </button>
      </header>
      <div class="precio-dialog__body" style="flex: 1; overflow: auto; padding: 1.25rem; display: flex; justify-content: center; align-items: center; min-height: 250px; background: rgba(0,0,0,0.3);">
        ${isPdf ? `
          <iframe src="${dataUrl}" style="width: 100%; height: 500px; border: none; border-radius: 8px;"></iframe>
        ` : `
          <img src="${dataUrl}" alt="${escapeAttr(nombre)}" style="max-width: 100%; max-height: 65vh; object-fit: contain; border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,0.5);" />
        `}
      </div>
      <footer class="precio-dialog__footer" style="display: flex; justify-content: space-between;">
        <a href="${dataUrl}" download="${escapeAttr(nombre)}" class="btn btn--secondary btn--sm" style="display: inline-flex; align-items: center; gap: 6px; text-decoration: none;">
          ${renderIcon("folderOpen", { size: 14 })} Descargar Comprobante
        </a>
        <button type="button" class="btn btn--primary btn--sm" data-action="close-comp">Cerrar</button>
      </footer>
    </div>
  `;

  const cerrarComprobante = (): void => {
    void animateModalOut(modal, ".precio-dialog__panel").then(() => modal.remove());
  };

  modal.querySelectorAll("[data-action='close-comp']").forEach(btn => {
    btn.addEventListener("click", cerrarComprobante);
  });
  modal.addEventListener("click", (e) => {
    if (e.target === modal) cerrarComprobante();
  });

  document.body.appendChild(modal);
  animateModalIn(modal, ".precio-dialog__panel");
}

function triggerFileInput(pago: OtPagoItem, onDone: () => void): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*,application/pdf";
  input.onchange = () => {
    if (input.files && input.files[0]) {
      const file = input.files[0];
      void processComprobanteFile(file).then(({ nombre, dataUrl }) => {
        if (dataUrl.length > MAX_COMPROBANTE_DATA_URL) {
          showToast({
            title: "Comprobante demasiado grande",
            message:
              "El archivo supera el tamaño permitido (aprox. 330 KB). Comprímelo o adjunta uno más liviano.",
            tone: "warning",
            durationMs: 7000,
          });
          return;
        }
        pago.comprobanteNombre = nombre;
        pago.comprobanteData = dataUrl;
        onDone();
      }).catch(() => {
        showToast({
          title: "Error al leer archivo",
          message: "No se pudo procesar el comprobante seleccionado.",
          tone: "error",
        });
      });
    }
  };
  input.click();
}

export function openOtEditorModal(
  item: SolicitudRemota,
  options?: { onSaved?: (updatedItem: SolicitudRemota) => void; mode?: "edit" | "create" },
): void {
  closeOtEditorModal();

  const esCreacion = options?.mode === "create";
  // Se mantiene mientras el editor esté abierto: reintentar no duplica la OT.
  const idOrigen = crearIdOrigen();
  let total = totalOt(item);
  // El documento conserva su moneda: sus montos están guardados en ella.
  let moneda: Moneda = normalizeMoneda(item.moneda);
  let tipoCambio: number | null =
    moneda === "USD" ? parseTipoCambio(item.tipoCambio) ?? getLastTipoCambio() : null;
  let aplicaIva = item.aplicaIva !== false;
  let numeroManual = false;
  let numeroOt = esCreacion ? "" : String(item.folioOt ?? "");
  const fmt = (value: number): string => formatMoney(value, moneda);

  interface ProductoSeleccionado {
    productId: string;
    name: string;
    unitPrice: number;
    unitPriceClp?: number;
    precioManual?: boolean;
    quantity: number;
    selectedColorId?: string;
    selectedColor?: string;
  }

  const seleccionProductos = new Map<string, ProductoSeleccionado>();
  if (Array.isArray(item.products)) {
    for (const raw of item.products) {
      if (!raw || typeof raw !== "object") continue;
      const record = raw as Record<string, unknown>;
      const id = String(record.productId ?? record.id ?? "").trim();
      if (!id) continue;

      const storedUnit = Number(record.unitPrice ?? record.price ?? record.precio ?? 0) || 0;
      const storedClp = Number(record.unitPriceClp ?? 0) || 0;
      const catalogProduct = findProducto(id, record.name);
      const catalogClp = catalogProduct ? getPrecioVariacion(catalogProduct, null) : 0;
      const unitPriceClp =
        storedClp > 0
          ? storedClp
          : storedUnit > 0
            ? storedUnit
            : catalogClp;

      seleccionProductos.set(id, {
        productId: id,
        name: String(record.name ?? record.modelo ?? "Producto"),
        unitPrice: storedUnit,
        ...(unitPriceClp > 0 ? { unitPriceClp } : {}),
        quantity: Math.max(1, Number(record.quantity ?? record.cantidad ?? 1) || 1),
        selectedColorId: typeof record.selectedColorId === "string" ? record.selectedColorId : undefined,
        selectedColor: typeof record.selectedColor === "string" ? record.selectedColor : undefined,
      });
    }
  }

  let catalogo: ProductoCatalogo[] | null = null;
  let catalogoCargando = true;
  let productosQuery = "";

  // Copia de trabajo de los datos
  const draftPagos: OtPagoItem[] = Array.isArray(item.pagos)
    ? (JSON.parse(JSON.stringify(item.pagos)) as OtPagoItem[])
    : [];

  // Si había un saldo abonado previo pero sin desglose de pagos, creamos 1 fila inicial
  if (draftPagos.length === 0 && Number(item.saldoAbonado) > 0) {
    draftPagos.push({
      id: generateId(),
      fecha: new Date().toISOString().slice(0, 10),
      monto: Number(item.saldoAbonado),
      formaPago: "Transferencia",
      bancoEmpresa: "Banco de Chile",
      observacion: "Abono inicial registrado",
    });
  }

  function buildInitialAddress(address?: string | null, comuna?: string | null): string {
    const a = (address ?? "").trim();
    const c = (comuna ?? "").trim();
    if (!a && !c) return "";
    if (!a) return c;
    if (!c) return a;

    const normA = a.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const normC = c.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

    if (normA.includes(normC)) {
      const parts = a.split(",").map((p) => p.trim()).filter(Boolean);
      const seen = new Set<string>();
      const uniqueParts: string[] = [];
      for (const part of parts) {
        const key = part.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        uniqueParts.push(part);
      }
      return uniqueParts.join(", ");
    }

    return `${a}, ${c}`;
  }

  const fechaEntrega = String(item.fechaEntrega ?? "");
  const fechaDespacho = String(item.fechaDespacho ?? "");
  const formaEntrega = String(item.formaEntrega ?? "Retiro en taller");
  const direccionDespacho = buildInitialAddress(
    (item.direccionDespacho || item.clientAddress) as string | undefined,
    (item.ubicacion || item.clientComuna) as string | undefined,
  );
  const contactoDespacho = String(item.contactoDespacho ?? item.contact ?? item.clientName ?? "");
  const valorDespacho = String(item.valorDespacho ?? "");

  const numeroFactura = String(item.numeroFactura ?? "");
  const fechaEmision = toIsoDate(item.fechaEmision) || documentFecha(item);
  const garantia = String(item.garantia ?? "1 AÑO");
  const numeroSerie = String(item.numeroSerie ?? "");
  const actividad = String(item.actividad ?? item.activity ?? "");
  const message = String(item.message ?? "");

  const content = document.querySelector<HTMLElement>(".content") ?? document.body;
  contentEl = content;
  content.classList.add("content--routing");

  const route = document.createElement("div");
  route.className = "ot-route ot-route--refined";
  route.setAttribute("role", "region");
  route.setAttribute("aria-label", esCreacion ? "Nueva Orden de Trabajo" : "Editar Orden de Trabajo");

  function calcAbonado(): number {
    return draftPagos.reduce((acc, p) => acc + (Number(p.monto) || 0), 0);
  }

  function calcPendiente(): number {
    return Math.max(0, total - calcAbonado());
  }

  function renderPagosTable(): string {
    if (draftPagos.length === 0) {
      return `
        <div class="ot-empty-state">
          <div class="ot-empty-state__icon">${renderIcon("clipboardList", { size: 22 })}</div>
          <p class="ot-empty-state__title">Sin abonos registrados</p>
          <p class="ot-empty-state__hint">Añade los pagos realizados por el cliente para actualizar el saldo pendiente y reflejarlo en la OT.</p>
          <button type="button" class="btn btn--primary btn--sm" data-action="add-pago">
            ${renderIcon("add", { size: 14 })} Agregar abono
          </button>
        </div>
      `;
    }

    return `
      <div class="ot-abonos">
        ${draftPagos.map((p, idx) => `
          <article class="ot-abono" data-pago-id="${p.id}" title="Clic derecho para más opciones (adjuntar comprobante, eliminar...)">
            <div class="ot-abono__head">
              <span class="ot-abono__num">Abono ${idx + 1}</span>
              <div class="ot-abono__amount">
                <span class="ot-abono__currency" aria-hidden="true">$</span>
                <input type="text" inputmode="${moneda === "USD" ? "decimal" : "numeric"}" class="ot-input ot-input--monto" data-pago-field="monto" placeholder="${moneda === "USD" ? "US$ 0.00" : "0"}" value="${p.monto ? (moneda === "USD" ? new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(p.monto)) : Number(p.monto).toLocaleString("es-CL")) : ""}" aria-label="Monto del abono ${idx + 1}" />
              </div>
              <div class="ot-abono__tools">
                ${p.comprobanteData ? `
                  <button type="button" class="ot-abono__comp" data-action="view-comprobante" data-idx="${idx}" title="${escapeAttr(p.comprobanteNombre ?? 'Comprobante')} (Clic para ver · Clic derecho para opciones)">
                    ${renderIcon("fileText", { size: 12 })} <span>${escapeHtml(p.comprobanteNombre ?? "Comprobante")}</span>
                  </button>
                ` : ""}
                <button type="button" class="ot-delete-btn" data-action="remove-pago" data-idx="${idx}" title="Eliminar abono" aria-label="Eliminar abono">
                  ${renderIcon("close", { size: 14 })}
                </button>
              </div>
            </div>
            <div class="ot-abono__grid">
              <label class="ot-route__field">
                <span class="ot-route__label">Fecha</span>
                <input type="text" class="ot-input fica-date-input" data-pago-field="fecha" data-datepicker value="${escapeAttr(formatIsoDate(p.fecha) || p.fecha)}" placeholder="DD-MM-AAAA" readonly />
              </label>
              <label class="ot-route__field">
                <span class="ot-route__label">Forma de pago</span>
                <select class="ot-select" data-pago-field="formaPago">
                  ${FORMAS_PAGO.map(fp => `<option value="${fp}" ${p.formaPago === fp ? "selected" : ""}>${fp}</option>`).join("")}
                </select>
              </label>
              <label class="ot-route__field">
                <span class="ot-route__label">Banco empresa</span>
                <select class="ot-select" data-pago-field="bancoEmpresa">
                  ${BANCOS_EMPRESA.map(be => `<option value="${be}" ${p.bancoEmpresa === be ? "selected" : ""}>${be}</option>`).join("")}
                </select>
              </label>
              <label class="ot-route__field ot-route__field--full" data-banco-otro-wrap ${p.bancoEmpresa === "Otro" ? "" : "hidden"}>
                <span class="ot-route__label">Nombre del banco</span>
                <input type="text" class="ot-input" data-pago-field="bancoEmpresaOtro" placeholder="Ej. Banco BCI" value="${escapeAttr(p.bancoEmpresaOtro ?? "")}" />
              </label>
              <label class="ot-route__field ot-route__field--full">
                <span class="ot-route__label">Observación / N° operación</span>
                <input type="text" class="ot-input" data-pago-field="observacion" placeholder="Ej: Transferencia N° 48921" value="${escapeAttr(p.observacion)}" />
              </label>
            </div>
          </article>
        `).join("")}
      </div>
      <div class="ot-abonos__add">
        <button type="button" class="btn btn--primary btn--sm" data-action="add-pago">
          ${renderIcon("add", { size: 14 })} Agregar abono
        </button>
      </div>
    `;
  }

  function updateMetricsUI(): void {
    const totalAbonado = calcAbonado();
    const saldoPendiente = calcPendiente();
    const saldoFavor = Math.max(0, totalAbonado - total);
    const pct = total > 0 ? Math.min(100, Math.round((totalAbonado / total) * 100)) : 0;

    const valAbonado = route.querySelector<HTMLElement>("[data-val-abonado]");
    if (valAbonado) valAbonado.textContent = fmt(totalAbonado);

    const badgeAbonado = route.querySelector<HTMLElement>("[data-badge-abonado]");
    if (badgeAbonado) badgeAbonado.textContent = `${pct}%`;

    const valPendiente = route.querySelector<HTMLElement>("[data-val-pendiente]");
    if (valPendiente) {
      valPendiente.textContent = fmt(saldoFavor > 0 ? saldoFavor : saldoPendiente);
      valPendiente.style.color = saldoPendiente > 0
        ? "#fbbf24"
        : saldoFavor > 0
          ? "#34d399"
          : "var(--text-primary)";
    }

    const badgePendiente = route.querySelector<HTMLElement>("[data-badge-pendiente]");
    if (badgePendiente) {
      badgePendiente.textContent = saldoFavor > 0
        ? "A favor"
        : saldoPendiente > 0
          ? "Por cobrar"
          : total > 0 ? "Pagado" : "";
    }

    const subPendiente = route.querySelector<HTMLElement>("[data-sub-pendiente]");
    if (subPendiente) {
      subPendiente.textContent = saldoFavor > 0
        ? "Pagado por sobre el total"
        : saldoPendiente > 0
          ? "Pendiente de pago"
          : total > 0 ? "Totalmente cubierto" : "Agrega productos";
    }

    const cardPendiente = route.querySelector<HTMLElement>("[data-card-pendiente]");
    if (cardPendiente) {
      cardPendiente.className = `ot-route__sum ${saldoPendiente > 0 ? "ot-route__sum--pendiente" : "ot-route__sum--pagado"}`;
    }

    const progressFill = route.querySelector<HTMLElement>("[data-progress-fill]");
    if (progressFill) {
      progressFill.style.width = `${pct}%`;
    }

    const pagosCount = route.querySelector<HTMLElement>("[data-pagos-count]");
    if (pagosCount) {
      pagosCount.textContent = draftPagos.length === 1 ? "1 abono" : `${draftPagos.length} abonos`;
    }
  }

  function addPago(): void {
    const pendiente = calcPendiente();
    const refPago = draftPagos.length > 0 ? draftPagos[0] : null;
    const defaultForma = refPago?.formaPago || "Transferencia";
    const defaultBanco = refPago?.bancoEmpresa || "Banco de Chile";

    draftPagos.push({
      id: generateId(),
      fecha: new Date().toISOString().slice(0, 10),
      monto: pendiente > 0 ? pendiente : 0,
      formaPago: defaultForma,
      bancoEmpresa: defaultBanco,
      observacion: "",
    });
    refreshPagosTableOnly();
  }

  function removePago(idx: number): void {
    if (!isNaN(idx) && idx >= 0 && idx < draftPagos.length) {
      draftPagos.splice(idx, 1);
      refreshPagosTableOnly();
    }
  }

  let isGeneratingLivePdf = false;
  let hasPendingLiveUpdate = false;

  async function generateLivePreview(): Promise<void> {
    if (isGeneratingLivePdf) {
      hasPendingLiveUpdate = true;
      return;
    }
    isGeneratingLivePdf = true;

    if (!route.isConnected) { isGeneratingLivePdf = false; return; }

    try {
      const payload = readAllFormValues();
      const previewItem: SolicitudRemota = {
        ...item,
        ...payload,
      };

      const pdf = await generarOtPdf(previewItem, moneda);

      if (!route.isConnected) return;
      const host = route.querySelector<HTMLElement>("[data-pdf-preview]");
      if (host) {
        if (previewViewer) await previewViewer.update(pdf);
        else previewViewer = mountPdfViewer(host, pdf);
      }
    } catch (err) {
      console.error("Error al generar vista previa en vivo de OT:", err);
    } finally {
      isGeneratingLivePdf = false;
      if (hasPendingLiveUpdate && route.isConnected) {
        hasPendingLiveUpdate = false;
        void generateLivePreview();
      }
    }
  }

  function scheduleLivePdfUpdate(delayMs = 400): void {
    if (previewDebounceTimer) clearTimeout(previewDebounceTimer);
    previewDebounceTimer = setTimeout(() => {
      void generateLivePreview();
    }, delayMs);
  }

  function refreshPagosTableOnly(): void {
    const container = route.querySelector<HTMLElement>("[data-pagos-container]");
    if (container) {
      container.innerHTML = renderPagosTable();
    }
    updateMetricsUI();
    scheduleLivePdfUpdate(80);
  }

  function syncProductos(): void {
    item.products = [...seleccionProductos.values()].map((p) => ({
      id: p.productId,
      productId: p.productId,
      name: p.name,
      quantity: p.quantity,
      unitPrice: p.unitPrice,
      ...(p.unitPriceClp !== undefined ? { unitPriceClp: p.unitPriceClp } : {}),
      ...(p.precioManual ? { precioManual: true } : {}),
      price: p.unitPrice,
      total: roundMoney(p.unitPrice * p.quantity, moneda),
      ...(p.selectedColorId ? { selectedColorId: p.selectedColorId } : {}),
      ...(p.selectedColor ? { selectedColor: p.selectedColor } : {}),
    }));
    // Mismo cálculo que el PDF y el servidor (en USD suma el IVA).
    total = computeDocumentTotals([...seleccionProductos.values()], moneda, aplicaIva).total;
    item.total = total;

    const totalEl = route.querySelector<HTMLElement>("[data-val-total]");
    if (totalEl) totalEl.textContent = fmt(total);
    const countEl = route.querySelector<HTMLElement>("[data-productos-count]");
    if (countEl) {
      countEl.textContent = seleccionProductos.size === 1
        ? "1 producto"
        : `${seleccionProductos.size} productos`;
    }

    updateMetricsUI();
    markDirty();
    scheduleLivePdfUpdate(80);
  }

  /** Recalcula precios desde el equivalente CLP; conserva los ajustados a mano si se pide. */
  function recalcularPreciosMoneda(preservarManuales: boolean): void {
    for (const p of seleccionProductos.values()) {
      if (preservarManuales && p.precioManual) continue;
      const clp = p.unitPriceClp ?? p.unitPrice;
      p.unitPrice =
        moneda === "USD"
          ? priceInMoneda(clp, "USD", tipoCambio)
          : roundMoney(clp, "CLP");
      p.precioManual = false;
    }
  }

  function refrescarMonedaUI(): void {
    const rateWrap = route.querySelector<HTMLElement>("[data-tipo-cambio-wrap]");
    if (rateWrap) rateWrap.hidden = moneda !== "USD";
    const ivaWrap = route.querySelector<HTMLElement>("[data-iva-wrap]");
    if (ivaWrap) ivaWrap.hidden = moneda !== "USD";

    const rateInput = route.querySelector<HTMLInputElement>("#ot-tipo-cambio");
    if (rateInput) rateInput.value = tipoCambio ? String(tipoCambio) : "";
    const rateHint = route.querySelector<HTMLElement>("[data-tipo-cambio-hint]");
    if (rateHint) {
      rateHint.textContent = tipoCambio
        ? formatTipoCambio(tipoCambio)
        : "Ingresa el tipo de cambio para convertir los precios.";
    }
  }

  function productCardHtml(product: ProductoCatalogo): string {
      const id = escapeHtml(product.id);
      const name = escapeHtml(product.name ?? product.modelo ?? "Sin nombre");
      const current = seleccionProductos.get(product.id);
      const selected = Boolean(current);
      const quantity = current?.quantity ?? 0;
      const price = current
        ? current.unitPrice
        : priceInMoneda(getPrecioVariacion(product, null), moneda, tipoCambio);
      const categoria = String(product.categoria ?? product.category ?? "").trim();
      const catalogoNombre = String(product.catalog ?? product.catalogo ?? "").trim();
      const colores = getProductColors(product);
      const colorId = current?.selectedColorId ?? DEFAULT_PRODUCT_COLOR_ID;
      const colorLabel = getProductColorLabel(colorId) ?? current?.selectedColor ?? "Color";
      const tags = [
        categoria ? `<span class="card-tag card-tag--category">${escapeHtml(categoria)}</span>` : "",
        catalogoNombre ? `<span class="card-tag card-tag--serie">${escapeHtml(catalogoNombre)}</span>` : "",
      ].filter(Boolean);
      const meta = tags.length > 0 ? `<div class="card-list__meta">${tags.join("")}</div>` : "";

      if (!selected) {
        return `
          <li class="card-list__item card-list__item--tap" data-producto-id="${id}">
            <button type="button" class="card-list__btn" data-producto-toggle="${id}" aria-label="Seleccionar ${name}">
              <div class="card-list__top">
                <div class="card-list__title">${name}</div>
                <span class="card-list__add" aria-hidden="true">${renderIcon("add", { size: 14 })}</span>
              </div>
              ${meta}
              <div class="card-list__price">${fmt(price)}</div>
            </button>
          </li>`;
      }

      return `
        <li class="card-list__item card-list__item--selected" data-producto-id="${id}">
          <button type="button" class="card-list__btn card-list__btn--static" data-producto-toggle="${id}" aria-label="Deseleccionar ${name}">
            <div class="card-list__top">
              <div class="card-list__title">${name}</div>
              <span class="card-list__add card-list__add--remove" aria-hidden="true">${renderIcon("add", { size: 14 })}</span>
            </div>
            ${meta}
            <div class="card-list__price">${fmt(price)}</div>
          </button>
          <div class="card-list__expand">
            <div class="qty-stepper">
              <button type="button" class="qty-stepper__btn" data-producto-dec="${id}" aria-label="Disminuir cantidad">−</button>
              <span class="qty-stepper__value" data-qty-value>${quantity}</span>
              <button type="button" class="qty-stepper__btn" data-producto-inc="${id}" aria-label="Aumentar cantidad">+</button>
              <span class="qty-stepper__total" data-qty-total>${fmt(price * quantity)}</span>
            </div>
            ${moneda === "USD" ? `
              <div style="display: flex; align-items: center; gap: 8px; margin-top: 8px; flex-wrap: wrap;">
                <label class="ot-route__label" for="ot-precio-${id}" style="margin: 0;">Precio unitario USD</label>
                <input id="ot-precio-${id}" class="form-input" style="max-width: 140px;" type="text" inputmode="decimal" value="${formatUsdInput(price)}" data-producto-precio="${id}" aria-label="Precio unitario en USD de ${name}" />
                ${current?.precioManual ? `<button type="button" class="btn-text" data-producto-precio-reset="${id}" style="font-size: 0.78rem;">Usar conversión</button>` : ""}
              </div>` : ""}
            <div class="color-picker">
              <div class="color-picker__dots" role="radiogroup" aria-label="Color de ${name}">
                ${colores.map((color) => {
                  const active = color.id === colorId;
                  return `
                    <button type="button" role="radio" aria-checked="${active}" aria-label="Color ${escapeHtml(color.name)}"
                      class="color-picker__dot${active ? " color-picker__dot--active" : ""}"
                      style="background-color: ${escapeHtml(color.hex)}"
                      data-producto-color="${id}" data-color-id="${escapeHtml(color.id)}"></button>`;
                }).join("")}
                <button type="button" role="radio" aria-checked="${isSinColor(colorId)}"
                  aria-label="Sin color" title="Sin color"
                  class="color-picker__dot${isSinColor(colorId) ? " color-picker__dot--active" : ""}"
                  style="background: linear-gradient(135deg, #e8e8e8 46%, #9ca3af 46%, #9ca3af 54%, #e8e8e8 54%)"
                  data-producto-color="${id}" data-color-id="${SIN_COLOR_ID}"></button>
              </div>
              <span class="color-picker__label">${escapeHtml(colorLabel)}</span>
            </div>
          </div>
        </li>`;
  }

  function productCardElement(product: ProductoCatalogo): HTMLElement | null {
    const wrapper = document.createElement("template");
    wrapper.innerHTML = productCardHtml(product).trim();
    return wrapper.content.firstElementChild as HTMLElement | null;
  }

  function renderProductos(): void {
    const list = route.querySelector<HTMLElement>("[data-productos-list]");
    if (!list) return;

    if (catalogoCargando) {
      list.innerHTML = `<div class="ot-productos__empty">Cargando productos…</div>`;
      return;
    }
    if (!catalogo) {
      list.innerHTML = `<div class="ot-productos__empty">No se pudieron cargar los productos.</div>`;
      return;
    }

    const term = normalizeText(productosQuery.trim());
    const filtered = catalogo.filter((product) => {
      if (!term) return true;
      return normalizeText(
        `${product.name ?? ""} ${product.modelo ?? ""} ${product.catalog ?? product.catalogo ?? ""} ${product.category ?? product.categoria ?? ""}`,
      ).includes(term);
    });

    if (filtered.length === 0) {
      list.innerHTML = `<div class="ot-productos__empty">Sin productos que coincidan.</div>`;
      return;
    }



    list.innerHTML = `<ul class="card-list">${filtered.map(productCardHtml).join("")}</ul>`;
  }

  function updateCardQty(id: string, list: HTMLElement): void {
    const current = seleccionProductos.get(id);
    if (!current) return;
    const li = list.querySelector<HTMLElement>(`[data-producto-id="${CSS.escape(id)}"]`);
    const qtyEl = li?.querySelector<HTMLElement>("[data-qty-value]");
    const totalEl = li?.querySelector<HTMLElement>("[data-qty-total]");
    if (qtyEl) {
      qtyEl.textContent = String(current.quantity);
      animate(qtyEl, { scale: [1.2, 1] }, { duration: 0.18, ease: [0.16, 1, 0.3, 1] });
    }
    if (totalEl) totalEl.textContent = fmt(current.unitPrice * current.quantity);
  }

  function quitarProducto(id: string, list: HTMLElement): void {
    const li = list.querySelector<HTMLElement>(`[data-producto-id="${CSS.escape(id)}"]`);
    const expand = li?.querySelector<HTMLElement>(".card-list__expand");
    const finalizar = (): void => {
      seleccionProductos.delete(id);
      const product = catalogo?.find((entry) => entry.id === id);
      const currentLi = list.querySelector<HTMLElement>(`[data-producto-id="${CSS.escape(id)}"]`);
      const next = product ? productCardElement(product) : null;
      if (currentLi && next) currentLi.replaceWith(next);
      else renderProductos();
      syncProductos();
    };
    if (expand) {
      animate(
        expand,
        { height: [expand.offsetHeight, 0], opacity: [1, 0] },
        { duration: 0.2, ease: [0.4, 0, 0.2, 1] },
      );
      window.setTimeout(finalizar, 210);
    } else {
      finalizar();
    }
  }

  const totalAbonado = calcAbonado();
  const saldoPendiente = calcPendiente();
  const saldoFavor = Math.max(0, totalAbonado - total);
  const pct = total > 0 ? Math.min(100, Math.round((totalAbonado / total) * 100)) : 0;
  const folio = esCreacion ? "Nueva" : String(item.folioOt ?? item.folio ?? item.id ?? "OT");
  const clienteNombreInput = String(item.clientName ?? "");
  const cliente = clienteNombreInput.trim() || (esCreacion ? "Nueva orden de trabajo" : "Cliente");
  const clienteTelefono = String(item.clientPhone ?? "");
  const clienteEmail = String(item.clientEmail ?? "");
  const clienteRut = String(item.clientRut ?? "");
  const clienteDireccion = String(item.clientAddress ?? item.clientComuna ?? "");
  const clienteTipo = item.clienteTipo === "empresa" ? "empresa" : "persona";
  const estadoActual = typeof item.estado === "string" && item.estado.trim() ? item.estado : "aprobada_ot";
  const estadoLabel = ESTADO_LABELS[estadoActual] ?? estadoActual;

  // Renderiza la subruta de edición a pantalla completa (dentro del contenido)
  route.innerHTML = `
    <header class="ot-route__topbar">
      <button type="button" class="ot-route__back" data-action="back" title="Volver a Órdenes de Trabajo">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>
        <span>Órdenes de Trabajo</span>
      </button>
      <div class="ot-route__breadcrumb">
        ${renderIcon("clipboardList", { size: 14 })}
        <span>OT</span>
        <span class="ot-route__breadcrumb-sep" aria-hidden="true">/</span>
        <strong title="${escapeHtml(folio)}">${escapeHtml(folio)}</strong>
      </div>
      <div class="ot-route__topbar-actions">
        <span class="ot-route__dirty" data-dirty hidden title="Cambios sin guardar" aria-label="Cambios sin guardar"></span>
        ${!esCreacion ? `<button type="button" class="btn btn--secondary btn--sm" data-action="switch-to-cotizacion" title="Ir a editar la cotización (productos y datos del cliente)">
          ${renderIcon("clipboard", { size: 14 })} Editar cotización
        </button>` : ""}
        <button type="button" class="app-close-btn" data-action="cancel" title="Cerrar" aria-label="Cerrar editor de orden de trabajo">
          ${renderIcon("x", { size: 18 })}
        </button>
      </div>
    </header>

    <div class="ot-route__hero">
      <div class="ot-route__identity">
        <div class="ot-route__avatar" aria-hidden="true">${renderIcon("gear", { size: 18 })}</div>
        <div class="ot-route__identity-text">
          <span class="ot-route__eyebrow">${esCreacion ? "Nueva orden de trabajo" : "Editar orden de trabajo"}</span>
          <div class="ot-route__title-row">
            <h1 class="ot-route__client" title="${escapeHtml(cliente)}">${escapeHtml(cliente)}</h1>
            <div class="ot-route__numero-cotizacion">
              <div class="quote-number quote-number--row">
                <span class="quote-number__mode-label">${numeroManual ? "Manual" : "Automático"}</span>
                <strong class="quote-number__preview" ${numeroManual ? "hidden" : ""}>${escapeHtml(numeroOt.trim() || folio)}</strong>
                <input id="ot-num-orden" class="form-input" type="text" inputmode="numeric" maxlength="14" value="${escapeAttr(numeroOt)}" placeholder="Ej. OT 01286" aria-label="Número de orden de trabajo manual" ${numeroManual ? "" : "hidden"} />
                <label class="quote-number-switch" title="Actívalo para modificar el número manualmente.">
                  <input type="checkbox" id="ot-num-manual" ${numeroManual ? "checked" : ""} aria-label="Modificar número de orden de trabajo" />
                </label>
              </div>
            </div>
          </div>
          <div class="ot-route__meta">
            <span class="ot-route__meta-chip">${escapeHtml(estadoLabel)}</span>
          </div>
        </div>
      </div>

      <div class="ot-route__summary">
        <div class="ot-route__sum">
          <span class="ot-route__sum-label">Total OT</span>
          <span class="ot-route__sum-val" data-val-total>${fmt(total)}</span>
          ${moneda === "USD" && aplicaIva ? `<span class="ot-route__sum-sub">IVA 21% incluido</span>` : ""}
        </div>
        <div class="ot-route__sum ot-route__sum--abonado">
          <span class="ot-route__sum-label">Abonado <em class="ot-route__sum-badge" data-badge-abonado>${pct}%</em></span>
          <span class="ot-route__sum-val" data-val-abonado>${fmt(totalAbonado)}</span>
        </div>
        <div class="ot-route__sum ${saldoPendiente > 0 ? "ot-route__sum--pendiente" : "ot-route__sum--pagado"}" data-card-pendiente>
          <span class="ot-route__sum-label">${saldoFavor > 0 ? "Saldo a favor" : "Pendiente"} <em class="ot-route__sum-badge" data-badge-pendiente>${saldoFavor > 0 ? "A favor" : saldoPendiente > 0 ? "Por cobrar" : total > 0 ? "Pagado" : ""}</em></span>
          <span class="ot-route__sum-val" data-val-pendiente>${fmt(saldoFavor > 0 ? saldoFavor : saldoPendiente)}</span>
          <span class="ot-route__sum-sub" data-sub-pendiente>${saldoFavor > 0 ? "Pagado por sobre el total" : saldoPendiente > 0 ? "Pendiente de pago" : total > 0 ? "Totalmente cubierto" : "Agrega productos"}</span>
        </div>
      </div>
    </div>

    <div class="ot-route__progress-wrap">
      <div class="ot-route__progress" role="progressbar" aria-label="Avance de pago" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100">
        <div class="ot-route__progress-fill" data-progress-fill style="width: ${pct}%;"></div>
      </div>
    </div>

    ${item.necesitaModificacion ? `
      <div class="ot-route__alert">
        <div class="ot-route__alert-text">
          <strong>${renderIcon("alertCircle", { size: 15 })} Modificación solicitada desde Móvil / Terreno</strong>
          ${item.motivoModificacion ? `<span>${escapeHtml(item.motivoModificacion)}</span>` : ""}
        </div>
        <label class="ot-route__alert-check">
          <input type="checkbox" id="ot-resolver-mod-checkbox" checked />
          Marcar como atendida al guardar
        </label>
      </div>
    ` : ""}

    <div class="ot-route__body">
      <div class="ot-route__main">
      <nav class="ot-route__section-nav" role="tablist" aria-label="Secciones de la orden">
        <button type="button" role="tab" aria-selected="true" class="is-active" data-ot-section="0">${renderIcon("users", { size: 17 })}<span>Datos</span></button>
        <button type="button" role="tab" aria-selected="false" data-ot-section="1">${renderIcon("box", { size: 17 })}<span>Productos</span></button>
        <button type="button" role="tab" aria-selected="false" data-ot-section="2">${renderIcon("dollarSign", { size: 17 })}<span>Pagos</span></button>
        <button type="button" role="tab" aria-selected="false" data-ot-section="3">${renderIcon("mapPoint", { size: 17 })}<span>Entrega</span></button>
        <button type="button" role="tab" aria-selected="false" data-ot-section="4">${renderIcon("gear", { size: 17 })}<span>Equipo</span></button>
      </nav>
      <div class="ot-route__form" data-form-scroll>
        <section class="ot-route__card is-active">
          <header class="ot-route__card-head">
            <div class="ot-route__card-title">${renderIcon("users", { size: 16 })} <span>Datos del cliente</span></div>
          </header>
          <div class="ot-route__card-body">
            <div class="ot-route__grid">
              <div class="ot-route__field">
                <label class="ot-route__label" for="ot-cliente-tipo">Tipo de cliente</label>
                <select id="ot-cliente-tipo" class="form-input" data-cliente-field="tipo">
                  <option value="persona" ${clienteTipo === "persona" ? "selected" : ""}>Particular</option>
                  <option value="empresa" ${clienteTipo === "empresa" ? "selected" : ""}>Empresa</option>
                </select>
              </div>
              <div class="ot-route__field">
                <label class="ot-route__label" for="ot-cliente-nombre">Nombre o razón social *</label>
                <input id="ot-cliente-nombre" class="form-input" type="text" placeholder="Ej. Juan Pérez" value="${escapeAttr(clienteNombreInput)}" data-cliente-field="name" />
              </div>
              <div class="ot-route__field">
                <label class="ot-route__label" for="ot-cliente-telefono">Teléfono</label>
                <input id="ot-cliente-telefono" class="form-input" type="tel" placeholder="+56 9 1234 5678" value="${escapeAttr(clienteTelefono)}" data-cliente-field="phone" />
              </div>
              <div class="ot-route__field">
                <label class="ot-route__label" for="ot-cliente-email">E-mail</label>
                <input id="ot-cliente-email" class="form-input" type="email" placeholder="cliente@correo.cl" value="${escapeAttr(clienteEmail)}" data-cliente-field="email" />
              </div>
              <div class="ot-route__field">
                <label class="ot-route__label" for="ot-fecha-emision">Fecha de emisión</label>
                <input id="ot-fecha-emision" class="form-input fica-date-input" type="text" data-datepicker value="${escapeAttr(formatIsoDate(fechaEmision))}" placeholder="DD-MM-AAAA" readonly />
              </div>
              <div class="ot-route__field">
                <label class="ot-route__label" for="ot-cliente-rut">RUT</label>
                <input id="ot-cliente-rut" class="form-input" type="text" placeholder="Ej. 22.290.554-0" value="${escapeAttr(clienteRut)}" data-cliente-field="rut" />
              </div>
              <div class="ot-route__field ot-route__field--full">
                <label class="ot-route__label" for="ot-cliente-direccion">Dirección (opcional)</label>
                <input id="ot-cliente-direccion" class="form-input" type="text" placeholder="Calle, número, comuna, región" value="${escapeAttr(clienteDireccion)}" data-cliente-field="address" />
              </div>
            </div>
            <div class="ot-route__field" style="margin-top: 14px;">
              <label class="ot-route__label" for="ot-observaciones">Observaciones generales de la OT <span class="ot-route__hint">Aparecen en el recuadro de entrega y compromiso del PDF</span></label>
              <textarea id="ot-observaciones" class="form-input" rows="5" placeholder="Observaciones técnicas, compromisos de entrega o notas de producción" style="resize: vertical; min-height: 110px;">${escapeAttr(message)}</textarea>
            </div>
            ${esCreacion ? `
              <div class="ot-datos-actions">
                <button type="button" class="btn btn--primary" data-action="datos-next">Siguiente →</button>
              </div>` : ""}
          </div>
        </section>

        <section class="ot-route__card ot-route__card--productos">
          <header class="ot-route__card-head">
            <div class="ot-route__card-title">${renderIcon("box", { size: 16 })} <span>Productos</span> <span class="ot-route__card-count" data-productos-count>${seleccionProductos.size === 1 ? "1 producto" : `${seleccionProductos.size} productos`}</span></div>
          </header>
          <div class="ot-route__card-body">
            <div class="search-field">
              <span class="search-field__icon" aria-hidden="true">${renderIcon("search", { size: 16 })}</span>
              <input class="search-input" type="search" data-productos-search placeholder="Buscar productos…" aria-label="Buscar productos para la OT" />
            </div>
            <div class="ot-productos" data-productos-list></div>
          </div>
        </section>

        <section class="ot-route__card">
          <header class="ot-route__card-head">
            <div class="ot-route__card-title">${renderIcon("clipboardList", { size: 16 })} <span>Pagos y saldos</span> <span class="ot-route__card-count" data-pagos-count>${draftPagos.length === 1 ? "1 abono" : `${draftPagos.length} abonos`}</span></div>
          </header>
          <div class="ot-route__card-body">
            <div class="ot-route__field">
              <label class="ot-route__label" for="ot-num-factura">N° de factura / boleta <span class="ot-route__hint">Opcional · aparece en el PDF</span></label>
              <input id="ot-num-factura" class="form-input" type="text" placeholder="Ej: FAC-10492" value="${escapeAttr(numeroFactura)}" />
            </div>
            <div data-pagos-container>
              ${renderPagosTable()}
            </div>
          </div>
        </section>

        <section class="ot-route__card">
          <header class="ot-route__card-head">
            <div class="ot-route__card-title">${renderIcon("box", { size: 16 })} <span>Entrega y despacho</span></div>
          </header>
          <div class="ot-route__card-body">
            <div class="ot-route__grid">
              <div class="ot-route__field">
                <label class="ot-route__label" for="ot-fecha-entrega">Fecha de entrega comprometida</label>
                <input id="ot-fecha-entrega" class="form-input fica-date-input" type="text" data-datepicker value="${escapeAttr(formatIsoDate(fechaEntrega) || fechaEntrega)}" placeholder="DD-MM-AAAA" readonly />
              </div>
              <div class="ot-route__field">
                <label class="ot-route__label" for="ot-fecha-despacho">Fecha de despacho (gestión)</label>
                <input id="ot-fecha-despacho" class="form-input fica-date-input" type="text" data-datepicker value="${escapeAttr(formatIsoDate(fechaDespacho) || fechaDespacho)}" placeholder="DD-MM-AAAA" readonly />
              </div>
              <div class="ot-route__field">
                <label class="ot-route__label" for="ot-forma-entrega">Forma de entrega / transporte</label>
                <select id="ot-forma-entrega" class="form-input">
                  ${FORMAS_ENTREGA.map(fe => `<option value="${fe}" ${formaEntrega === fe ? "selected" : ""}>${fe}</option>`).join("")}
                </select>
              </div>
              <div class="ot-route__field">
                <label class="ot-route__label" for="ot-valor-despacho">Valor del despacho</label>
                <input id="ot-valor-despacho" class="form-input" type="text" placeholder="Ej: Incluido / Por pagar / $ 25.000" value="${escapeAttr(formatMoneyInput(valorDespacho, moneda))}" />
              </div>
              <div class="ot-route__field ot-route__field--full">
                <label class="ot-route__label" for="ot-direccion-despacho">Dirección de despacho</label>
                <input id="ot-direccion-despacho" class="form-input" type="text" placeholder="Calle, número, depto · Comuna / Ciudad de entrega" value="${escapeAttr(direccionDespacho)}" />
              </div>
              <div class="ot-route__field ot-route__field--full">
                <label class="ot-route__label" for="ot-contacto-despacho">Contacto de recepción</label>
                <input id="ot-contacto-despacho" class="form-input" type="text" placeholder="Nombre / Teléfono de quien recibe" value="${escapeAttr(contactoDespacho)}" />
              </div>
            </div>
          </div>
        </section>

        <section class="ot-route__card">
          <header class="ot-route__card-head">
            <div class="ot-route__card-title">${renderIcon("gear", { size: 16 })} <span>Equipo y garantía</span></div>
          </header>
          <div class="ot-route__card-body">
            <div class="ot-route__grid">
              <div class="ot-route__field">
                <label class="ot-route__label" for="ot-numero-serie">N° de serie del equipo</label>
                <input id="ot-numero-serie" class="form-input" type="text" placeholder="Ej: TF-2026-088" value="${escapeAttr(numeroSerie)}" />
              </div>
              <div class="ot-route__field">
                <label class="ot-route__label" for="ot-garantia">Garantía</label>
                <select id="ot-garantia" class="form-input">
                  ${GARANTIAS.map(g => `<option value="${g}" ${garantia.toUpperCase() === g ? "selected" : ""}>${g}</option>`).join("")}
                </select>
              </div>
              <div class="ot-route__field ot-route__field--full">
                <label class="ot-route__label" for="ot-actividad">Actividad / giro del cliente</label>
                <input id="ot-actividad" class="form-input" type="text" placeholder="Ej: Tostaduría / Cafetería" value="${escapeAttr(actividad)}" />
              </div>
            </div>
          </div>
        </section>

      </div>

      <footer class="ot-route__footer">
        <div class="ot-route__footer-actions">
          <button type="button" class="btn btn--secondary" data-action="cancel">Cancelar</button>
          <button type="button" class="btn btn--primary" data-action="save">
            ${renderIcon("check", { size: 16 })} Guardar OT
          </button>
        </div>
      </footer>
      </div>

      <aside class="ot-route__preview">
        <div class="ot-route__custom-pdf" data-pdf-preview></div>
      </aside>
    </div>
  `;

  const sectionButtons = Array.from(route.querySelectorAll<HTMLButtonElement>("[data-ot-section]"));
  const sectionCards = Array.from(route.querySelectorAll<HTMLElement>(".ot-route__card"));
  const sectionNav = route.querySelector<HTMLElement>(".ot-route__section-nav");
  const sectionSlider = sectionNav ? createTabSlider(sectionNav) : null;
  const formScroll = route.querySelector<HTMLElement>("[data-form-scroll]");
  const setActiveSection = (index: number): void => {
    sectionButtons.forEach((button, i) => {
      const active = i === index;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", String(active));
    });
    sectionCards.forEach((card, i) => {
      card.classList.toggle("is-active", i === index);
    });
    if (formScroll) formScroll.scrollTop = 0;
    sectionSlider?.sync();
  };
  setActiveSection(0);

  sectionButtons.forEach((button, index) => {
    button.addEventListener("click", () => {
      setActiveSection(index);
      sectionCards[index]?.querySelector<HTMLElement>("input, select, textarea, button")?.focus({ preventScroll: true });
    });
  });

  function validarDatosCliente(): boolean {
    route.querySelectorAll<HTMLElement>(".form-input.is-invalid").forEach((el) => {
      el.classList.remove("is-invalid");
    });

    const nombre = route.querySelector<HTMLInputElement>("#ot-cliente-nombre");
    const rut = route.querySelector<HTMLInputElement>("#ot-cliente-rut");
    const telefono = route.querySelector<HTMLInputElement>("#ot-cliente-telefono");
    const email = route.querySelector<HTMLInputElement>("#ot-cliente-email");

    const fallar = (
      input: HTMLInputElement | null,
      title: string,
      message: string,
    ): false => {
      setActiveSection(0);
      if (input) {
        input.classList.add("is-invalid");
        input.focus({ preventScroll: true });
      }
      showToast({ title, message, tone: "warning" });
      return false;
    };

    if (!String(nombre?.value ?? "").trim()) {
      return fallar(
        nombre,
        "Falta el nombre del cliente",
        "Completa el nombre o razón social para continuar.",
      );
    }

    if (!String(rut?.value ?? "").trim()) {
      return fallar(rut, "Falta el RUT", "Ingresa el RUT del cliente para continuar.");
    }

    if (!validateRut(rut?.value ?? "")) {
      return fallar(
        rut,
        "RUT inválido",
        "Revisa el RUT: el dígito verificador no coincide.",
      );
    }

    if (
      !String(telefono?.value ?? "").trim() &&
      !String(email?.value ?? "").trim()
    ) {
      return fallar(
        telefono,
        "Falta el contacto",
        "Ingresa el teléfono o el correo del cliente.",
      );
    }

    if (String(email?.value ?? "").trim() && !isValidEmail(email?.value ?? "")) {
      return fallar(
        email,
        "Correo inválido",
        "Revisa el correo del cliente (ejemplo: nombre@dominio.cl).",
      );
    }

    return true;
  }

  function markDirty(): void {
    dirty = true;
    const badge = route.querySelector<HTMLElement>("[data-dirty]");
    if (badge) badge.hidden = false;
  }

  function bindEvents(): void {
    route.querySelector("[data-action='datos-next']")?.addEventListener("click", () => {
      if (!validarDatosCliente()) return;
      setActiveSection(1);
    });

    // Actualización en vivo del PDF al escribir o cambiar valores (sin parpadeos)
    route.addEventListener("input", (e) => {
      const target = e.target as HTMLElement;
      if (target.matches("input, textarea, select")) {
        markDirty();
        scheduleLivePdfUpdate(400);
      }
    });

    route.addEventListener("change", (e) => {
      const target = e.target as HTMLElement;
      if (target.matches("input, textarea, select")) {
        markDirty();
        scheduleLivePdfUpdate(80);
      }
    });

    route.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-cliente-field]").forEach((input) => {
      const update = (): void => {
        input.classList.remove("is-invalid");
        const field = input.dataset.clienteField;
        const value = input.value;
        if (field === "name") {
          item.clientName = value;
          const heading = route.querySelector<HTMLElement>(".ot-route__client");
          if (heading) {
            heading.textContent = value.trim() || (esCreacion ? "Nueva orden de trabajo" : "Cliente");
          }
        } else if (field === "phone") {
          item.clientPhone = value;
        } else if (field === "email") {
          item.clientEmail = value;
        } else if (field === "rut") {
          const inputEl = input as HTMLInputElement;
          const caret = inputEl.selectionStart ?? inputEl.value.length;
          const charsBefore = countRutCharsBefore(inputEl.value, caret);
          const clean = cleanRut(inputEl.value);
          const formatted = clean.length >= 2 ? formatRut(clean) : clean;
          inputEl.value = formatted;
          item.clientRut = formatted;
          const next = caretAfterRutChars(formatted, charsBefore);
          inputEl.setSelectionRange(next, next);
          return;
        } else if (field === "address") {
          item.clientAddress = value;
        } else if (field === "tipo") {
          item.clienteTipo = value === "empresa" ? "empresa" : "persona";
        }
      };
      input.addEventListener("input", update);
      input.addEventListener("change", update);
    });

    route.querySelector<HTMLInputElement>("#ot-num-manual")?.addEventListener("change", (event) => {
      numeroManual = (event.currentTarget as HTMLInputElement).checked;
      const label = route.querySelector<HTMLElement>(".ot-route__numero-cotizacion .quote-number__mode-label");
      if (label) label.textContent = numeroManual ? "Manual" : "Automático";
      const preview = route.querySelector<HTMLElement>(".ot-route__numero-cotizacion .quote-number__preview");
      if (preview) preview.hidden = numeroManual;
      const input = route.querySelector<HTMLInputElement>("#ot-num-orden");
      if (input) {
        input.hidden = !numeroManual;
        if (numeroManual && !input.value) input.value = numeroOt;
        if (numeroManual) input.focus();
      }
    });

    route.querySelector<HTMLInputElement>("#ot-num-orden")?.addEventListener("input", (event) => {
      numeroOt = (event.currentTarget as HTMLInputElement).value;
    });

    route.querySelector<HTMLSelectElement>("#ot-moneda")?.addEventListener("change", (event) => {
      const select = event.currentTarget as HTMLSelectElement;
      const next = normalizeMoneda(select.value);
      if (next === moneda) return;

      if (draftPagos.length > 0) {
        select.value = moneda;
        showToast({
          title: "Moneda fijada por los abonos",
          message: "Elimina los abonos registrados para poder cambiar la moneda de la OT.",
          tone: "warning",
        });
        return;
      }

      moneda = next;
      if (moneda === "USD" && !tipoCambio) {
        tipoCambio = getLastTipoCambio();
      }

      recalcularPreciosMoneda(false);
      refrescarMonedaUI();
      renderProductos();
      syncProductos();
      markDirty();
      scheduleLivePdfUpdate(80);

      if (moneda === "USD" && !tipoCambio) {
        route.querySelector<HTMLInputElement>("#ot-tipo-cambio")?.focus();
        showToast({
          title: "Ingresa el tipo de cambio",
          message: "Completa el valor del dólar en CLP para convertir los precios.",
          tone: "warning",
        });
      }
    });

    route.querySelector<HTMLInputElement>("#ot-tipo-cambio")?.addEventListener("input", (event) => {
      const input = event.currentTarget as HTMLInputElement;
      tipoCambio = parseTipoCambio(input.value);
      const hint = route.querySelector<HTMLElement>("[data-tipo-cambio-hint]");
      if (hint) {
        hint.textContent = tipoCambio
          ? formatTipoCambio(tipoCambio)
          : "Ingresa el tipo de cambio para convertir los precios.";
      }
      if (moneda === "USD") {
        recalcularPreciosMoneda(true);
        renderProductos();
        syncProductos();
        markDirty();
        scheduleLivePdfUpdate(80);
      }
    });

    route.querySelector<HTMLSelectElement>("#ot-aplicar-iva")?.addEventListener("change", (event) => {
      aplicaIva = (event.currentTarget as HTMLSelectElement).value !== "0";
      syncProductos();
    });

    route.querySelector<HTMLInputElement>("[data-productos-search]")?.addEventListener("input", (event) => {
      productosQuery = (event.currentTarget as HTMLInputElement).value;
      renderProductos();
    });

    route.querySelector<HTMLElement>("[data-productos-list]")?.addEventListener("input", (event) => {
      const target = event.target as HTMLInputElement;
      const id = target.dataset.productoPrecio;
      if (!id) return;
      const current = seleccionProductos.get(id);
      if (!current) return;

      const parsed = parseNumber(target.value, NaN);
      if (Number.isFinite(parsed) && parsed >= 0) {
        current.unitPrice = roundMoney(parsed, "USD");
        current.precioManual = true;
        if (tipoCambio) {
          current.unitPriceClp = convertUsdToClp(current.unitPrice, tipoCambio);
        }
      }

      const list = event.currentTarget as HTMLElement;
      const card = target.closest<HTMLElement>(".card-list__item");
      const priceEl = card?.querySelector<HTMLElement>(".card-list__price");
      if (priceEl) priceEl.textContent = fmt(current.unitPrice);
      updateCardQty(id, list);
      syncProductos();
      markDirty();
    });

    route.querySelector<HTMLElement>("[data-productos-list]")?.addEventListener("click", (event) => {
      const target = event.target as HTMLElement;
      const list = event.currentTarget as HTMLElement;

      const resetPriceBtn = target.closest<HTMLButtonElement>("[data-producto-precio-reset]");
      if (resetPriceBtn) {
        const id = resetPriceBtn.dataset.productoPrecioReset;
        const current = id ? seleccionProductos.get(id) : undefined;
        if (id && current) {
          current.precioManual = false;
          current.unitPrice = priceInMoneda(
            current.unitPriceClp ?? current.unitPrice,
            "USD",
            tipoCambio,
          );
          const card = resetPriceBtn.closest<HTMLElement>(".card-list__item");
          const product = catalogo?.find(entry => entry.id === id);
          const next = product && productCardElement(product);
          if (card && next) card.replaceWith(next);
          else renderProductos();
          syncProductos();
          markDirty();
        }
        return;
      }

      const incBtn = target.closest<HTMLButtonElement>("[data-producto-inc]");
      const decBtn = target.closest<HTMLButtonElement>("[data-producto-dec]");
      if (incBtn || decBtn) {
        const id = incBtn?.dataset.productoInc ?? decBtn?.dataset.productoDec;
        if (!id) return;
        const current = seleccionProductos.get(id);
        if (!current) return;

        if (incBtn) {
          current.quantity += 1;
          updateCardQty(id, list);
          syncProductos();
        } else if (current.quantity > 1) {
          current.quantity -= 1;
          updateCardQty(id, list);
          syncProductos();
        } else {
          quitarProducto(id, list);
        }
        return;
      }

      const colorBtn = target.closest<HTMLButtonElement>("[data-producto-color]");
      if (colorBtn) {
        const id = colorBtn.dataset.productoColor;
        const colorId = colorBtn.dataset.colorId;
        const current = id ? seleccionProductos.get(id) : undefined;
        if (!id || !colorId || !current) return;
        current.selectedColorId = colorId;
        current.selectedColor = getProductColorLabel(colorId) ?? undefined;

        const card = colorBtn.closest<HTMLElement>(".card-list__item");
        card?.querySelectorAll<HTMLElement>("[data-producto-color]").forEach((btn) => {
          const active = btn === colorBtn;
          btn.classList.toggle("color-picker__dot--active", active);
          btn.setAttribute("aria-checked", String(active));
        });
        const label = card?.querySelector<HTMLElement>(".color-picker__label");
        if (label) label.textContent = current.selectedColor ?? "Color";
        syncProductos();
        return;
      }

      const toggle = target.closest<HTMLButtonElement>("[data-producto-toggle]");
      if (!toggle) return;
      const id = toggle.dataset.productoToggle;
      if (!id) return;

      if (seleccionProductos.has(id)) {
        quitarProducto(id, list);
        return;
      }

      const product = catalogo?.find((entry) => entry.id === id);
      if (!product) return;

      const clp = getPrecioVariacion(product, null);
      seleccionProductos.set(id, {
        productId: id,
        name: product.name ?? product.modelo ?? "Producto",
        unitPrice: moneda === "USD" ? priceInMoneda(clp, "USD", tipoCambio) : clp,
        unitPriceClp: clp,
        precioManual: false,
        quantity: 1,
        selectedColorId: DEFAULT_PRODUCT_COLOR_ID,
        selectedColor: getProductColorLabel(DEFAULT_PRODUCT_COLOR_ID) ?? undefined,
      });
      const currentLi = toggle.closest<HTMLElement>(".card-list__item");
      const next = productCardElement(product);
      if (currentLi && next) currentLi.replaceWith(next);
      else renderProductos();
      syncProductos();
    });

    // Cambiar a Editar Cotización guardando el borrador local sin perder cambios
    route.querySelector("[data-action='switch-to-cotizacion']")?.addEventListener("click", () => {
      const payload = readAllFormValues();
      saveLocalOtCustomization(item.id, payload);
      Object.assign(item, payload);
      closeOtEditorModal();
      openNuevaCotizacion(item);
    });

    // Delegación de eventos en el contenedor de abonos
    const pagosContainer = route.querySelector<HTMLElement>("[data-pagos-container]");
    if (pagosContainer) {
      pagosContainer.addEventListener("click", (e) => {
        const target = e.target as HTMLElement;
        const addBtn = target.closest<HTMLButtonElement>("[data-action='add-pago']");
        if (addBtn) {
          addPago();
          return;
        }

        const removeBtn = target.closest<HTMLButtonElement>("[data-action='remove-pago']");
        if (removeBtn) {
          const idx = Number(removeBtn.dataset.idx);
          removePago(idx);
          return;
        }

        const viewCompBtn = target.closest<HTMLElement>("[data-action='view-comprobante']");
        if (viewCompBtn) {
          const idx = Number(viewCompBtn.dataset.idx);
          const p = draftPagos[idx];
          if (p?.comprobanteData) {
            openComprobanteModal(p.comprobanteNombre ?? "Comprobante", p.comprobanteData);
          }
          return;
        }
      });

      // Menú contextual con clic derecho sobre los abonos
      pagosContainer.addEventListener("contextmenu", (e) => {
        const target = e.target as HTMLElement;
        const row = target.closest<HTMLElement>("[data-pago-id]");
        if (!row) return;

        e.preventDefault();
        e.stopPropagation();

        const id = row.dataset.pagoId;
        const idx = draftPagos.findIndex(p => p.id === id);
        if (idx < 0) return;
        const p = draftPagos[idx];

        const menuItems: ContextMenuItem[] = [];

        if (p.comprobanteData) {
          menuItems.push({
            label: "Ver comprobante",
            ...(p.comprobanteNombre ? { detail: p.comprobanteNombre } : {}),
            icon: "eye",
            onClick: () => {
              openComprobanteModal(p.comprobanteNombre ?? "Comprobante", p.comprobanteData!);
            },
          });
          menuItems.push({
            label: "Reemplazar comprobante…",
            icon: "folderOpen",
            onClick: () => {
              triggerFileInput(p, () => refreshPagosTableOnly());
            },
          });
          menuItems.push({
            label: "Quitar comprobante",
            icon: "close",
            danger: true,
            onClick: () => {
              delete p.comprobanteNombre;
              delete p.comprobanteData;
              refreshPagosTableOnly();
            },
          });
        } else {
          menuItems.push({
            label: "Adjuntar comprobante…",
            icon: "add",
            onClick: () => {
              triggerFileInput(p, () => refreshPagosTableOnly());
            },
          });
        }

        menuItems.push({ separator: true });
        menuItems.push({
          label: "Eliminar abono",
          icon: "trash",
          danger: true,
          onClick: () => {
            removePago(idx);
          },
        });

        openContextMenu({
          x: e.clientX,
          y: e.clientY,
          items: menuItems,
          header: { title: `Abono ${idx + 1}`, detail: fmt(Number(p.monto) || 0) },
          anchor: row,
        });
      });

      pagosContainer.addEventListener("input", (e) => {
        const target = e.target as HTMLInputElement;
        const field = target.dataset.pagoField;
        if (!field) return;

        const row = target.closest<HTMLElement>("[data-pago-id]");
        const id = row?.dataset.pagoId;
        const p = draftPagos.find(item => item.id === id);
        if (!p) return;

        if (field === "fecha") p.fecha = toIsoDate(target.value);
        if (field === "monto") {
          // En CLP se leen solo dígitos: el punto es de miles, nunca decimal.
          // Formatear en cada pulsación con parseNumber rompía los montos de
          // más de 4 dígitos (5.000 + 0 volvía a parsearse como 5).
          const parsed = moneda === "USD"
            ? parseNumber(target.value, 0)
            : Number(target.value.replace(/\D/g, ""));
          p.monto = roundMoney(parsed, moneda);
          if (moneda !== "USD") {
            const formateado = p.monto > 0 ? p.monto.toLocaleString("es-CL") : "";
            if (target.value !== formateado) {
              const cursor = target.selectionStart ?? target.value.length;
              const digitosAntes = target.value.slice(0, cursor).replace(/\D/g, "").length;
              target.value = formateado;
              let vistos = 0;
              let pos = formateado.length;
              for (let i = 0; i < formateado.length; i += 1) {
                if (/\d/.test(formateado[i])) {
                  vistos += 1;
                  if (vistos === digitosAntes) {
                    pos = i + 1;
                    break;
                  }
                }
              }
              target.setSelectionRange(pos, pos);
            }
          }
          updateMetricsUI();
        }
        if (field === "observacion") p.observacion = target.value;
        if (field === "bancoEmpresaOtro") {
          p.bancoEmpresaOtro = target.value;
          const pIdx = draftPagos.findIndex(item => item.id === id);
          if (pIdx === 0 && draftPagos.length > 1) {
            draftPagos.slice(1).forEach(other => {
              other.bancoEmpresaOtro = target.value;
            });
            pagosContainer.querySelectorAll<HTMLElement>("[data-pago-id]").forEach(otherRow => {
              if (otherRow === row) return;
              const input = otherRow.querySelector<HTMLInputElement>('[data-pago-field="bancoEmpresaOtro"]');
              if (input) input.value = target.value;
            });
          }
        }
      });

      // USD se deja escribir sin reformatear y se normaliza al salir del campo.
      pagosContainer.addEventListener("focusout", (e) => {
        const target = e.target as HTMLInputElement;
        if (target.dataset?.pagoField !== "monto" || moneda !== "USD") return;
        const row = target.closest<HTMLElement>("[data-pago-id]");
        const p = draftPagos.find(item => item.id === row?.dataset.pagoId);
        if (!p) return;
        target.value = p.monto > 0
          ? new Intl.NumberFormat("en-US", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            }).format(p.monto)
          : "";
      });

      pagosContainer.addEventListener("change", (e) => {
        const target = e.target as HTMLSelectElement;
        const field = target.dataset.pagoField;
        if (!field) return;

        const row = target.closest<HTMLElement>("[data-pago-id]");
        const id = row?.dataset.pagoId;
        const pIdx = draftPagos.findIndex(item => item.id === id);
        if (pIdx < 0) return;
        const p = draftPagos[pIdx];

        if (field === "formaPago") {
          p.formaPago = target.value;
          if (pIdx === 0 && draftPagos.length > 1) {
            draftPagos.slice(1).forEach((other) => {
              other.formaPago = target.value;
            });
            refreshPagosTableOnly();
          }
        }
        if (field === "bancoEmpresa") {
          p.bancoEmpresa = target.value;
          const otroWrap = row?.querySelector<HTMLElement>("[data-banco-otro-wrap]");
          if (otroWrap) {
            otroWrap.hidden = target.value !== "Otro";
            if (target.value === "Otro") {
              otroWrap.querySelector<HTMLInputElement>("input")?.focus();
            }
          }
          if (pIdx === 0 && draftPagos.length > 1) {
            draftPagos.slice(1).forEach((other) => {
              other.bancoEmpresa = target.value;
            });
            refreshPagosTableOnly();
          }
        }
      });
    }

    // Formateo automático de valor del despacho en tiempo real
    const inputValorDespacho = route.querySelector<HTMLInputElement>("#ot-valor-despacho");
    if (inputValorDespacho) {
      inputValorDespacho.addEventListener("input", () => {
        const raw = inputValorDespacho.value;
        const hasLetters = /[a-zA-ZáéíóúÁÉÍÓÚñÑ]/.test(raw.replace(/\$|\s|clp/gi, ""));
        if (hasLetters) return;

        const digits = raw.replace(/\D/g, "");
        if (!digits) {
          inputValorDespacho.value = "";
          return;
        }

        const num = parseInt(digits, 10);
        if (!isNaN(num)) {
          inputValorDespacho.value = `$ ${num.toLocaleString("es-CL")}`;
        }
      });

      inputValorDespacho.addEventListener("blur", () => {
        const raw = inputValorDespacho.value.trim();
        const hasLetters = /[a-zA-ZáéíóúÁÉÍÓÚñÑ]/.test(raw.replace(/\$|\s|clp/gi, ""));
        if (!hasLetters) {
          const digits = raw.replace(/\D/g, "");
          if (digits) {
            const num = parseInt(digits, 10);
            if (!isNaN(num) && num > 0) {
              inputValorDespacho.value = `$ ${num.toLocaleString("es-CL")}`;
            }
          }
        }
      });
    }

    // Volver / Cancelar
    route.querySelectorAll("[data-action='back'], [data-action='cancel']").forEach(btn => {
      btn.addEventListener("click", () => { void requestCloseOtEditor(); });
    });

    // Guardar
    route.querySelector("[data-action='save']")?.addEventListener("click", () => {
      void guardarCambios();
    });
  }

  function readAllFormValues(): Partial<SolicitudRemota> & {
    numeroOtManual?: string;
    folioOt?: string;
  } {
    const numFac = route.querySelector<HTMLInputElement>("#ot-num-factura")?.value.trim();
    const fechaEmisionInput = route.querySelector<HTMLInputElement>("#ot-fecha-emision")?.value;
    const feTexto = route.querySelector<HTMLInputElement>("#ot-fecha-entrega")?.value;
    const fe = toIsoDate(feTexto) || feTexto;
    const fdTexto = route.querySelector<HTMLInputElement>("#ot-fecha-despacho")?.value;
    const fd = toIsoDate(fdTexto) || fdTexto;
    const formE = route.querySelector<HTMLSelectElement>("#ot-forma-entrega")?.value;
    const vd = route.querySelector<HTMLInputElement>("#ot-valor-despacho")?.value.trim();
    const dd = route.querySelector<HTMLInputElement>("#ot-direccion-despacho")?.value.trim();
    const cd = route.querySelector<HTMLInputElement>("#ot-contacto-despacho")?.value.trim();
    const gar = route.querySelector<HTMLSelectElement>("#ot-garantia")?.value;
    const ns = route.querySelector<HTMLInputElement>("#ot-numero-serie")?.value.trim();
    const act = route.querySelector<HTMLInputElement>("#ot-actividad")?.value.trim();
    const obs = route.querySelector<HTMLTextAreaElement>("#ot-observaciones")?.value.trim();

    const totalAbonado = calcAbonado();
    const saldoPendiente = calcPendiente();
    const resolverMod = route.querySelector<HTMLInputElement>("#ot-resolver-mod-checkbox")?.checked;

    const cliNombre = route.querySelector<HTMLInputElement>("#ot-cliente-nombre")?.value.trim();
    const cliTelefono = route.querySelector<HTMLInputElement>("#ot-cliente-telefono")?.value.trim();
    const cliEmail = route.querySelector<HTMLInputElement>("#ot-cliente-email")?.value.trim();
    const cliRut = route.querySelector<HTMLInputElement>("#ot-cliente-rut")?.value.trim();
    const cliDireccion = route.querySelector<HTMLInputElement>("#ot-cliente-direccion")?.value.trim();
    const cliTipo = route.querySelector<HTMLSelectElement>("#ot-cliente-tipo")?.value;

    const out: Partial<SolicitudRemota> = {
      clientName: cliNombre || item.clientName,
      clientPhone: cliTelefono ?? item.clientPhone,
      clientEmail: cliEmail ?? item.clientEmail,
      clientRut: cliRut ?? item.clientRut,
      clientAddress: cliDireccion ?? item.clientAddress,
      clienteTipo: cliTipo === "empresa" ? "empresa" : "persona",
      moneda,
      aplicaIva: moneda === "USD" ? aplicaIva : true,
      ...(moneda === "USD" && tipoCambio
        ? {
            tipoCambio,
            tipoCambioFecha: new Date().toISOString().slice(0, 10),
          }
        : {}),
      pagos: draftPagos,
      saldoAbonado: totalAbonado,
      saldoPendiente: saldoPendiente,
      numeroFactura: numFac || undefined,
      fechaEmision: toIsoDate(fechaEmisionInput) || todayIso(),
      fechaEntrega: fe || undefined,
      fechaDespacho: fd || undefined,
      formaEntrega: formE || undefined,
      direccionDespacho: dd || undefined,
      contactoDespacho: cd || undefined,
      valorDespacho: vd || undefined,
      garantia: gar || undefined,
      numeroSerie: ns || undefined,
      actividad: act || undefined,
      message: obs || undefined,
      ...(numeroManual && numeroOt.trim()
        ? (() => {
            const digitoNumero = numeroOt.trim().replace(/^OT[\s-]*/i, "");
            const folioOtManual = /^\d+$/.test(digitoNumero)
              ? `OT ${String(Number(digitoNumero)).padStart(4, "0")}`
              : numeroOt.trim();
            return { numeroOtManual: folioOtManual, folioOt: folioOtManual };
          })()
        : {}),
    };

    if (item.necesitaModificacion && resolverMod) {
      out.necesitaModificacion = false;
      out.motivoModificacion = null;
    }

    return out;
  }

  async function guardarCambios(): Promise<void> {
    const payload = readAllFormValues();

    if (!validarDatosCliente()) return;

    const nombreCliente = String(payload.clientName ?? item.clientName ?? "").trim();

    const totalComprobantes = draftPagos.reduce(
      (suma, pago) => suma + (pago.comprobanteData?.length ?? 0),
      0,
    );
    if (totalComprobantes > MAX_TOTAL_COMPROBANTES) {
      setActiveSection(2);
      showToast({
        title: "Comprobantes demasiado grandes",
        message:
          "Los archivos adjuntos suman más espacio del permitido (aprox. 500 KB en total). Elimina o reduce alguno antes de guardar.",
        tone: "warning",
        durationMs: 8000,
      });
      return;
    }

    const fechaEmisionOt = toIsoDate(payload.fechaEmision) || todayIso();
    const fechasAValidar = [
      { selector: "#ot-fecha-entrega", label: "entrega" },
      { selector: "#ot-fecha-despacho", label: "despacho" },
    ] as const;
    for (const { selector, label } of fechasAValidar) {
      const fecha = toIsoDate(
        route.querySelector<HTMLInputElement>(selector)?.value,
      );
      if (fecha && fecha < fechaEmisionOt) {
        route.querySelector<HTMLInputElement>(selector)?.focus({ preventScroll: true });
        showToast({
          title: "Fecha inválida",
          message: `La fecha de ${label} no puede ser anterior a la fecha de emisión.`,
          tone: "warning",
        });
        return;
      }
    }

    if (esCreacion && moneda === "USD" && !tipoCambio) {
      setActiveSection(0);
      route.querySelector<HTMLInputElement>("#ot-tipo-cambio")?.focus({ preventScroll: true });
      showToast({
        title: "Falta el tipo de cambio",
        message: "Ingresa el valor del dólar en CLP para guardar la OT en USD.",
        tone: "warning",
      });
      return;
    }

    if (numeroManual && numeroOt.trim()) {
      const limpio = numeroOt.trim().replace(/^OT[\s-]*/i, "");
      const numero = Number(limpio);
      if (!/^\d{1,9}$/.test(limpio) || !Number.isSafeInteger(numero) || numero < 1) {
        setActiveSection(0);
        route.querySelector<HTMLInputElement>("#ot-num-orden")?.focus({ preventScroll: true });
        showToast({
          title: "Número inválido",
          message: "Ingresa un número de orden de trabajo válido, por ejemplo OT 01286.",
          tone: "warning",
        });
        return;
      }
      // Si el número está ocupado, la web responde 409 con el detalle del ocupante.
    }

    if (esCreacion) {
      const clientName = nombreCliente;

      if (seleccionProductos.size === 0) {
        setActiveSection(1);
        sectionCards[1]?.scrollIntoView({ behavior: "smooth", block: "start" });
        showToast({
          title: "Agrega al menos un producto",
          message: "Selecciona los productos que incluirá la orden de trabajo.",
          tone: "warning",
        });
        return;
      }

      const productos = (Array.isArray(item.products) ? item.products : [])
        .map((raw) => {
          if (!raw || typeof raw !== "object") return null;
          const p = raw as Record<string, unknown>;
          return {
            productId: String(p.productId ?? p.id ?? "") || undefined,
            name: String(p.name ?? p.modelo ?? "Producto"),
            quantity: Math.max(1, Number(p.quantity ?? 1) || 1),
            unitPrice: Number(p.unitPrice ?? p.price ?? 0) || 0,
            ...(Number(p.unitPriceClp) > 0
              ? { unitPriceClp: Number(p.unitPriceClp) }
              : {}),
            ...(p.precioManual === true ? { precioManual: true } : {}),
            selectedColorId: typeof p.selectedColorId === "string" ? p.selectedColorId : null,
            selectedColor: typeof p.selectedColor === "string" ? p.selectedColor : null,
            variacionId: typeof p.variacionId === "string" ? p.variacionId : null,
            variacionName: typeof p.variacionName === "string" ? p.variacionName : null,
          };
        })
        .filter((p): p is NonNullable<typeof p> => p !== null);

      const registro: RegistroOrdenTrabajoPayload = {
        id: idOrigen,
        estado: "aprobada_ot",
        enOT: true,
        sinCotizacion: true,
        clientName,
        clientPhone: String(item.clientPhone ?? "").trim() || undefined,
        clientRut: String(item.clientRut ?? "").trim() || undefined,
        clientEmail: String(item.clientEmail ?? "").trim() || undefined,
        clientComuna: String(item.clientComuna ?? "").trim() || undefined,
        clientRegion: String(item.clientRegion ?? "").trim() || undefined,
        clientCountry: String(item.clientCountry ?? "").trim() || undefined,
        clientAddress: String(item.clientAddress ?? "").trim() || undefined,
        clienteTipo: item.clienteTipo === "empresa" ? "empresa" : "persona",
        fechaEmision: payload.fechaEmision || undefined,
        message: String(payload.message ?? item.message ?? "").trim() || undefined,
        ...(numeroManual && numeroOt.trim()
          ? {
              numeroOtManual: `OT ${String(Number(numeroOt.trim().replace(/^OT[\s-]*/i, ""))).padStart(4, "0")}`,
            }
          : {}),
        moneda,
        aplicaIva: moneda === "USD" ? aplicaIva : true,
        ...(moneda === "USD" && tipoCambio
          ? {
              tipoCambio,
              tipoCambioFecha: new Date().toISOString().slice(0, 10),
            }
          : {}),
        products: productos,
        ot: {
          pagos: payload.pagos,
          saldoAbonado: payload.saldoAbonado,
          saldoPendiente: payload.saldoPendiente,
          numeroFactura: payload.numeroFactura,
          fechaEntrega: payload.fechaEntrega,
          fechaDespacho: payload.fechaDespacho,
          formaEntrega: payload.formaEntrega,
          direccionDespacho: payload.direccionDespacho,
          contactoDespacho: payload.contactoDespacho,
          valorDespacho: payload.valorDespacho,
          garantia: payload.garantia,
          numeroSerie: payload.numeroSerie,
          actividad: payload.actividad,
          necesitaModificacion: payload.necesitaModificacion,
          motivoModificacion: payload.motivoModificacion,
          modificacionSolicitadaAt: payload.modificacionSolicitadaAt,
          modificacionResueltaAt: payload.modificacionResueltaAt,
        },
      };

      const crear = await conLoader(registrarOrdenTrabajo(registro), "Creando orden de trabajo…");
      if (!crear.ok || !crear.data?.id) {
        showToast({
          title: "No se pudo crear la OT",
          message: crear.error ?? "Revisa la conexión e inténtalo de nuevo.",
          tone: "error",
          durationMs: 10000,
        });
        return;
      }

      const nuevoId = crear.data.docId ?? crear.data.id;
      const nuevoItem = {
        ...item,
        ...registro,
        ...payload,
        id: nuevoId,
        ...(crear.data.folio ? { folio: crear.data.folio } : {}),
        ...(crear.data.folioOt ? { folioOt: crear.data.folioOt } : {}),
        createdAt: item.createdAt ?? new Date().toISOString(),
        aprobadaAt: new Date().toISOString(),
        estado: "aprobada_ot",
        enOT: true,
      } as unknown as SolicitudRemota;
      delete (nuevoItem as unknown as Record<string, unknown>).ot;
      delete (nuevoItem as unknown as Record<string, unknown>).sinCotizacion;

      if (moneda === "USD" && tipoCambio) {
        setLastTipoCambio(tipoCambio);
      }

      showToast({
        title: "Orden de trabajo creada",
        message: "La OT quedó disponible en la sección de Órdenes de trabajo.",
        tone: "success",
        icon: "check",
        durationMs: 8000,
        actions: [
          {
            label: "Ver PDF",
            primary: true,
            onClick: () => {
              void abrirPdfConMonedas(nuevoItem, (monedaPdf) =>
                obtenerOrdenTrabajoPdf(nuevoItem, monedaPdf),
              );
            },
          },
        ],
      });

      upsertLocalSolicitud(nuevoItem);
      closeOtEditorModal();
      options?.onSaved?.(nuevoItem);
      return;
    }

    // Guardar inmediatamente en almacenamiento local persistente
    const copiaLocal = saveLocalOtCustomization(item.id, payload);

    // Actualizar objeto local de inmediato
    Object.assign(item, payload);

    // Invalida la caché de ambos PDFs para forzar su regeneración con los nuevos datos
    invalidarOrdenTrabajoPdf(String(item.id));
    invalidarCotizacionPdf(String(item.id));

    // Guardar payload completo (datos de OT + cambios en cliente / productos)
    const fullPayload = {
      ...item,
      ...payload,
    };

    const res = await conLoader(
      actualizarCotizacionRemota(item.id, fullPayload as any),
      "Preparando cambios…",
    );

    if (!res.ok) {
      showToast({
        title: "No se pudo sincronizar la OT",
        message: `${res.error ?? "Los cambios quedaron solo en este equipo. Inténtalo de nuevo."}${
          copiaLocal
            ? " El editor sigue abierto para reintentar."
            : " Además, no se pudo guardar la copia local (sin espacio disponible)."
        }`,
        tone: "error",
        durationMs: 10000,
      });
      return;
    }

    if (moneda === "USD" && tipoCambio) {
      setLastTipoCambio(tipoCambio);
    }

    showToast({
      title: res.queued ? "Cambios guardados sin conexión" : "OT guardada",
      message: res.queued
        ? "Se enviarán a la web automáticamente al reconectar."
        : "Los cambios se sincronizaron correctamente.",
      tone: res.queued ? "info" : "success",
      icon: "check",
      durationMs: 7000,
      actions: [
        {
          label: "Ver PDF",
          primary: true,
          onClick: () => {
            void abrirPdfConMonedas(item, (monedaPdf) =>
              obtenerOrdenTrabajoPdf(item, monedaPdf),
            );
          },
        },
      ],
    });

    closeOtEditorModal();
    options?.onSaved?.(item);
  }

  bindEvents();
  content.appendChild(route);
  routeEl = route;
  animate(route, { opacity: [0, 1] }, { duration: 0.16, ease: [0.16, 1, 0.3, 1] });
  animatePanelIn(route, "horizontal", ".ot-route__eyebrow");

  // Catálogo para la pestaña Productos (se reutiliza la caché si ya está cargado).
  renderProductos();
  void loadCatalogo()
    .then((list) => {
      catalogo = list;
      catalogoCargando = false;
      renderProductos();
    })
    .catch(() => {
      catalogo = null;
      catalogoCargando = false;
      renderProductos();
    });

  // Generar vista previa en vivo inicial al abrir
  void generateLivePreview();

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      void requestCloseOtEditor();
    }
  };
  document.addEventListener("keydown", onKeyDown);
  keydownHandler = onKeyDown;

  const onOutsidePointerDown = (e: PointerEvent) => {
    const active = document.activeElement;
    const target = e.target;
    if (!(active instanceof HTMLElement) || !route.contains(active) || !(target instanceof Node)) return;
    if (!active.matches("input, textarea, select")) return;
    if (active.closest(".ot-route__field")?.contains(target)) return;
    if (target instanceof Element && target.closest(".fica-select-dropdown, .fica-datepicker")) return;
    active.blur();
  };
  document.addEventListener("pointerdown", onOutsidePointerDown, true);
  outsidePointerHandler = onOutsidePointerDown;
}

export function isOtEditorDirty(): boolean {
  return Boolean(routeEl) && dirty;
}

/** Cierra el editor pidiendo confirmación si hay cambios sin guardar. */
export async function requestCloseOtEditor(): Promise<boolean> {
  if (!routeEl) {
    dirty = false;
    return true;
  }

  if (!dirty) {
    closeOtEditorModal();
    return true;
  }

  const confirmado = await showConfirmDialog({
    title: "¿Salir sin guardar?",
    layout: "compact",
    message:
      "La orden de trabajo tiene cambios sin guardar. Si sales ahora, perderás lo que has editado.",
    confirmText: "Descartar",
    cancelText: "Seguir editando",
    tone: "danger",
  });

  if (confirmado) closeOtEditorModal();
  return confirmado;
}

export function closeOtEditorModal(): void {
  dirty = false;
  if (previewDebounceTimer) {
    clearTimeout(previewDebounceTimer);
    previewDebounceTimer = null;
  }
  previewViewer?.destroy();
  previewViewer = null;
  if (keydownHandler) {
    document.removeEventListener("keydown", keydownHandler);
    keydownHandler = null;
  }
  if (outsidePointerHandler) {
    document.removeEventListener("pointerdown", outsidePointerHandler, true);
    outsidePointerHandler = null;
  }

  const cont = contentEl;
  contentEl = null;

  if (routeEl) {
    const el = routeEl;
    routeEl = null;
    void animatePanelOut(el, el, "horizontal").then(() => {
      el.remove();
      if (!routeEl) cont?.classList.remove("content--routing");
    });
  } else {
    cont?.classList.remove("content--routing");
  }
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

function escapeAttr(val: string): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
