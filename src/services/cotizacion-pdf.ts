import { jsPDF } from "jspdf";
import type { SolicitudRemota } from "../lib/web-api";
import {
  findProducto,
  getPrecioLocal,
  getPrecioUsdLocal,
  getPrecioUsdVariacion,
  getPrecioVariacion,
  getNombreVariacion,
  getCatalogo,
  loadCatalogo,
} from "./catalog";
import { showToast } from "../ui/toast";
import { openPdfViewer } from "../ui/pdf-viewer";
import { getCompanyData } from "../lib/company";
import { formatRut } from "../lib/rut-format";
import { documentFecha, formatIsoDate } from "../lib/document-date";
import {
  readCachedPdf,
  writeCachedPdf,
  deleteCachedPdf,
} from "./pdf-cache";
import { guardarPdfEnBackup } from "./document-storage";
import { nombreArchivoCotizacion } from "../lib/pdf-naming";
import { imageDataUrl } from "../lib/pdf-image";
import {
  computeDocumentTotals,
  formatMoney,
  ivaLabel,
  type Moneda,
} from "../lib/currency";

type RGB = [number, number, number];

const COLOR_PRIMARY: RGB = [232, 93, 4];
const COLOR_DARK: RGB = [28, 28, 32];
const COLOR_LIGHT_BG: RGB = [248, 248, 250];
const COLOR_BORDER: RGB = [220, 218, 212];
const COLOR_TEXT_DARK: RGB = [30, 30, 35];
const COLOR_TEXT_MUTED: RGB = [105, 100, 95];
const COLOR_WHITE: RGB = [255, 255, 255];

function text(value: unknown, fallback = "-"): string {
  const result = String(value ?? "").trim();
  return result || fallback;
}

function money(value: number, moneda: Moneda): string {
  return formatMoney(value, moneda);
}

function buildFullAddress(address?: string | null, comuna?: string | null): string {
  const a = (address ?? "").trim();
  const c = (comuna ?? "").trim();
  if (!a && !c) return "POR ACORDAR CON EL CLIENTE";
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

import { parseNumber } from "../lib/number";

function numberFrom(...values: unknown[]): number {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== "") {
      const parsed = parseNumber(value, NaN);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return 0;
}

function lineItem(
  item: unknown,
  moneda: Moneda,
): {
  code: string;
  name: string;
  quantity: number;
  unitPrice: number;
} {
  const record = item && typeof item === "object" ? item as Record<string, unknown> : {};
  const product = findProducto(record.productId, record.name) ?? undefined;
  const quantity = Math.max(1, numberFrom(record.quantity, record.cantidad, 1));
  const variacionId = typeof record.variacionId === "string" ? record.variacionId : undefined;

  const unitPrice =
    moneda === "USD"
      ? product
        ? variacionId
          ? getPrecioUsdVariacion(product, variacionId)
          : getPrecioUsdLocal(product)
        : numberFrom(record.unitPriceUsd, record.priceUsd, 0)
      : product
        ? variacionId
          ? getPrecioVariacion(product, variacionId)
          : getPrecioLocal(product)
        : numberFrom(record.price, record.precio, record.unitPrice, 0);

  const nombreBase = text(record.name ?? product?.name);
  const nombreVariacion = variacionId && product
    ? getNombreVariacion(product, variacionId)
    : "";
  const tipoMantenimientoRaw = text(record.tipoMantenimiento, "");
  const tipoMantenimiento = ["-", "—", "–", "--"].includes(tipoMantenimientoRaw)
    ? ""
    : tipoMantenimientoRaw;
  const nombre = [
    nombreVariacion ? `${nombreBase} (${nombreVariacion})` : nombreBase,
    tipoMantenimiento ? `— ${tipoMantenimiento}` : "",
  ].filter(Boolean).join(" ");

  return {
    code: text(record.productId ?? product?.id),
    name: nombre,
    quantity,
    unitPrice,
  };
}

export interface CotizacionPdf {
  blob: Blob;
  fileName: string;
  url: string;
  item: SolicitudRemota;
}

/** Fingerprint del contenido de la cotización para saber si un PDF guardado sigue vigente. */
function fingerprint(item: SolicitudRemota, moneda: Moneda): string {
  const productos = (Array.isArray(item.products) ? item.products : [])
    .map((product) => {
      const record = product && typeof product === "object"
        ? (product as Record<string, unknown>)
        : {};
      const line = lineItem(product, moneda);
      return [
        record.productId ?? record.id ?? "",
        line.code,
        line.name,
        line.quantity,
        line.unitPrice,
        record.unitPriceClp ?? "",
        record.precioManual ?? "",
        record.variacionId ?? "",
        record.variacionName ?? "",
      ].join("|");
    })
    .join("#");
  return JSON.stringify({
    v: "layout_v18",
    id: String(item.id),
    folio: String(item.folio ?? ""),
    fechaEmision: documentFecha(item),
    name: item.clientName,
    rut: item.clientRut,
    address: item.clientAddress,
    comuna: item.clientComuna,
    region: item.clientRegion,
    country: item.clientCountry,
    message: item.message,
    falla: item.falla,
    esMantenimiento: item.esMantenimiento === true,
    precioMantenimiento: item.precioMantenimiento,
    moneda,
    productos,
  });
}

/** Caché en memoria: reutiliza el PDF si la cotización no cambió. */
const pdfCache = new Map<string, { fingerprint: string; pdf: CotizacionPdf }>();
/** Tope de PDFs en memoria: los más viejos se liberan para no acumular. */
const PDF_CACHE_MAX = 12;

/** Guarda en la caché en memoria liberando la URL del PDF reemplazado. */
function cachePdf(
  key: string,
  value: { fingerprint: string; pdf: CotizacionPdf },
): void {
  const previo = pdfCache.get(key);
  if (previo && previo.pdf !== value.pdf) {
    URL.revokeObjectURL(previo.pdf.url);
  }
  pdfCache.delete(key);
  pdfCache.set(key, value);

  while (pdfCache.size > PDF_CACHE_MAX) {
    const oldest = pdfCache.keys().next().value;
    if (!oldest) break;
    const entrada = pdfCache.get(oldest);
    pdfCache.delete(oldest);
    if (entrada) URL.revokeObjectURL(entrada.pdf.url);
  }
}

function pdfFileName(item: SolicitudRemota, moneda: Moneda = "CLP"): string {
  return nombreArchivoCotizacion(item.folio, item.id, moneda);
}

/**
 * Genera (o reutiliza) el PDF de la cotización. Si el PDF ya existe para el mismo
 * contenido, devuelve el guardado sin regenerarlo, marcando `cacheado: true`.
 * La caché es persistente (IndexedDB): sobrevive reinicios de la app.
 */
export async function obtenerCotizacionPdf(
  item: SolicitudRemota,
  moneda: Moneda = "CLP",
): Promise<{ pdf: CotizacionPdf; cacheado: boolean }> {
  if (getCatalogo().length === 0) {
    try {
      await loadCatalogo();
    } catch {
      /* el fingerprint usará los precios guardados en la línea */
    }
  }
  const finger = fingerprint(item, moneda);
  const cacheKey = `cot:${item.id}:${moneda}`;

  const cached = pdfCache.get(cacheKey);
  if (cached && cached.fingerprint === finger) {
    return { pdf: cached.pdf, cacheado: true };
  }

  const persistedBlob = await readCachedPdf(cacheKey, finger);
  if (persistedBlob) {
    const pdf: CotizacionPdf = {
      blob: persistedBlob,
      fileName: pdfFileName(item, moneda),
      url: URL.createObjectURL(persistedBlob),
      item,
    };
    cachePdf(cacheKey, { fingerprint: finger, pdf });
    void guardarPdfEnBackup("Cotizaciones", pdf.fileName, persistedBlob);
    return { pdf, cacheado: true };
  }

  const pdf = await generarCotizacionPdf(item, moneda);
  cachePdf(cacheKey, { fingerprint: finger, pdf });
  void writeCachedPdf(cacheKey, finger, pdf.blob);
  return { pdf, cacheado: false };
}

/** Invalida el PDF cacheado de una cotización (tras edición local). */
export function invalidarCotizacionPdf(id: string): void {
  for (const moneda of ["CLP", "USD"] as const) {
    const key = `cot:${id}:${moneda}`;
    const entrada = pdfCache.get(key);
    if (entrada) URL.revokeObjectURL(entrada.pdf.url);
    pdfCache.delete(key);
    void deleteCachedPdf(key);
  }
  const simple = pdfCache.get(`cot:${id}`);
  if (simple) URL.revokeObjectURL(simple.pdf.url);
  pdfCache.delete(`cot:${id}`);
  void deleteCachedPdf(`cot:${id}`);
}

/** Genera el PDF de la cotización replicando el diseño oficial de FICA en MAYÚSCULAS. */
export async function generarCotizacionPdf(
  item: SolicitudRemota,
  moneda: Moneda = "CLP",
): Promise<CotizacionPdf> {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth(); // 210mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 297mm
  const margin = 14;

  let catalog = getCatalogo();
  if (catalog.length === 0) {
    try {
      catalog = await loadCatalogo();
    } catch {
      catalog = [];
    }
  }

  const esMantenimiento = item.esMantenimiento === true;
  const rawProducts = Array.isArray(item.products)
    ? item.products.map((product) => lineItem(product, moneda))
    : [];

  const products = rawProducts.map((p) => {
    const unitPriceConIva = esMantenimiento ? 0 : p.unitPrice;
    return {
      ...p,
      code: p.code.toUpperCase(),
      name: p.name.toUpperCase(),
      unitPriceConIva,
      totalConIva: unitPriceConIva * p.quantity,
    };
  });

  const totalConIva = products.reduce((sum, product) => sum + product.totalConIva, 0);

  const company = getCompanyData();
  const rawCompanyName = text(company.name, "EMPRESAS FICA LTDA").toUpperCase();
  const companyName = rawCompanyName.includes("TOSTADORES FICA") ? "EMPRESAS FICA LTDA" : rawCompanyName;
  const companyTaxId = text(company.taxId, "76.683.592-9").toUpperCase();
  const companyAddress = text(
    [company.address, company.city, company.region, company.country].filter(Boolean).join(" "),
    "SAN RAMON PS39 LTD12-19 PADRE LAS CASAS REGION DE LA ARAUCANIA, CHILE",
  ).toUpperCase();
  const companyPhone = text(company.phone, "+56 9 9002 0089").toUpperCase();
  const companyEmail = text(company.email, "ADMINISTRACION@TOSTADORESFICA.CL").toUpperCase();
  const companyGiro = text(company.giro, "FABRICA DE MAQUINARIA PARA FRUTOS SECOS").toUpperCase();
  const companyBank = text(company.bankName, "BANCO DE CHILE").toUpperCase();
  const companyAccount = text(company.bankAccount, "CUENTA CORRIENTE 1440487600").toUpperCase();
  const companyBankEmail = "TOSTADORESFICA@GMAIL.COM";

  const clientName = text(item.clientName, "SIN CLIENTE REGISTRADO").toUpperCase();
  const clientRut = (formatRut(text(item.clientRut, "N/A")) || "N/A").toUpperCase();
  const clientPhone = text(item.clientPhone, "N/A").toUpperCase();
  const clientEmail = text(item.clientEmail, "N/A").toUpperCase();
  const clientFullAddress = buildFullAddress(
    item.clientAddress as string | undefined,
    item.clientComuna as string | undefined,
  ).toUpperCase();

  // ── 1. Encabezado: Banner (izquierda) / COTIZACIÓN (derecha) ──
  const banner = await imageDataUrl("/assets/Banner.png");
  if (banner) {
    doc.addImage(banner, "PNG", margin, 9, 117, 19);
  }

  // Banner COTIZACIÓN (alineado en altura, tamaño de letra y base exacta con CONTACTO)
  const docLabel = "COTIZACIÓN";
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.setTextColor(...COLOR_PRIMARY);
  doc.text(docLabel, pageWidth - margin, 13.7, { align: "right" });

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.0);
  doc.setTextColor(...COLOR_DARK);
  doc.text(`Nº ${text(item.folio ?? item.id).toUpperCase().slice(0, 16)}`, pageWidth - margin, 18.5, { align: "right" });
  doc.text(
    `FECHA EMISIÓN: ${formatIsoDate(documentFecha(item), "-")}`,
    pageWidth - margin,
    23.0,
    { align: "right" },
  );
  doc.text("VALIDEZ: 15 DÍAS", pageWidth - margin, 27.5, { align: "right" });

  doc.setDrawColor(...COLOR_PRIMARY);
  doc.setLineWidth(0.5);
  doc.line(margin, 32, pageWidth - margin, 32);

  // ── 2. Datos del Cliente ──
  const clientY = 38;
  const clientBoxH = 36;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...COLOR_BORDER);
  doc.setLineWidth(0.3);
  doc.roundedRect(margin, clientY, pageWidth - margin * 2, clientBoxH, 2, 2, "FD");

  doc.setFillColor(...COLOR_PRIMARY);
  doc.rect(margin, clientY, 2.5, clientBoxH, "F");

  doc.setTextColor(...COLOR_PRIMARY);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.text("DATOS DEL CLIENTE", margin + 6, clientY + 6);

  const clienteTipo =
    text(item.clienteTipo, "persona").toLowerCase() === "empresa"
      ? "TIPO: EMPRESA"
      : "TIPO: PARTICULAR";
  doc.text(clienteTipo, pageWidth - margin - 6, clientY + 6, { align: "right" });

  const clientLeftX = margin + 6;
  const clientRightX = pageWidth / 2 + 6;

  doc.setTextColor(...COLOR_TEXT_DARK);
  doc.setFontSize(8);

  const leftValueX = clientLeftX + 20;

  doc.setFont("helvetica", "bold");
  doc.text("NOMBRE:", clientLeftX, clientY + 12.5);
  doc.setFont("helvetica", "normal");
  doc.text(clientName.slice(0, 40), leftValueX, clientY + 12.5);

  doc.setFont("helvetica", "bold");
  doc.text("E-MAIL:", clientLeftX, clientY + 18.5);
  doc.setFont("helvetica", "normal");
  doc.text(clientEmail.slice(0, 40), leftValueX, clientY + 18.5);

  // DIRECCIÓN Y COMUNA en la 3ra fila: tiene todo el ancho de la tarjeta disponible
  const fullAddrWrapWidth = pageWidth - margin - leftValueX - 6;
  const addrLines: string[] = doc
    .splitTextToSize(clientFullAddress, fullAddrWrapWidth)
    .slice(0, 2);
  doc.setFont("helvetica", "bold");
  doc.text("DIRECCIÓN:", clientLeftX, clientY + 24.5);
  doc.setFont("helvetica", "normal");
  addrLines.forEach((line: string, index: number) => {
    doc.text(line, leftValueX, clientY + 24.5 + index * 5.0);
  });

  doc.setFont("helvetica", "bold");
  doc.text("RUT:", clientRightX, clientY + 12.5);
  doc.setFont("helvetica", "normal");
  doc.text(clientRut.slice(0, 20), clientRightX + 12, clientY + 12.5);

  doc.setFont("helvetica", "bold");
  doc.text("TELÉFONO:", clientRightX, clientY + 18.5);
  doc.setFont("helvetica", "normal");
  doc.text(clientPhone.slice(0, 24), clientRightX + 20, clientY + 18.5);

  // ── 3. Tabla de Productos ──
  const tableY = clientY + 42;
  const colX = [margin, 88, 114, 142, 162];
  const colW = [74, 26, 28, 20, 34];
  const tableW = pageWidth - margin * 2;

  const footerY = pageHeight - 13;
  const lastPageRowsLimit = footerY - 4 - 76;
  const fullPageRowsLimit = pageHeight - 18;

  const drawTableHeaderAt = (y: number): void => {
    doc.setFillColor(...COLOR_DARK);
    doc.roundedRect(margin, y, tableW, 8, 1, 1, "F");
    doc.setTextColor(...COLOR_WHITE);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.text("PRODUCTO", colX[0] + 3, y + 5.5);
    doc.text("CÓDIGO", colX[1] + 3, y + 5.5);
    doc.text("VALOR UNIDAD", colX[2] + colW[2] - 3, y + 5.5, { align: "right" });
    doc.text("CANTIDAD", colX[3] + colW[3] / 2, y + 5.5, { align: "center" });
    doc.text("VALOR TOTAL", colX[4] + colW[4] - 3, y + 5.5, { align: "right" });
  };

  const rowHOf = (name: string): number => {
    const nameLines = nombreLineas(name);
    return Math.max(9, 6 + (nameLines.length - 1) * 4.5);
  };

  /** Máximo de líneas del nombre en la tabla; el resto se corta con “…”. */
  const NOMBRE_MAX_LINEAS = 2;

  const nombreLineas = (name: string): string[] => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    const lineas: string[] = doc.splitTextToSize(name, colW[0] - 4);
    if (lineas.length <= NOMBRE_MAX_LINEAS) return lineas;

    const recortadas = lineas.slice(0, NOMBRE_MAX_LINEAS);
    let ultima = recortadas[NOMBRE_MAX_LINEAS - 1];
    while (ultima.length > 1 && doc.getTextWidth(`${ultima}…`) > colW[0] - 4) {
      ultima = ultima.slice(0, -1);
    }
    recortadas[NOMBRE_MAX_LINEAS - 1] = `${ultima.trimEnd()}…`;
    return recortadas;
  };

  const drawRowAt = (product: { code: string; name: string; quantity: number; unitPriceConIva: number; totalConIva: number }, y: number, index: number): void => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);

    const nameLines = nombreLineas(product.name);
    const rowH = Math.max(9, 6 + (nameLines.length - 1) * 4.5);

    const bg: RGB = index % 2 === 0 ? COLOR_WHITE : COLOR_LIGHT_BG;

    doc.setFillColor(...bg);
    doc.rect(margin, y, tableW, rowH, "F");
    doc.setDrawColor(...COLOR_BORDER);
    doc.setLineWidth(0.2);
    doc.line(margin, y + rowH, margin + tableW, y + rowH);

    // Línea corta entre columnas, sin tocar los bordes de la fila.
    for (const x of colX.slice(1)) {
      doc.line(x, y + 1.5, x, y + rowH - 1.5);
    }

    doc.setTextColor(...COLOR_TEXT_DARK);
    nameLines.forEach((lineText, lineIdx) => {
      doc.text(lineText, colX[0] + 3, y + 5.5 + lineIdx * 4.5);
    });

    const textY = y + 5.5;
    doc.text(product.code.slice(0, 16), colX[1] + 3, textY);
    if (!esMantenimiento) {
      doc.text(money(product.unitPriceConIva, moneda), colX[2] + colW[2] - 3, textY, { align: "right" });
    }
    doc.text(String(product.quantity), colX[3] + colW[3] / 2, textY, { align: "center" });
    doc.setFont("helvetica", "bold");
    if (!esMantenimiento) {
      doc.text(money(product.totalConIva, moneda), colX[4] + colW[4] - 3, textY, { align: "right" });
    }
    doc.setFont("helvetica", "normal");
  };

  const displayRows = products.length > 0
    ? products
    : [{ code: "FT-GEN", name: "SERVICIO DE FABRICACIÓN DE MAQUINARIA", quantity: 1, unitPriceConIva: totalConIva || 0, totalConIva: totalConIva || 0 }];

  drawTableHeaderAt(tableY);
  let currentY = tableY + 8;
  let rowIndex = 0;
  let needsTableHeader = false;

  while (rowIndex < displayRows.length) {
    if (needsTableHeader) {
      doc.addPage();
      drawTableHeaderAt(tableY);
      currentY = tableY + 8;
      needsTableHeader = false;
    }

    let remainingH = 0;
    for (let j = rowIndex; j < displayRows.length; j++) {
      remainingH += rowHOf(displayRows[j].name);
    }
    const budget = currentY + remainingH <= lastPageRowsLimit ? lastPageRowsLimit : fullPageRowsLimit;

    while (rowIndex < displayRows.length && currentY + rowHOf(displayRows[rowIndex].name) <= budget) {
      drawRowAt(displayRows[rowIndex], currentY, rowIndex);
      currentY += rowHOf(displayRows[rowIndex].name);
      rowIndex++;
    }

    if (rowIndex < displayRows.length) needsTableHeader = true;
  }

  // ── 4. Totales: NETO, IVA, TOTAL (TOTAL en Naranjo con números blancos grandes) ──
  // Misma función que usa la app y el servidor: así el PDF nunca muestra un
  // total distinto al guardado (incluido mantenimiento en USD).
  const totalMantenimiento = Number(item.precioMantenimiento) || 0;
  const totals = computeDocumentTotals(
    esMantenimiento
      ? [{ quantity: 1, unitPrice: totalMantenimiento }]
      : products.map((product) => ({
          unitPrice: product.unitPriceConIva,
          quantity: product.quantity,
        })),
    moneda,
    item.aplicaIva !== false,
  );

  const totalsW = 72;
  const totalsX = pageWidth - margin - totalsW;
  const labelColW = 24;
  const valColW = totalsW - labelColW;

  const totalsRows: Array<{
    label: string;
    value: number;
    isTotal?: boolean;
    rowH: number;
  }> = [
    { label: "NETO", value: totals.neto, rowH: 5.2 },
    { label: ivaLabel(moneda), value: totals.iva, rowH: 5.2 },
    { label: "TOTAL", value: totals.total, isTotal: true, rowH: 7.0 },
  ];
  const totalsH = totalsRows.reduce((sum, row) => sum + row.rowH, 0);
  const notesH = 14;
  const blockH = 34;

  // Si el cierre (totales, observación, datos empresa y cuenta bancaria) no
  // cabe debajo de la tabla, pasa completo a una hoja nueva para no solaparse
  // con los últimos productos ni con el pie.
  const closingBottom = currentY + 4 + totalsH + 5 + notesH + 5 + blockH;
  if (closingBottom > footerY - 4) {
    doc.addPage();
    currentY = margin;
  }

  const totalsY = currentY + 4;
  doc.setLineWidth(0.3);
  let curTotalY = totalsY;
  totalsRows.forEach((tr) => {
    const isTotal = Boolean(tr.isTotal);
    const rH = tr.rowH;

    if (isTotal) {
      doc.setFillColor(...COLOR_PRIMARY);
      doc.setDrawColor(...COLOR_PRIMARY);
      doc.rect(totalsX, curTotalY, labelColW, rH, "FD");
      doc.rect(totalsX + labelColW, curTotalY, valColW, rH, "FD");

      doc.setTextColor(...COLOR_WHITE);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.text(tr.label, totalsX + 3, curTotalY + rH / 2 + 1.5);

      doc.setFontSize(moneda === "USD" ? 10.0 : 11.0);
      doc.text(
        money(tr.value, moneda),
        totalsX + totalsW - 3,
        curTotalY + rH / 2 + 1.5,
        { align: "right" },
      );
    } else {
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(...COLOR_BORDER);
      doc.rect(totalsX, curTotalY, labelColW, rH, "FD");
      doc.rect(totalsX + labelColW, curTotalY, valColW, rH, "FD");

      doc.setTextColor(...COLOR_DARK);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.5);
      doc.text(tr.label, totalsX + 3, curTotalY + rH / 2 + 1.2);

      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.8);
      doc.text(
        money(tr.value, moneda),
        totalsX + totalsW - 3,
        curTotalY + rH / 2 + 1.2,
        { align: "right" },
      );
    }

    curTotalY += rH;
  });

  // ── 5. Observación ──
  const notesY = totalsY + totalsH + 5;
  doc.setFillColor(...COLOR_LIGHT_BG);
  doc.setDrawColor(...COLOR_BORDER);
  doc.roundedRect(margin, notesY, pageWidth - margin * 2, notesH, 2, 2, "FD");

  doc.setTextColor(...COLOR_DARK);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.text("OBSERVACIÓN:", margin + 4, notesY + 5.5);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(...COLOR_TEXT_MUTED);
  doc.text(
    text(
      [
        item.falla ? `FALLA: ${String(item.falla)}` : "",
        item.message,
      ].filter(Boolean).join(". ") || "SIN OBSERVACIONES ADICIONALES REGISTRADAS.",
    ).toUpperCase().slice(0, 85),
    margin + 4,
    notesY + 10.5,
  );

  // ── 6. Bloques de Información Inferior: DATOS EMPRESA / CUENTA BANCARIA ──
  const blockY = notesY + notesH + 5;
  const blockW = (pageWidth - margin * 2 - 6) / 2;

  const drawEmpresaBlock = (x: number, title: string, lines: Array<{ text: string; isBold?: boolean }>) => {
    doc.setFillColor(...COLOR_LIGHT_BG);
    doc.setDrawColor(...COLOR_BORDER);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, blockY, blockW, blockH, 2, 2, "FD");

    doc.setFillColor(...COLOR_DARK);
    doc.rect(x, blockY, 2.5, blockH, "F");

    doc.setTextColor(...COLOR_DARK);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.text(title, x + 6, blockY + 5.5);

    doc.setTextColor(...COLOR_TEXT_DARK);

    let lineY = blockY + 10.5;
    lines.forEach((item) => {
      doc.setFont("helvetica", item.isBold ? "bold" : "normal");
      doc.setFontSize(item.isBold ? 7.2 : 6.8);
      const wrapped: string[] = doc.splitTextToSize(item.text, blockW - 10);
      wrapped.forEach((subLine) => {
        if (lineY <= blockY + blockH - 2) {
          doc.text(subLine, x + 6, lineY);
          lineY += 4.5;
        }
      });
    });
  };

  drawEmpresaBlock(margin, "DATOS EMPRESA:", [
    { text: companyName, isBold: true },
    { text: `RUT: ${companyTaxId}` },
    { text: `GIRO: ${companyGiro}` },
    { text: `CASA MATRIZ: ${companyAddress}` },
  ]);

  drawEmpresaBlock(margin + blockW + 6, "CUENTA BANCARIA:", [
    { text: companyName, isBold: true },
    { text: `RUT: ${companyTaxId}` },
    { text: companyBank },
    { text: companyAccount },
    { text: `EMAIL: ${companyBankEmail}` },
  ]);

  // ── 8. Footer ──
  doc.setFillColor(...COLOR_DARK);
  doc.rect(0, footerY, pageWidth, 13, "F");

  doc.setTextColor(...COLOR_WHITE);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.text(`${companyName}  ·  RUT: ${companyTaxId}`.slice(0, 48), margin, footerY + 5.5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.text(`CASA MATRIZ: ${companyAddress}  |  TEL: ${companyPhone}`.slice(0, 74), margin, footerY + 10);

  doc.setFont("helvetica", "bold");
  doc.text("CONTACTO:", pageWidth - margin - 72, footerY + 5.5);
  doc.setFont("helvetica", "normal");
  doc.text(`${companyEmail}`.slice(0, 34), pageWidth - margin - 72, footerY + 10);

  const blob = doc.output("blob");
  const fileName = pdfFileName(item, moneda);
  const url = URL.createObjectURL(blob);

  // Copia en la carpeta "Cotizaciones" del backup local (igual que las OT).
  void guardarPdfEnBackup("Cotizaciones", fileName, blob);

  return { blob, fileName, url, item };
}

/** Descarga un PDF generado, notifica al usuario indicando la ubicación e integra apertura directa. */
export function descargarPdf(pdf: CotizacionPdf): void {
  // URL temporal propia: la del PDF puede haberse liberado al invalidar la caché.
  const url = URL.createObjectURL(pdf.blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = pdf.fileName;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);

  showToast({
    title: "Archivo Guardado",
    message: `El documento ${pdf.fileName} se guardó en tu carpeta de Descargas (Downloads).`,
    tone: "success",
    icon: "fileText",
    durationMs: 12000,
    actions: [
      {
        label: "Abrir documento",
        primary: true,
        onClick: () => openPdfViewer(pdf),
      },
    ],
  });
}

/** Libera la URL temporal de un PDF que ya no se necesita. */
export function liberarPdf(pdf: CotizacionPdf): void {
  URL.revokeObjectURL(pdf.url);
}

export {
  generarOtPdf as generarOrdenTrabajoPdf,
  obtenerOrdenTrabajoPdf,
  invalidarOrdenTrabajoPdf,
  descargarOtPdf,
  liberarOtPdf,
  type OtPdf,
} from "./ot-pdf";
