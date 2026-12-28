import { jsPDF } from "jspdf";
import type { SolicitudRemota } from "../lib/web-api";
import { findProducto, getPrecioUsdVariacion, getPrecioVariacion, getNombreVariacion, getCatalogo, loadCatalogo } from "./catalog";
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
import { nombreArchivoOt as nombreArchivoOtPdf } from "../lib/pdf-naming";
import { imageDataUrl } from "../lib/pdf-image";
import {
  computeDocumentTotals,
  formatMoney,
  ivaLabel,
  type Moneda,
} from "../lib/currency";

type RGB = [number, number, number];

const BLACK: RGB = [0, 0, 0];
const WHITE: RGB = [255, 255, 255];
const GRAY_MED: RGB = [127, 127, 127];
const GRAY_LIGHT: RGB = [231, 230, 230];
const GRAY_VLIGHT: RGB = [242, 242, 242];



function text(value: unknown, fallback = ""): string {
  const result = String(value ?? "").trim();
  return result || fallback;
}

import { parseNumber } from "../lib/number";
import { precioGuardado } from "../lib/precio-linea";

/** Número visible de la OT; las OT antiguas conservan su folio de cotización. */
function numeroOtVisible(item: SolicitudRemota): string {
  return text(item.folioOt ?? item.folio ?? item.id).toUpperCase();
}

function nombreArchivoOt(item: SolicitudRemota, moneda: Moneda = "CLP"): string {
  return nombreArchivoOtPdf(item.folioOt, item.folio, item.id, moneda);
}

function numberFrom(...values: unknown[]): number {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== "") {
      const parsed = parseNumber(value, NaN);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return 0;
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
    // Si la dirección ya contiene la comuna, limpiar repeticiones accidentales en partes separadas por coma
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

function box(
  doc: jsPDF,
  x: number,
  y: number,
  w: number,
  h: number,
  fill?: RGB,
  lineWidth = 0.7,
): void {
  if (fill) {
    doc.setFillColor(...fill);
    doc.rect(x, y, w, h, "F");
  }
  doc.setDrawColor(...BLACK);
  doc.setLineWidth(lineWidth);
  doc.rect(x, y, w, h, "S");
}

function cellText(
  doc: jsPDF,
  x: number,
  y: number,
  w: number,
  h: number,
  value: string,
  opts: { bold?: boolean; align?: "left" | "center" | "right"; color?: RGB; size?: number } = {},
): void {
  const style = opts.bold ? "bold" : "normal";
  doc.setFont("helvetica", style);

  const strVal = String(value ?? "");
  const baseSize = opts.size ?? 8.4;
  const textWidth = (doc.getStringUnitWidth(strVal) * baseSize) / doc.internal.scaleFactor;
  let finalSize = baseSize;
  if (textWidth > w - 4 && strVal.length > 0) {
    finalSize = Math.max(5.5, baseSize * ((w - 4) / textWidth));
  }

  doc.setFontSize(finalSize);
  doc.setTextColor(...(opts.color ?? WHITE));
  const baseline = y + h - 2.2;
  if (opts.align === "center") {
    doc.text(strVal, x + w / 2, baseline, { align: "center" });
  } else if (opts.align === "right") {
    doc.text(strVal, x + w - 3, baseline, { align: "right" });
  } else {
    doc.text(strVal, x + 3, baseline);
  }
}

function otLineItem(
  record: unknown,
  moneda: Moneda,
  monedaDocumento: unknown,
): {
  code: string;
  name: string;
  color: string;
  quantity: number;
  unitPrice: number;
} {
  const rec = record && typeof record === "object" ? (record as Record<string, unknown>) : {};
  const product = findProducto(rec.productId, rec.name) ?? undefined;
  const quantity = Math.max(1, numberFrom(rec.quantity, rec.cantidad, 1));
  const variacionId = typeof rec.variacionId === "string" ? rec.variacionId : undefined;
  const unitPrice =
    precioGuardado(rec, monedaDocumento, moneda) ??
    (moneda === "USD"
      ? getPrecioUsdVariacion(product, variacionId)
      : getPrecioVariacion(product, variacionId));

  const nombreBase = text(rec.name ?? product?.name).toUpperCase();
  const nombreVariacion = variacionId && product
    ? getNombreVariacion(product, variacionId).toUpperCase()
    : "";
  const tipoMantenimientoRaw = text(rec.tipoMantenimiento, "").toUpperCase();
  const tipoMantenimiento = ["-", "—", "–", "--"].includes(tipoMantenimientoRaw)
    ? ""
    : tipoMantenimientoRaw;
  const nombre = [
    nombreVariacion ? `${nombreBase} (${nombreVariacion})` : nombreBase,
    tipoMantenimiento ? `— ${tipoMantenimiento}` : "",
  ].filter(Boolean).join(" ");

  return {
    code: text(rec.productId ?? product?.id).toUpperCase(),
    name: nombre,
    color: text(rec.selectedColor ?? rec.color, "").toUpperCase(),
    quantity,
    unitPrice,
  };
}

export interface OtPdf {
  blob: Blob;
  fileName: string;
  url: string;
  item: SolicitudRemota;
}

/** Fechas con el mismo formato que la emisión (DD/MM/AAAA); un texto libre queda tal cual. */
function fechaPdf(value: unknown, fallback = ""): string {
  const texto = text(value, fallback).trim();
  const esFecha = /^(\d{4}-\d{2}-\d{2}|\d{2}-\d{2}-\d{4}$)/.test(texto);
  return ((esFecha && formatIsoDate(texto, "/")) || texto).toUpperCase();
}

export async function generarOtPdf(
  item: SolicitudRemota,
  moneda: Moneda = "CLP",
): Promise<OtPdf> {
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: [612, 1008] });
  const fmt = (value: number): string => formatMoney(value, moneda);

  let catalog = getCatalogo();
  if (catalog.length === 0) {
    try {
      catalog = await loadCatalogo();
    } catch {
      catalog = [];
    }
  }

  const products =
    Array.isArray(item.products) && item.products.length > 0
      ? item.products.map((product) => otLineItem(product, moneda, item.moneda))
      : [
          {
            code: "FT-GEN",
            name: "SERVICIO DE FABRICACIÓN DE MAQUINARIA",
            color: "",
            quantity: 1,
            unitPrice: 0,
          },
        ];

  const totals = computeDocumentTotals(
    products.map((p) => ({ unitPrice: p.unitPrice, quantity: p.quantity })),
    moneda,
    item.aplicaIva !== false,
  );
  const subtotal = totals.subtotal;
  const neto = totals.neto;
  const iva = totals.iva;
  const total = totals.total;

  const company = getCompanyData();
  const rawCompanyName = text(company.name, "EMPRESAS FICA LTDA.").toUpperCase();
  const companyName = rawCompanyName.includes("TOSTADORES FICA") ? "EMPRESAS FICA LTDA." : rawCompanyName;
  const companyTaxId = text(company.taxId, "76.683.592-9").toUpperCase();
  const companyAddress = text(
    [company.address, company.city, company.region, company.country].filter(Boolean).join(" "),
    "SAN RAMON PS39 LTD12-19 PADRE LAS CASAS REGION DE LA ARAUCANIA, CHILE",
  ).toUpperCase();
  const companyGiro = text(company.giro, "FABRICA DE MAQUINARIA PARA FRUTOS SECOS").toUpperCase();
  const companyBank = text(company.bankName, "BANCO DE CHILE").toUpperCase();
  const companyAccount = text(company.bankAccount, "CUENTA CORRIENTE 1440487600").toUpperCase();
  const companyEmail = text(company.email, "ADMINISTRACION@TOSTADORESFICA.CL").toUpperCase();

  const clientName = text(item.clientName).toUpperCase();
  const clientRut = formatRut(text(item.clientRut)).toUpperCase();
  const clientFullAddress = buildFullAddress(
    item.clientAddress as string | undefined,
    item.clientComuna as string | undefined,
  ).toUpperCase();
  const clientPhone = text(item.clientPhone).toUpperCase();
  const clientEmail = text(item.clientEmail).toUpperCase();
  const contact = text(item.contact ?? item.clientName).toUpperCase();
  const activity = text(item.activity ?? item.actividad).toUpperCase();
  const message = text(item.message).toUpperCase();

  const numeroOt = numeroOtVisible(item) || text(item.id).toUpperCase();
  const fechaEmision = formatIsoDate(documentFecha(item), "/");
  const fechaEntrega = fechaPdf(item.fechaEntrega, "POR DEFINIR");

  const banner = await imageDataUrl("/assets/Banner.png");
  if (banner) {
    doc.addImage(banner, "PNG", 35.8, 42, 360, 58.5);
  }

  box(doc, 35.8, 121.1, 526.7, 19.5, BLACK);
  cellText(doc, 35.8, 121.1, 526.7, 19.5, `ORDEN DE TRABAJO N° ${numeroOt}`, {
    align: "center",
  });
  box(doc, 35.8, 149, 83.0, 14, BLACK);
  cellText(doc, 35.8, 149, 83.0, 14, "EMISIÓN");
  box(doc, 118.8, 149, 182.1, 14, GRAY_LIGHT);
  cellText(doc, 118.8, 149, 182.1, 14, fechaEmision, { color: BLACK, bold: true });
  box(doc, 300.9, 149, 67.0, 14, BLACK);
  cellText(doc, 300.9, 149, 67.0, 14, "FECHA ENTREGA");
  box(doc, 367.9, 149, 193.9, 14, GRAY_LIGHT);
  cellText(doc, 367.9, 149, 193.9, 14, fechaEntrega, { color: BLACK, bold: true });

  const clientRows: Array<
    | { type: "split"; labelLeft: string; valueLeft: string; labelRight: string; valueRight: string }
    | { type: "full"; label: string; value: string }
  > = [
    { type: "split", labelLeft: "NOMBRE", valueLeft: clientName, labelRight: "RUT", valueRight: clientRut },
    { type: "split", labelLeft: "E-MAIL", valueLeft: clientEmail, labelRight: "TELÉFONO", valueRight: clientPhone },
    { type: "full", label: "DIRECCIÓN", value: clientFullAddress },
    { type: "split", labelLeft: "CONTACTO", valueLeft: contact, labelRight: "ACTIVIDAD", valueRight: activity },
  ];
  let rowY = 175.5;
  for (const r of clientRows) {
    if (r.type === "full") {
      box(doc, 35.8, rowY, 83.0, 14, BLACK);
      cellText(doc, 35.8, rowY, 83.0, 14, r.label);
      box(doc, 118.8, rowY, 443.0, 14);
      cellText(doc, 118.8, rowY, 443.0, 14, r.value, { color: BLACK });
    } else {
      box(doc, 35.8, rowY, 83.0, 14, BLACK);
      cellText(doc, 35.8, rowY, 83.0, 14, r.labelLeft);
      box(doc, 118.8, rowY, 182.1, 14);
      cellText(doc, 118.8, rowY, 182.1, 14, r.valueLeft, { color: BLACK });
      box(doc, 300.9, rowY, 67.0, 14, BLACK);
      cellText(doc, 300.9, rowY, 67.0, 14, r.labelRight);
      box(doc, 367.9, rowY, 193.9, 14);
      cellText(doc, 367.9, rowY, 193.9, 14, r.valueRight, { color: BLACK });
    }
    rowY += 16.8;
  }

  const HEADER_Y = 252.2;
  const HEADER_H = 13.3;
  const colX = [35.8, 85.4, 300.9, 367.9, 427.8, 474.6];
  const colW = [49.6, 215.5, 67.0, 59.9, 46.8, 87.2];
  const ROW_H = 13.2;

  const pageHeight = doc.internal.pageSize.getHeight();
  const bottomStackHeight = 598.2;
  const lastPageLimit = pageHeight - bottomStackHeight - 10;
  const fullPageLimit = pageHeight - 30;

  const drawTableHeaderAt = (y: number): void => {
    box(doc, colX[0], y, colW[0], HEADER_H, BLACK);
    cellText(doc, colX[0], y, colW[0], HEADER_H, "CÓDIGO");
    box(doc, colX[1], y, colW[1], HEADER_H, BLACK);
    cellText(doc, colX[1], y, colW[1], HEADER_H, "PRODUCTO");
    box(doc, colX[2], y, colW[2], HEADER_H, BLACK);
    cellText(doc, colX[2], y, colW[2], HEADER_H, "COLOR");
    box(doc, colX[3], y, colW[3], HEADER_H, BLACK);
    cellText(doc, colX[3], y, colW[3], HEADER_H, "VALOR UNIDAD", { align: "right" });
    box(doc, colX[4], y, colW[4], HEADER_H, BLACK);
    cellText(doc, colX[4], y, colW[4], HEADER_H, "CANTIDAD", { align: "center" });
    box(doc, colX[5], y, colW[5], HEADER_H, BLACK);
    cellText(doc, colX[5], y, colW[5], HEADER_H, "TOTAL", { align: "right" });
  };

  const productRowH = (p: { name: string; color?: string }): number => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.4);
    const nameLines: string[] = doc.splitTextToSize(p.name, colW[1] - 6);
    const colorLines: string[] = doc.splitTextToSize(p.color || "-", colW[2] - 6);
    const maxLines = Math.max(nameLines.length, colorLines.length, 1);
    return Math.max(ROW_H, 7 + maxLines * 8.4);
  };

  const drawProductRowAt = (p: { code: string; name: string; color: string; quantity: number; unitPrice: number }, y: number): number => {
    const rowH = productRowH(p);

    box(doc, colX[0], y, colW[0], rowH);
    cellText(doc, colX[0], y, colW[0], rowH, p.code, { color: BLACK });

    box(doc, colX[1], y, colW[1], rowH);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.4);
    doc.setTextColor(...BLACK);
    const nameLines: string[] = doc.splitTextToSize(p.name, colW[1] - 6);
    nameLines.forEach((line, idx) => {
      doc.text(line, colX[1] + 3, y + 9.5 + idx * 8.4);
    });

    box(doc, colX[2], y, colW[2], rowH);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.4);
    doc.setTextColor(...BLACK);
    const colorLines: string[] = doc.splitTextToSize(p.color || "-", colW[2] - 6);
    colorLines.forEach((line, idx) => {
      doc.text(line, colX[2] + 3, y + 9.5 + idx * 8.4);
    });

    box(doc, colX[3], y, colW[3], rowH);
    cellText(doc, colX[3], y, colW[3], rowH, fmt(p.unitPrice), {
      color: BLACK,
      align: "right",
    });

    box(doc, colX[4], y, colW[4], rowH);
    cellText(doc, colX[4], y, colW[4], rowH, String(p.quantity), {
      color: BLACK,
      align: "center",
    });

    box(doc, colX[5], y, colW[5], rowH);
    cellText(doc, colX[5], y, colW[5], rowH, fmt(p.quantity * p.unitPrice), {
      color: BLACK,
      align: "right",
    });

    return rowH;
  };

  drawTableHeaderAt(HEADER_Y);
  let prodY = HEADER_Y + HEADER_H;
  let rowIndex = 0;
  let needsTableHeader = false;

  while (rowIndex < products.length) {
    if (needsTableHeader) {
      doc.addPage();
      drawTableHeaderAt(HEADER_Y);
      prodY = HEADER_Y + HEADER_H;
      needsTableHeader = false;
    }

    let remainingH = 0;
    for (let j = rowIndex; j < products.length; j++) {
      remainingH += productRowH(products[j]);
    }
    const budget = prodY + remainingH <= lastPageLimit ? lastPageLimit : fullPageLimit;

    while (rowIndex < products.length && prodY + productRowH(products[rowIndex]) <= budget) {
      prodY += drawProductRowAt(products[rowIndex], prodY);
      rowIndex++;
    }

    if (rowIndex < products.length) needsTableHeader = true;
  }

  const blockY = prodY;
  const totalsRows: Array<[string, string, boolean]> = [
    ["SUBTOTAL", fmt(subtotal), false],
    ["DESC.", "-", true],
    ["NETO", fmt(neto), false],
    [ivaLabel(moneda), fmt(iva), false],
    ["TOTAL", fmt(total), false],
  ];
  let ty = blockY;
  for (let i = 0; i < totalsRows.length; i++) {
    const [label, value, boldValue] = totalsRows[i];
    const isLast = i === totalsRows.length - 1;
    const fill = isLast ? GRAY_VLIGHT : undefined;
    box(doc, colX[4], ty, colW[4], ROW_H, fill);
    cellText(doc, colX[4], ty, colW[4], ROW_H, label, { color: BLACK, bold: true });
    box(doc, colX[5], ty, colW[5], ROW_H, fill);
    cellText(doc, colX[5], ty, colW[5], ROW_H, value, {
      color: BLACK,
      align: "right",
      bold: boldValue,
    });
    ty += ROW_H;
  }

  const totalsBlockHeight = totalsRows.length * ROW_H;
  const nextSectionY = blockY + totalsBlockHeight + 10;

  let gy = nextSectionY;
  box(doc, 35.8, gy, 526.7, 11.8, GRAY_MED);
  cellText(doc, 35.8, gy, 526.7, 11.8, "GESTIÓN DE ENTREGA / DESPACHO", { align: "center" });

  const fechaDespacho = fechaPdf(item.fechaDespacho || (item.fechaEntrega !== "POR DEFINIR" ? item.fechaEntrega : ""));
  const direccionDespachoCompleta = buildFullAddress(
    (item.direccionDespacho || item.clientAddress) as string | undefined,
    (item.ubicacion || item.clientComuna) as string | undefined,
  ).toUpperCase();
  const formaEntrega = text(item.formaEntrega).toUpperCase();
  const contactoDespacho = text(item.contactoDespacho || contact).toUpperCase();
  const valorDespacho = (() => {
    if (item.valorDespacho === undefined || item.valorDespacho === null || item.valorDespacho === "") return "-";
    if (typeof item.valorDespacho === "number") return fmt(item.valorDespacho);
    const str = String(item.valorDespacho).trim();
    if (!str || str === "-") return "-";
    const digitsOnly = str.replace(/[^\d]/g, "");
    const isPurelyText = /[a-zA-ZáéíóúÁÉÍÓÚñÑ]{3,}/.test(str.replace(/clp/i, ""));
    if (!isPurelyText && digitsOnly.length > 0) {
      const num = parseInt(digitsOnly, 10);
      if (!isNaN(num)) return fmt(num);
    }
    return str.toUpperCase();
  })();

  const gestRows: Array<
    | { type: "split"; labelLeft: string; valueLeft: string; labelRight: string; valueRight: string }
    | { type: "full"; label: string; value: string }
  > = [
    { type: "split", labelLeft: "FECHA DESPACHO", valueLeft: fechaDespacho, labelRight: "FORMA DE ENTREGA", valueRight: formaEntrega },
    { type: "split", labelLeft: "VALOR DESPACHO", valueLeft: valorDespacho, labelRight: "CONTACTO", valueRight: contactoDespacho },
    { type: "full", label: "DIRECCIÓN", value: direccionDespachoCompleta },
  ];
  gy += 11.8;
  for (const r of gestRows) {
    if (r.type === "full") {
      box(doc, 35.8, gy, 83.0, 13.3, GRAY_MED);
      cellText(doc, 35.8, gy, 83.0, 13.3, r.label);
      box(doc, 118.8, gy, 443.0, 13.3);
      cellText(doc, 118.8, gy, 443.0, 13.3, r.value, { color: BLACK });
    } else {
      box(doc, 35.8, gy, 83.0, 13.3, GRAY_MED);
      cellText(doc, 35.8, gy, 83.0, 13.3, r.labelLeft);
      box(doc, 118.8, gy, 180.0, 13.3);
      cellText(doc, 118.8, gy, 180.0, 13.3, r.valueLeft, { color: BLACK });
      box(doc, 298.8, gy, 83.0, 13.3, GRAY_MED);
      cellText(doc, 298.8, gy, 83.0, 13.3, r.labelRight);
      box(doc, 381.8, gy, 180.0, 13.3);
      cellText(doc, 381.8, gy, 180.0, 13.3, r.valueRight, { color: BLACK });
    }
    gy += 13.3;
  }

  let payY = gy + 8;
  box(doc, 35.8, payY, 526.7, 14, BLACK);
  cellText(doc, 35.8, payY, 526.7, 14, "REGISTRO DE PAGOS", { align: "center" });

  const payCols: Array<{ x: number; w: number; label: string; fill?: RGB }> = [
    { x: 35.8, w: 83.0, label: "FECHA", fill: BLACK },
    { x: 118.8, w: 182.1, label: "MONTO" },
    { x: 300.9, w: 67.0, label: "FORMA DE PAGO" },
    { x: 367.9, w: 106.7, label: "B. EMPRESA", fill: BLACK },
    { x: 474.6, w: 87.2, label: "OBSERVACIÓN", fill: BLACK },
  ];
  const payHeaderY = payY + 14;
  const payHeaderH = 13.9;
  for (const col of payCols) {
    box(doc, col.x, payHeaderY, col.w, payHeaderH, col.fill);
    cellText(doc, col.x, payHeaderY, col.w, payHeaderH, col.label, {
      color: col.fill === BLACK ? WHITE : BLACK,
      bold: true,
    });
  }

  const rawPagos = Array.isArray(item.pagos) ? item.pagos : [];
  const totalAbonado = rawPagos.length > 0
    ? rawPagos.reduce((sum, p) => sum + (Number(p?.monto) || 0), 0)
    : (Number(item.saldoAbonado) || 0);
  const saldoPendiente = Math.max(0, total - totalAbonado);
  const numeroFactura = text(item.numeroFactura).toUpperCase();

  let py = payHeaderY + payHeaderH;
  const numRows = Math.max(2, rawPagos.length);
  for (let i = 0; i < numRows; i++) {
    const p = rawPagos[i];
    const fechaPago = p ? fechaPdf(p.fecha) : "";
    const montoPago = p && p.monto !== undefined && p.monto !== null && !isNaN(Number(p.monto)) && Number(p.monto) > 0 ? fmt(Number(p.monto)) : "";
    const formaPago = p ? text(p.formaPago).toUpperCase() : "";
    const bancoPago = p
      ? text(p.bancoEmpresa === "Otro" ? (p.bancoEmpresaOtro || "Otro") : p.bancoEmpresa).toUpperCase()
      : "";
    const obsPago = p ? text(p.observacion).toUpperCase() : "";

    box(doc, payCols[0].x, py, payCols[0].w, 13.3);
    if (fechaPago) cellText(doc, payCols[0].x, py, payCols[0].w, 13.3, fechaPago, { color: BLACK });

    box(doc, payCols[1].x, py, payCols[1].w, 13.3);
    if (montoPago) cellText(doc, payCols[1].x, py, payCols[1].w, 13.3, montoPago, { color: BLACK, align: "right", bold: true });

    box(doc, payCols[2].x, py, payCols[2].w, 13.3);
    if (formaPago) cellText(doc, payCols[2].x, py, payCols[2].w, 13.3, formaPago, { color: BLACK });

    box(doc, payCols[3].x, py, payCols[3].w, 13.3);
    if (bancoPago) cellText(doc, payCols[3].x, py, payCols[3].w, 13.3, bancoPago, { color: BLACK });

    box(doc, payCols[4].x, py, payCols[4].w, 13.3);
    if (obsPago) cellText(doc, payCols[4].x, py, payCols[4].w, 13.3, obsPago, { color: BLACK });

    py += 13.3;
  }

  box(doc, 35.8, py, 83.0, 13.9, BLACK);
  cellText(doc, 35.8, py, 83.0, 13.9, "SALDO ABONADO");
  box(doc, 118.8, py, 182.1, 13.9);
  cellText(doc, 118.8, py, 182.1, 13.9, fmt(totalAbonado), { color: BLACK, align: "right", bold: true });
  box(doc, 300.9, py, 67.0, 13.9, BLACK);
  cellText(doc, 300.9, py, 67.0, 13.9, "SALDO PENDIENTE");
  box(doc, 367.9, py, 193.9, 13.9);
  cellText(doc, 367.9, py, 193.9, 13.9, fmt(saldoPendiente), { color: BLACK, align: "right", bold: true });

  const totalRowY = py + 13.9;
  box(doc, 35.8, totalRowY, 83.0, 14, BLACK);
  cellText(doc, 35.8, totalRowY, 83.0, 14, "TOTAL");
  box(doc, 118.8, totalRowY, 182.1, 14);
  cellText(doc, 118.8, totalRowY, 182.1, 14, fmt(total), {
    color: BLACK,
    align: "right",
    bold: true,
  });
  box(doc, 300.9, totalRowY, 67.0, 14, BLACK);
  cellText(doc, 300.9, totalRowY, 67.0, 14, "N° FACTURA");
  box(doc, 367.9, totalRowY, 193.9, 14);
  cellText(doc, 367.9, totalRowY, 193.9, 14, numeroFactura, { color: BLACK, align: "right", bold: true });

  let eqY = totalRowY + 14 + 8;
  box(doc, 35.8, eqY, 526.7, 14, GRAY_MED);
  cellText(doc, 35.8, eqY, 526.7, 14, "REGISTRO DE EQUIPO", { align: "center" });

  const eqRows: Array<[string, string, string, string]> = [
    ["N° DE SERIE EQUIPO", text(item.numeroSerie).toUpperCase(), "GARANTÍA", text(item.garantia, "1 AÑO").toUpperCase()],
  ];
  let ey = eqY + 14;
  for (const [labelLeft, valueLeft, labelRight, valueRight] of eqRows) {
    box(doc, 35.8, ey, 83.0, 13.2, GRAY_MED);
    cellText(doc, 35.8, ey, 83.0, 13.2, labelLeft);
    box(doc, 118.8, ey, 182.1, 13.2);
    cellText(doc, 118.8, ey, 182.1, 13.2, valueLeft, { color: BLACK });
    box(doc, 300.9, ey, 67.0, 13.2, GRAY_MED);
    cellText(doc, 300.9, ey, 67.0, 13.2, labelRight);
    box(doc, 367.9, ey, 193.9, 13.2);
    cellText(doc, 367.9, ey, 193.9, 13.2, valueRight, { color: BLACK });
    ey += 13.2;
  }

  let legalY = ey + 8;
  box(doc, 35.8, legalY, 526.7, 46, GRAY_LIGHT);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.2);
  doc.setTextColor(...BLACK);
  const legalParagraphs = [
    "LA FÁBRICA POSEE PLAZOS DE ENTREGA DE 20-25 DÍAS QUE PUEDEN VARIAR 5 DÍAS HÁBILES, EN CONSECUENCIA DE LOS PLAZOS DE ENTREGA DE COMPONENTES ESPECIALES DE PROVEEDORES NACIONALES E INTERNACIONALES.",
    "LOS MOLINOS A MARTILLO REQUIEREN CONTAR CON UNA INSTALACIÓN ELÉCTRICA PREVIA DE 16 AMPERES, O UN AUTOMÁTICO CON GUARDAMOTOR DE 10 AMPERES EXCLUSIVO PARA EL EQUIPO.",
  ];
  let ly = legalY + 11;
  for (const paragraph of legalParagraphs) {
    const wrapped = doc.splitTextToSize(paragraph, 480) as string[];
    for (const line of wrapped) {
      if (ly > legalY + 42) break;
      doc.text(line, 299, ly, { align: "center" });
      ly += 9.2;
    }
  }

  let impBoxY = legalY + 46 + 6;
  box(doc, 35.8, impBoxY, 526.7, 24, GRAY_LIGHT);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.2);
  doc.setTextColor(...BLACK);
  const impPrefix = "IMPORTANTE: ";
  const impPrefixWidth = doc.getTextWidth(impPrefix) + 2.5;
  doc.text(impPrefix, 42, impBoxY + 12);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.2);
  const importanteText =
    "PARA HACER EFECTIVA LA GARANTÍA DE NUESTRAS MÁQUINAS, ES REQUISITO INDISPENSABLE QUE EL EQUIPO SEA TRASLADADO A NUESTRA FÁBRICA.";
  const importanteWrapped = doc.splitTextToSize(importanteText, 440) as string[];
  let impY = impBoxY + 12;
  for (const line of importanteWrapped) {
    doc.text(line, 42 + impPrefixWidth, impY);
    impY += 9.2;
  }

  let companyBoxY = impBoxY + 24 + 6;
  box(doc, 35.8, companyBoxY, 265.8, 66.2, GRAY_LIGHT);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.4);
  doc.setTextColor(...BLACK);
  doc.text("DATOS EMPRESA:", 42, companyBoxY + 11);

  const leftCompanyItems: Array<{ text: string; isBold?: boolean }> = [
    { text: companyName, isBold: true },
    { text: `RUT: ${companyTaxId}` },
    { text: `GIRO: ${companyGiro}` },
    { text: `CASA MATRIZ: ${companyAddress}` },
  ];

  let curYLeft = companyBoxY + 21;
  leftCompanyItems.forEach((item) => {
    doc.setFont("helvetica", item.isBold ? "bold" : "normal");
    doc.setFontSize(item.isBold ? 7.2 : 6.6);
    doc.setTextColor(...BLACK);
    const wrapped: string[] = doc.splitTextToSize(item.text, 250);
    wrapped.forEach((subLine) => {
      if (curYLeft <= companyBoxY + 62) {
        doc.text(subLine, 42, curYLeft);
        curYLeft += 9.5;
      }
    });
  });

  box(doc, 300.9, companyBoxY, 260.9, 66.2, GRAY_LIGHT);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.4);
  doc.setTextColor(...BLACK);
  doc.text("CUENTA BANCARIA:", 308, companyBoxY + 11);

  const rightCompanyItems: Array<{ text: string; isBold?: boolean }> = [
    { text: companyName, isBold: true },
    { text: `RUT: ${companyTaxId}` },
    { text: companyBank },
    { text: companyAccount },
    { text: companyEmail },
  ];

  let curYRight = companyBoxY + 21;
  rightCompanyItems.forEach((item) => {
    doc.setFont("helvetica", item.isBold ? "bold" : "normal");
    doc.setFontSize(item.isBold ? 7.2 : 6.6);
    doc.setTextColor(...BLACK);
    const wrapped: string[] = doc.splitTextToSize(item.text, 245);
    wrapped.forEach((subLine) => {
      if (curYRight <= companyBoxY + 62) {
        doc.text(subLine, 308, curYRight);
        curYRight += 9.5;
      }
    });
  });

  let bottomY = companyBoxY + 66.2 + 14;
  doc.setFont("times", "bold");
  doc.setFontSize(8.4);
  doc.setTextColor(...BLACK);
  doc.text("17 AÑOS DE EXPERIENCIA, MÁXIMA CALIDAD", 306, bottomY, { align: "center" });

  bottomY += 15;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.4);
  doc.text("OBSERVACIONES DE ENTREGA Y COMPROMISO:", 37.9, bottomY);
  bottomY += 4;
  box(doc, 36.5, bottomY, 525.3, 50);
  if (message) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.8);
    doc.setTextColor(...BLACK);
    const obsLines: string[] = doc.splitTextToSize(message, 510);
    let my = bottomY + 12;
    for (const line of obsLines) {
      if (my > bottomY + 44) break;
      doc.text(line, 42, my);
      my += 9.5;
    }
  }

  let firmaY = bottomY + 50 + 28;
  doc.setDrawColor(...BLACK);
  doc.setLineWidth(0.6);
  doc.line(167.9, firmaY + 24, 423.2, firmaY + 24);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.4);
  doc.text("FIRMA CLIENTE. RECIBÍ CONFORME EL EQUIPO Y CAPACITACIÓN", 306, firmaY + 34, {
    align: "center",
  });

  const blob = doc.output("blob");
  const fileName = nombreArchivoOt(item, moneda);
  const url = URL.createObjectURL(blob);

  void guardarPdfEnBackup("OT", fileName, blob);

  return { blob, fileName, url, item };
}

/** Descarga un PDF de OT generado. */
export function descargarOtPdf(pdf: OtPdf): void {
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

/** Libera la URL temporal de un PDF de OT que ya no se necesita. */
export function liberarOtPdf(pdf: OtPdf): void {
  URL.revokeObjectURL(pdf.url);
}

/** Fingerprint del contenido de la OT para saber si un PDF guardado sigue vigente. */
function otFingerprint(item: SolicitudRemota, moneda: Moneda): string {
  const productos = (Array.isArray(item.products) ? item.products : [])
    .map((product) => {
      const record = product && typeof product === "object"
        ? (product as Record<string, unknown>)
        : {};
      const line = otLineItem(product, moneda, item.moneda);
      return [
        record.productId ?? record.id ?? "",
        line.code,
        line.name,
        line.color,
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
    v: "layout_v15",
    id: String(item.id),
    folio: item.folio,
    folioOt: item.folioOt,
    fechaEmision: documentFecha(item),
    moneda,
    name: item.clientName,
    rut: item.clientRut,
    address: item.clientAddress,
    comuna: item.clientComuna,
    message: item.message,
    estado: item.estado,
    fechaEntrega: item.fechaEntrega,
    fechaDespacho: item.fechaDespacho,
    formaEntrega: item.formaEntrega,
    ubicacion: item.ubicacion,
    direccionDespacho: item.direccionDespacho,
    contactoDespacho: item.contactoDespacho,
    valorDespacho: item.valorDespacho,
    pagos: item.pagos,
    saldoAbonado: item.saldoAbonado,
    numeroFactura: item.numeroFactura,
    capacitacion: item.capacitacion,
    garantia: item.garantia,
    numeroSerie: item.numeroSerie,
    actividad: item.actividad || item.activity,
    productos,
  });
}

/** Caché en memoria: reutiliza el PDF de OT si el contenido no cambió. */
const otPdfCache = new Map<string, { fingerprint: string; pdf: OtPdf }>();
/** Tope de PDFs en memoria: los más viejos se liberan para no acumular. */
const OT_PDF_CACHE_MAX = 12;

/** Guarda en la caché en memoria liberando la URL del PDF reemplazado. */
function cacheOtPdf(
  key: string,
  value: { fingerprint: string; pdf: OtPdf },
): void {
  const previo = otPdfCache.get(key);
  if (previo && previo.pdf !== value.pdf) {
    URL.revokeObjectURL(previo.pdf.url);
  }
  otPdfCache.delete(key);
  otPdfCache.set(key, value);

  while (otPdfCache.size > OT_PDF_CACHE_MAX) {
    const oldest = otPdfCache.keys().next().value;
    if (!oldest) break;
    const entrada = otPdfCache.get(oldest);
    otPdfCache.delete(oldest);
    if (entrada) URL.revokeObjectURL(entrada.pdf.url);
  }
}

/**
 * Genera (o reutiliza) el PDF de una Orden de Trabajo. Si ya existe para el
 * mismo contenido, devuelve el guardado sin regenerarlo. La caché es persistente
 * (IndexedDB): sobrevive reinicios de la app.
 */
export async function obtenerOrdenTrabajoPdf(
  item: SolicitudRemota,
  moneda: Moneda = "CLP",
): Promise<{ pdf: OtPdf; cacheado: boolean }> {
  if (getCatalogo().length === 0) {
    try {
      await loadCatalogo();
    } catch {
      /* el fingerprint usará los precios guardados en la línea */
    }
  }
  const finger = otFingerprint(item, moneda);
  const cacheKey = `ot:${item.id}:${moneda}`;

  const cached = otPdfCache.get(cacheKey);
  if (cached && cached.fingerprint === finger) {
    return { pdf: cached.pdf, cacheado: true };
  }

  const persistedBlob = await readCachedPdf(cacheKey, finger);
  if (persistedBlob) {
    const pdf: OtPdf = {
      blob: persistedBlob,
      fileName: nombreArchivoOt(item, moneda),
      url: URL.createObjectURL(persistedBlob),
      item,
    };
    otPdfCache.set(cacheKey, { fingerprint: finger, pdf });
    void guardarPdfEnBackup("OT", pdf.fileName, persistedBlob);
    return { pdf, cacheado: true };
  }

  const pdf = await generarOtPdf(item, moneda);
  cacheOtPdf(cacheKey, { fingerprint: finger, pdf });
  void writeCachedPdf(cacheKey, finger, pdf.blob);
  return { pdf, cacheado: false };
}

/** Invalida el PDF de OT cacheado (tras edición). */
export function invalidarOrdenTrabajoPdf(id: string): void {
  for (const moneda of ["CLP", "USD"] as const) {
    const key = `ot:${id}:${moneda}`;
    const entrada = otPdfCache.get(key);
    if (entrada) URL.revokeObjectURL(entrada.pdf.url);
    otPdfCache.delete(key);
    void deleteCachedPdf(key);
  }
  otPdfCache.delete(`ot:${id}`);
  void deleteCachedPdf(`ot:${id}`);
}

export { generarOtPdf as generarOrdenTrabajoPdf };
