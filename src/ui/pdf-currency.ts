import { animateModalIn, animateModalOut } from "./motion";
import {
  findProducto,
  getCatalogo,
  getPrecioUsdVariacion,
  loadCatalogo,
} from "../services/catalog";
import { precioGuardado } from "../lib/precio-linea";
import { renderIcon } from "./icons";
import { openPdfViewer, type PdfViewerOptions } from "./pdf-viewer";
import { trapFocus } from "./focus-trap";
import type { CotizacionPdf } from "../services/cotizacion-pdf";

export type PdfMoneda = "CLP" | "USD";

interface DocumentoConProductos {
  products?: unknown[];
  [key: string]: unknown;
}

function precioUsdLinea(item: unknown, monedaDocumento: unknown): number {
  const record = item && typeof item === "object" ? item as Record<string, unknown> : {};
  const product = findProducto(record.productId, record.name);
  const variacionId = typeof record.variacionId === "string" ? record.variacionId : undefined;
  return (
    precioGuardado(record, monedaDocumento, "USD") ??
    getPrecioUsdVariacion(product, variacionId)
  );
}

/** Indica si todos los productos del documento tienen precio en USD. */
export async function documentoAdmiteUsd(item?: DocumentoConProductos): Promise<boolean> {
  const products = Array.isArray(item?.products) ? item.products : [];
  if (products.length === 0) return false;
  if (getCatalogo().length === 0) {
    try {
      await loadCatalogo();
    } catch {
      /* se resuelve con el precio USD guardado en la línea */
    }
  }
  return products.every((product) => precioUsdLinea(product, item?.moneda) > 0);
}

/**
 * Abre el visor con la moneda del documento y, si todos los productos tienen
 * precio USD, agrega el selector CLP/USD dentro del propio visor.
 */
export async function abrirPdfConMonedas<T extends { pdf: CotizacionPdf }>(
  item: DocumentoConProductos | undefined,
  generar: (moneda: PdfMoneda) => Promise<T>,
  options?: PdfViewerOptions,
): Promise<T> {
  const admiteUsd = item ? await documentoAdmiteUsd(item) : false;
  const monedas: PdfMoneda[] = admiteUsd ? ["CLP", "USD"] : ["CLP"];
  const inicial: PdfMoneda = admiteUsd && item?.moneda === "USD" ? "USD" : "CLP";
  const resultado = await generar(inicial);

  openPdfViewer(resultado.pdf, {
    ...options,
    moneda: inicial,
    monedas,
    ...(monedas.length > 1
      ? {
          cargarMoneda: async (moneda: PdfMoneda) =>
            (await generar(moneda)).pdf,
        }
      : {}),
  });

  return resultado;
}

/**
 * Pregunta en qué moneda generar el PDF. Devuelve null si el usuario cancela.
 * Si algún producto no tiene precio USD, se genera directamente en CLP.
 * No altera el documento: la moneda es solo para el PDF que se va a generar.
 */
export async function choosePdfMoneda(
  item?: DocumentoConProductos,
): Promise<PdfMoneda | null> {
  if (item && !(await documentoAdmiteUsd(item))) return "CLP";
  return elegirMonedaExportacion("PDF");
}

export function elegirMonedaExportacion(formato: "PNG" | "PDF"): Promise<PdfMoneda | null> {
  const titulo = `Moneda del ${formato}`;
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "confirm-dialog confirm-dialog--compact";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", titulo);

    overlay.innerHTML = `
      <div class="confirm-dialog__panel confirm-dialog__panel--info">
        <div class="confirm-dialog__icon-wrap">
          ${renderIcon("fileText", { size: 24 })}
        </div>
        <div class="confirm-dialog__content">
          <h3 class="confirm-dialog__title">${titulo}</h3>
          <p class="confirm-dialog__message">${formato === "PNG"
            ? "¿En qué moneda quieres mostrar los precios del catálogo?"
            : "¿En qué moneda quieres generar este documento?"}</p>
        </div>
        <div class="confirm-dialog__actions">
          <button type="button" class="btn btn--secondary" data-pdf-clp>CLP</button>
          <button type="button" class="btn btn--primary" data-pdf-usd>USD</button>
        </div>
      </div>
    `;

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        close(null);
      }
    };

    let resolved = false;
    let releaseTrap: (() => void) | null = null;
    const close = (result: PdfMoneda | null): void => {
      if (resolved) return;
      resolved = true;
      document.removeEventListener("keydown", onKeyDown, true);
      releaseTrap?.();
      void animateModalOut(overlay, ".confirm-dialog__panel").then(() => {
        overlay.remove();
        resolve(result);
      });
    };

    overlay.querySelector("[data-pdf-clp]")?.addEventListener("click", () => close("CLP"));
    overlay.querySelector("[data-pdf-usd]")?.addEventListener("click", () => close("USD"));

    let pressOnBackdrop = false;
    overlay.addEventListener("pointerdown", (event) => {
      pressOnBackdrop = event.target === overlay;
    });
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay && pressOnBackdrop) close(null);
    });

    document.addEventListener("keydown", onKeyDown, true);

    document.body.appendChild(overlay);
    animateModalIn(overlay, ".confirm-dialog__panel");
    releaseTrap = trapFocus(overlay);
    requestAnimationFrame(() => {
      overlay.querySelector<HTMLButtonElement>("[data-pdf-clp]")?.focus();
    });
  });
}
