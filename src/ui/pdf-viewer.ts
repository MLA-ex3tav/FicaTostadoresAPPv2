import { animateModalIn, animateModalOut } from "./motion";
import { descargarPdf, liberarPdf, type CotizacionPdf } from "../services/cotizacion-pdf";
import { renderIcon } from "./icons";
import { showToast } from "./toast";
import { toastPdfError } from "./toast-messages";
import { compartirPdf } from "./pdf-share";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import "./pdf-viewer.css";

let closeActive: (() => void) | null = null;

export type PdfViewerMoneda = "CLP" | "USD";

export interface PdfViewerOptions {
  onEdit?: () => void;
  editLabel?: string;
  /** Moneda del PDF que se está mostrando. */
  moneda?: PdfViewerMoneda;
  /** Monedas disponibles; con más de una se muestra el selector. */
  monedas?: PdfViewerMoneda[];
  /** Genera el PDF en otra moneda para cambiarlo sin cerrar el visor. */
  cargarMoneda?: (moneda: PdfViewerMoneda) => Promise<CotizacionPdf>;
}

/** Renderiza el documento con PDF.js, sin la barra del navegador. */
export function openPdfViewer(pdf: CotizacionPdf, options?: PdfViewerOptions): void {
  createPdfViewer(pdf, options);
}

export function mountPdfViewer(host: HTMLElement, pdf: CotizacionPdf) {
  return createPdfViewer(pdf, undefined, host);
}

function createPdfViewer(pdf: CotizacionPdf, options?: PdfViewerOptions, host?: HTMLElement) {
  if (!host) closeActive?.();
  const previousFocus = document.activeElement as HTMLElement | null;
  const overlay = document.createElement("div");
  overlay.className = host ? "pdf-modal pdf-modal--embedded" : "pdf-modal";
  overlay.setAttribute("role", host ? "region" : "dialog");
  if (!host) overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Vista previa del PDF");
  const button = (action: string, label: string, content: string) =>
    `<button type="button" class="pdf-modal__action-btn${action === "close" ? " app-close-btn" : ""}" data-action="${action}" title="${label}" aria-label="${label}">${content}</button>`;
  const lineIcon = (paths: string) => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

  const monedas = options?.cargarMoneda ? (options.monedas ?? []) : [];
  let monedaActual: PdfViewerMoneda = options?.moneda ?? monedas[0] ?? "CLP";
  let cambiandoMoneda = false;
  const selectorMoneda = monedas.length > 1
    ? `<div class="fica-pdf__group fica-pdf__moneda">
        <span class="fica-pdf__moneda-label">Moneda</span>
        <select class="fica-pdf__moneda-select" data-moneda-select aria-label="Moneda del PDF">
          ${monedas
            .map(
              (moneda) =>
                `<option value="${moneda}"${moneda === monedaActual ? " selected" : ""}>${moneda}</option>`,
            )
            .join("")}
        </select>
      </div>`
    : "";

  overlay.innerHTML = `
    <div class="pdf-modal__panel">
      <header class="pdf-modal__header">
        <div class="pdf-modal__header-info"><span class="pdf-modal__icon">${renderIcon("fileText", { size: 18 })}</span><input class="pdf-modal__title" data-title type="text" aria-label="Nombre del archivo (haz clic para editar)" title="Haz clic para cambiar el nombre" autocomplete="off" spellcheck="false" /></div>
        <div class="pdf-modal__actions">
          ${host ? "" : button("close", "Cerrar visor", renderIcon("x", { size: 18 }))}
        </div>
      </header>
      <div class="fica-pdf__toolbar" role="toolbar" aria-label="Controles del PDF">
        <div class="fica-pdf__group">
          ${button("previous", "Página anterior", lineIcon('<path d="m14 6-6 6 6 6"/>'))}
          <input class="fica-pdf__page-input" type="number" min="1" value="1" aria-label="Página actual">
          <span data-total>de —</span>
          ${button("next", "Página siguiente", lineIcon('<path d="m10 6 6 6-6 6"/>'))}
        </div>
        <div class="fica-pdf__group">
          ${button("out", "Reducir zoom", lineIcon('<path d="M5 12h14"/>'))}
          <input class="fica-pdf__zoom" data-zoom type="text" inputmode="numeric" value="100%" aria-label="Zoom (haz clic para escribir el porcentaje)" title="Haz clic para escribir el zoom" autocomplete="off" spellcheck="false">
          ${button("in", "Aumentar zoom", lineIcon('<path d="M5 12h14M12 5v14"/>'))}
          ${button("fit", "Ajustar al ancho", lineIcon('<path d="M4 12h16M8 8l-4 4 4 4m8-8 4 4-4 4"/>'))}
          ${button("rotate", "Girar 90 grados", renderIcon("refresh", { size: 18 }))}
        </div>
        ${selectorMoneda}
        <div class="fica-pdf__group">
          ${options?.onEdit ? button("edit", "Editar documento", renderIcon("gear", { size: 18 })) : ""}
          ${button("share", "Compartir PDF", renderIcon("send", { size: 18 }))}
          ${button("download", "Descargar PDF", renderIcon("downloadCloud", { size: 18 }))}
          ${button("print", "Imprimir", lineIcon('<path d="M7 8V3h10v5M7 17H4V9h16v8h-3M7 14h10v7H7zM16 11h1"/>'))}
        </div>
      </div>
      <div class="fica-pdf__status" role="status" aria-live="polite">Cargando documento…</div>
      <div class="fica-pdf__viewport" tabindex="0" aria-label="Página del documento"><div class="fica-pdf__sheet"></div></div>
    </div>`;
  const query = <T extends HTMLElement>(selector: string) => overlay.querySelector<T>(selector)!;
  let fileName = pdf.fileName;
  const titleInput = query<HTMLInputElement>(".pdf-modal__title");
  titleInput.value = fileName;
  if (options?.onEdit) {
    const edit = query('[data-action="edit"]');
    edit.title = options.editLabel ?? "Editar cotización";
    edit.setAttribute("aria-label", edit.title);
  }
  const viewport = query(".fica-pdf__viewport");
  const sheet = query(".fica-pdf__sheet");
  const status = query(".fica-pdf__status");
  const pageInput = query<HTMLInputElement>(".fica-pdf__page-input");
  const zoomInput = query<HTMLInputElement>("[data-zoom]");
  let documentPdf: PDFDocumentProxy | undefined;
  let loadingTask: ReturnType<typeof import("pdfjs-dist")["getDocument"]> | undefined;
  let renderTask: RenderTask | undefined;
  let closed = false;
  let revision = 0;
  let pageNumber = 1;
  let rotation = 0;
  let scale = 1;
  let fit = true;
  let printing = false;
  let pendingPdf: CotizacionPdf | undefined;
  let printFrame: HTMLIFrameElement | undefined;
  let printTimer: number | undefined;
  const updateControls = () => {
    overlay.querySelectorAll<HTMLButtonElement>('.fica-pdf__toolbar button:not([data-action="edit"]):not([data-action="download"]):not([data-action="share"])').forEach(b => { b.disabled = !documentPdf; });
    const monedaSelect = overlay.querySelector<HTMLSelectElement>("[data-moneda-select]");
    if (monedaSelect) {
      monedaSelect.value = monedaActual;
      monedaSelect.disabled = !documentPdf || cambiandoMoneda;
    }
    query<HTMLButtonElement>('[data-action="previous"]').disabled = !documentPdf || pageNumber <= 1;
    query<HTMLButtonElement>('[data-action="next"]').disabled = !documentPdf || pageNumber >= documentPdf.numPages;
    query<HTMLButtonElement>('[data-action="print"]').disabled = !documentPdf || printing;
    pageInput.disabled = !documentPdf;
    pageInput.value = String(pageNumber);
    zoomInput.disabled = !documentPdf;
  };
  const reportError = (error: unknown) => {
    if (closed) return;
    console.error("Error del visor PDF:", error);
    status.textContent = "No se pudo mostrar el documento. Puedes descargarlo o volver a abrirlo.";
  };
  const render = async () => {
    if (!documentPdf || closed) return;
    const current = ++revision;
    renderTask?.cancel();
    status.textContent = "Cargando página…";
    updateControls();
    try {
      const page = await documentPdf.getPage(pageNumber);
      if (closed || current !== revision) return;
      const angle = (page.rotate + rotation) % 360;
      const base = page.getViewport({ scale: 1, rotation: angle });
      if (fit) scale = Math.max(0.25, Math.min(4, (viewport.clientWidth - (host ? 20 : 48)) / base.width));
      const view = page.getViewport({ scale, rotation: angle });
      const density = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(16000000 / (view.width * view.height)));
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(view.width * density);
      canvas.height = Math.ceil(view.height * density);
      canvas.style.width = `${view.width}px`;
      canvas.style.height = `${view.height}px`;
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", `Página ${pageNumber} de ${documentPdf.numPages}`);
      renderTask = page.render({ canvas, viewport: view, transform: [density, 0, 0, density, 0, 0] });
      await renderTask.promise;
      if (closed || current !== revision) return;
      sheet.replaceChildren(canvas);
      if (document.activeElement !== zoomInput) {
        zoomInput.value = `${Math.round(scale * 100)}%`;
      }
      status.textContent = `Página ${pageNumber} de ${documentPdf.numPages}`;
    } catch (error) {
      if (current === revision && (error as Error).name !== "RenderingCancelledException") reportError(error);
    }
  };
  const clearPrint = () => {
    window.clearTimeout(printTimer);
    printFrame?.remove();
    printFrame = undefined;
  };
  const print = async () => {
    if (!documentPdf || printing) return;
    printing = true;
    updateControls();
    clearPrint();
    try {
      const frame = document.createElement("iframe");
      frame.className = "fica-pdf__print-frame";
      frame.title = "Impresión del documento";
      document.body.appendChild(frame);
      printFrame = frame;
      const printDoc = frame.contentDocument!;
      printDoc.title = fileName;
      const style = printDoc.createElement("style");
      style.textContent = "@page { margin: 0; } body { margin: 0; } img { display: block; width: 100%; height: auto; break-after: page; } img:last-child { break-after: auto; }";
      printDoc.head.appendChild(style);
      for (let n = 1; n <= documentPdf.numPages; n++) {
        if (closed) return;
        status.textContent = `Preparando impresión: ${n} de ${documentPdf.numPages}…`;
        const page = await documentPdf.getPage(n);
        if (closed) return;
        const view = page.getViewport({ scale: 1.5 });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(view.width);
        canvas.height = Math.ceil(view.height);
        await page.render({ canvas, viewport: view, intent: "print" }).promise;
        if (closed) return;
        const img = printDoc.createElement("img");
        img.src = canvas.toDataURL("image/png");
        printDoc.body.appendChild(img);
        await img.decode();
      }
      if (closed) return;
      frame.contentWindow!.addEventListener("afterprint", clearPrint, { once: true });
      frame.contentWindow!.focus();
      frame.contentWindow!.print();
      printTimer = window.setTimeout(clearPrint, 300000);
      status.textContent = `Página ${pageNumber} de ${documentPdf.numPages}`;
    } catch (error) {
      if (!closed) showToast({ title: "No se pudo imprimir", message: "Descarga el PDF para imprimirlo desde tu equipo.", tone: "error" });
      console.error(error);
      clearPrint();
    } finally {
      printing = false;
      if (!closed) {
        updateControls();
        if (pendingPdf) {
          const next = pendingPdf;
          pendingPdf = undefined;
          void update(next).catch(reportError);
        }
      }
    }
  };
  const close = () => {
    if (closed) return;
    closed = true;
    revision++;
    resize.disconnect();
    renderTask?.cancel();
    void loadingTask?.destroy();
    clearPrint();
    document.removeEventListener("keydown", onKey, true);
    const finalize = () => {
      overlay.remove();
      if (!host) document.body.classList.remove("modal-open");
      if (closeActive === close) closeActive = null;
      if (!host && previousFocus?.isConnected) previousFocus.focus();
    };
    if (host) finalize();
    else void animateModalOut(overlay, ".pdf-modal__panel").then(finalize);
  };
  const navigate = (number: number) => {
    if (!documentPdf) return;
    pageNumber = Math.max(1, Math.min(documentPdf.numPages, Number.isFinite(number) ? Math.trunc(number) : pageNumber));
    viewport.scrollTop = 0;
    void render();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); close(); }
    if (event.key === "Tab") {
      const elements = Array.from(overlay.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex="0"]'));
      const first = elements[0], last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  };

  const cambiarMoneda = async (moneda: PdfViewerMoneda): Promise<void> => {
    if (
      closed ||
      printing ||
      cambiandoMoneda ||
      moneda === monedaActual ||
      !options?.cargarMoneda
    ) {
      return;
    }

    const anterior = monedaActual;
    monedaActual = moneda;
    cambiandoMoneda = true;
    updateControls();
    status.textContent = `Generando PDF en ${moneda}…`;

    try {
      const siguiente = await options.cargarMoneda(moneda);
      if (closed) return;
      pageNumber = 1;
      await update(siguiente);
      if (closed) return;
      fileName = siguiente.fileName;
      titleInput.value = fileName;
    } catch (error) {
      if (!closed) {
        monedaActual = anterior;
        status.textContent = `No se pudo generar el PDF en ${moneda}.`;
        toastPdfError(error instanceof Error ? error.message : `No se pudo generar el PDF en ${moneda}.`);
      }
    } finally {
      cambiandoMoneda = false;
      if (!closed) {
        updateControls();
        if (documentPdf) {
          status.textContent = `Página ${pageNumber} de ${documentPdf.numPages}`;
        }
      }
    }
  };

  overlay
    .querySelector<HTMLSelectElement>("[data-moneda-select]")
    ?.addEventListener("change", (event) => {
      const select = event.currentTarget as HTMLSelectElement;
      void cambiarMoneda(select.value as PdfViewerMoneda);
    });

  overlay.addEventListener("click", event => {
    const action = (event.target as Element).closest<HTMLElement>("[data-action]")?.dataset.action;
    if (action === "close") close();
    if (action === "edit") { close(); options?.onEdit?.(); }
    if (action === "download") descargarPdf({ ...pdf, fileName });
    if (action === "share") void compartirPdf(null, { ...pdf, fileName });
    if (!documentPdf) return;
    if (action === "previous") navigate(pageNumber - 1);
    if (action === "next") navigate(pageNumber + 1);
    if (action === "print") void print();
    if (action === "fit") { fit = true; void render(); }
    if (action === "rotate") { rotation = (rotation + 90) % 360; void render(); }
    if (action === "in" || action === "out") {
      fit = false;
      scale = Math.max(0.25, Math.min(4, scale + (action === "in" ? 0.25 : -0.25)));
      void render();
    }
  });
  let backdrop = false;
  overlay.addEventListener("pointerdown", event => { backdrop = event.target === overlay; });
  overlay.addEventListener("click", event => { if (!host && backdrop && event.target === overlay) close(); });
  pageInput.addEventListener("change", () => navigate(pageInput.valueAsNumber));
  pageInput.addEventListener("keydown", event => { if (event.key === "Enter") navigate(pageInput.valueAsNumber); });
  const aplicarZoom = () => {
    const value = Number.parseFloat(zoomInput.value.replace(/[^0-9.]/g, ""));
    if (Number.isFinite(value) && value > 0) {
      fit = false;
      scale = Math.max(0.25, Math.min(4, value / 100));
      void render();
    } else {
      zoomInput.value = `${Math.round(scale * 100)}%`;
    }
  };
  zoomInput.addEventListener("focus", () => {
    zoomInput.value = String(Math.round(scale * 100));
    zoomInput.select();
  });
  zoomInput.addEventListener("blur", aplicarZoom);
  zoomInput.addEventListener("keydown", event => {
    if (event.key === "Enter") { event.preventDefault(); aplicarZoom(); zoomInput.blur(); }
    else if (event.key === "Escape") { zoomInput.value = `${Math.round(scale * 100)}%`; zoomInput.blur(); }
  });
  const aplicarNombre = () => {
    const limpio = titleInput.value.replace(/[\\/:*?"<>|]/g, "").trim();
    if (!limpio) {
      titleInput.value = fileName;
      return;
    }
    fileName = /\.pdf$/i.test(limpio) ? limpio : `${limpio}.pdf`;
    titleInput.value = fileName;
  };
  titleInput.addEventListener("focus", () => {
    const dot = fileName.lastIndexOf(".");
    titleInput.setSelectionRange(0, dot > 0 ? dot : fileName.length);
  });
  titleInput.addEventListener("blur", aplicarNombre);
  titleInput.addEventListener("keydown", event => {
    if (event.key === "Enter") { event.preventDefault(); aplicarNombre(); titleInput.blur(); }
    else if (event.key === "Escape") { titleInput.value = fileName; titleInput.blur(); }
  });
  let width = 0;
  const resize = new ResizeObserver(() => {
    if (viewport.clientWidth !== width) { width = viewport.clientWidth; if (fit) void render(); }
  });
  (host ?? document.body).appendChild(overlay);
  if (!host) {
    animateModalIn(overlay, ".pdf-modal__panel");
    document.body.classList.add("modal-open");
    document.addEventListener("keydown", onKey, true);
    closeActive = close;
  }
  resize.observe(viewport);
  updateControls();
  if (!host) query('[data-action="close"]').focus();
  let loadRevision = 0;
  const update = async (next: CotizacionPdf) => {
    const token = ++loadRevision;
    if (closed) return;
    // Printing owns the current document until all pages have been prepared.
    if (printing) { pendingPdf = next; return; }
    pdf = next;
    revision++;
    renderTask?.cancel();
    documentPdf = undefined;
    updateControls();
    await loadingTask?.destroy();
    const pdfjs = await import("pdfjs-dist");
    if (closed || token !== loadRevision) return;
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    const data = new Uint8Array(await pdf.blob.arrayBuffer());
    if (closed || token !== loadRevision) return;
    loadingTask = pdfjs.getDocument({ data });
    documentPdf = await loadingTask.promise;
    if (closed || token !== loadRevision) return;
    pageNumber = Math.min(pageNumber, documentPdf.numPages);
    pageInput.max = String(documentPdf.numPages);
    query("[data-total]").textContent = `de ${documentPdf.numPages}`;
    await render();
  };
  void update(pdf).catch(reportError);
  return { update: (next: CotizacionPdf) => update(next).catch(reportError), destroy: close };
}

export { liberarPdf };

