import { invoke, isTauri } from "../lib/runtime";
import { previsualizarExcelProductos } from "../lib/web-api";
import { getCatalogo, getPrecioLocal } from "../services/catalog";
import {
  importarProductos,
  parseImportJson,
  previewImportacion,
} from "../services/productos-import";
import { showConfirmDialog } from "./confirm-dialog";
import { conLoader } from "./loader";
import { openPdfViewer } from "./pdf-viewer";
import { catalogoLabel, productCategory } from "./productos-format";
import { showToast } from "./toast";
import { crearCatalogoPng } from "./productos-png";
import { elegirMonedaExportacion } from "./pdf-currency";

export function importarExcel(): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".xlsx";
  input.style.display = "none";
  document.body.appendChild(input);

  input.addEventListener("change", () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;

    void (async () => {
      try {
        const preview = await conLoader(
          previsualizarExcelProductos(file),
          "Leyendo Excel…",
        );

        if (!preview.ok || !preview.data) {
          showToast({
            title: "No se pudo leer el Excel",
            message: preview.error ?? "Revisa el archivo e inténtalo de nuevo.",
            tone: "error",
            icon: "close",
          });
          return;
        }

        const parsed = parseImportJson(preview.data.items);

        if (parsed.rows.length === 0) {
          showToast({
            title: "Sin productos válidos",
            message: parsed.errors[0]?.message ?? "El Excel no contiene filas con id y nombre.",
            tone: "warning",
            icon: "information",
          });
          return;
        }

        const { nuevos, actualizan } = previewImportacion(parsed.rows);
        const omitidas = parsed.errors.length;
        const detalleErrores = parsed.errors
          .slice(0, 2)
          .map((error) => `${error.name || error.id}: ${error.message}`)
          .join(" · ");
        const confirmado = await showConfirmDialog({
          title: "Importar Excel",
          message:
            `${parsed.rows.length} productos en “${preview.data.sheet}” · ${nuevos} nuevos · ${actualizan} actualizarán precio y serie.` +
            (omitidas > 0
              ? ` · ${omitidas} fila(s) omitida(s): ${detalleErrores}`
              : ""),
          confirmText: "Importar",
          cancelText: "Cancelar",
          tone: omitidas > 0 ? "warning" : "info",
          icon: "box",
        });

        if (!confirmado) return;

        const resumen = await conLoader(importarProductos(parsed.rows), "Importando productos…");
        showToast({
          title: resumen.failed.length === 0 ? "Importación completada" : "Importación con errores",
          message:
            resumen.failed.length === 0
              ? `${resumen.created} creados · ${resumen.updated} actualizados (de ${resumen.total}).`
              : `${resumen.created} creados · ${resumen.updated} actualizados · ${resumen.failed.length} fallaron.`,
          tone: resumen.failed.length === 0 ? "success" : "warning",
          icon: resumen.failed.length === 0 ? "check" : "information",
          durationMs: 8000,
        });
      } catch {
        showToast({
          title: "Excel inválido",
          message: "No se pudo interpretar el archivo.",
          tone: "error",
          icon: "close",
        });
      }
    })();
  });

  input.click();
}

export function importarJson(): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".json,application/json";
  input.style.display = "none";
  document.body.appendChild(input);

  input.addEventListener("change", () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;

    void (async () => {
      try {
        const text = await file.text();
        const body: unknown = JSON.parse(text);
        const parsed = parseImportJson(body);

        if (parsed.rows.length === 0) {
          showToast({
            title: "No hay productos válidos",
            message: parsed.errors[0]?.message ?? "El JSON no contiene filas con id y nombre.",
            tone: "warning",
            icon: "information",
          });
          return;
        }

        const { nuevos, actualizan } = previewImportacion(parsed.rows);
        const omitidas = parsed.errors.length;
        const detalleErrores = parsed.errors
          .slice(0, 2)
          .map((error) => `${error.name || error.id}: ${error.message}`)
          .join(" · ");

        const confirmado = await showConfirmDialog({
          title: "Importar productos",
          message:
            `${parsed.rows.length} productos en el archivo · ${nuevos} nuevos · ${actualizan} actualizarán precio y serie. Se aplica la misma lógica de la web (catálogo/categoría automáticos).` +
            (omitidas > 0
              ? ` · ${omitidas} fila(s) omitida(s): ${detalleErrores}`
              : ""),
          confirmText: "Importar",
          cancelText: "Cancelar",
          tone: omitidas > 0 ? "warning" : "info",
          icon: "box",
        });

        if (!confirmado) return;

        const resumen = await importarProductos(parsed.rows);

        if (resumen.failed.length === 0) {
          showToast({
            title: "Importación completada",
            message: `${resumen.created} creados · ${resumen.updated} actualizados (de ${resumen.total}).`,
            tone: "success",
            icon: "check",
            durationMs: 8000,
          });
        } else {
          showToast({
            title: "Importación con errores",
            message: `${resumen.created} creados · ${resumen.updated} actualizados · ${resumen.failed.length} fallaron (ej: ${resumen.failed[0]?.message ?? "desconocido"}).`,
            tone: "warning",
            icon: "information",
            durationMs: 12000,
          });
        }
      } catch {
        showToast({
          title: "JSON inválido",
          message: "El archivo no es un JSON válido o tiene un formato inesperado.",
          tone: "error",
          icon: "close",
        });
      }
    })();
  });

  input.click();
}

async function exportFileWithSaveDialog(
  blob: Blob,
  defaultName: string,
  description: string,
  mimeType: string,
  extension: string,
  itemCount: number,
  onClick?: () => void,
): Promise<void> {
  if (isTauri()) {
    try {
      const path = await invoke<string | null>("save_catalog_export", {
        fileName: defaultName,
        base64Data: await blobToBase64(blob),
      });
      if (!path) return;
      const name = path.split(/[\\/]/).pop();
      showToast({
        title: "Guardado exitosamente",
        message: `Se exportaron ${itemCount} producto(s) en "${name}". Haz clic para ver el archivo en su carpeta.`,
        tone: "success",
        icon: "check",
        durationMs: 10000,
        mergeKey: `catalogo:${path}`,
        onClick: () => {
          void invoke("reveal_in_folder", { path }).catch(() => {
            showToast({
              title: "No se pudo abrir la carpeta",
              message: `El archivo se guardó en ${path}`,
              tone: "warning",
              icon: "information",
            });
          });
        },
      });
    } catch (error) {
      showToast({
        title: "No se pudo guardar el catálogo",
        message: String(error),
        tone: "error",
        icon: "close",
      });
    }
    return;
  }

  const clickHint = onClick ? " Haz clic en la notificación para abrir el archivo." : "";

  if ("showSaveFilePicker" in window) {
    try {
      const handle = await (window as any).showSaveFilePicker({
        suggestedName: defaultName,
        types: [
          {
            description,
            accept: { [mimeType]: [`.${extension}`] },
          },
        ],
      });

      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();

      const savedName = handle.name || defaultName;

      showToast({
        title: "Guardado exitosamente",
        message: `Se exportaron ${itemCount} producto(s) en "${savedName}".${clickHint}`,
        tone: "success",
        icon: "check",
        durationMs: 10000,
        onClick,
      });
      return;
    } catch (err: any) {
      if (err?.name === "AbortError") {
        return; // El usuario canceló la selección de carpeta
      }
    }
  }

  // Fallback descarga normal
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.setAttribute("href", url);
  link.setAttribute("download", defaultName);
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);

  showToast({
    title: "Catálogo exportado",
    message: `Se descargó "${defaultName}" (${itemCount} productos).${clickHint}`,
    tone: "success",
    icon: "check",
    durationMs: 10000,
    onClick,
  });
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function exportarJson(): Promise<void> {
  const productos = getCatalogo();
  if (productos.length === 0) {
    showToast({
      title: "Sin productos",
      message: "No hay productos disponibles para exportar.",
      tone: "warning",
      icon: "information",
    });
    return;
  }

  const jsonText = JSON.stringify(productos, null, 2);
  const blob = new Blob([jsonText], { type: "application/json" });
  const fechaStr = new Date().toISOString().slice(0, 10);
  const fileName = `catalogo_productos_${fechaStr}.json`;

  await exportFileWithSaveDialog(blob, fileName, "Archivo JSON", "application/json", "json", productos.length);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export async function exportarExcel(): Promise<void> {
  const productos = getCatalogo();
  if (productos.length === 0) {
    showToast({
      title: "Sin productos",
      message: "No hay productos disponibles para exportar.",
      tone: "warning",
      icon: "information",
    });
    return;
  }

  const headers = ["ID", "Nombre / Modelo", "Familia / Catálogo", "Categoría", "Moneda", "Precio"];

  const headerCells = headers
    .map((h) => `<Cell ss:StyleID="Header"><Data ss:Type="String">${escapeXml(h)}</Data></Cell>`)
    .join("");

  const rowsXml = productos
    .map((p) => {
      const id = String(p.id ?? "");
      const nombre = String(p.name ?? p.nombre ?? "");
      const modelo = String(p.modelo ?? "");
      const nombreCompleto = nombre + (modelo ? ` (${modelo})` : "");
      const catalog = catalogoLabel(p);
      const categoria = productCategory(p);
      const moneda = String(p.moneda ?? "CLP");
      const precio = getPrecioLocal(p);

      return `<Row>
        <Cell><Data ss:Type="String">${escapeXml(id)}</Data></Cell>
        <Cell><Data ss:Type="String">${escapeXml(nombreCompleto)}</Data></Cell>
        <Cell><Data ss:Type="String">${escapeXml(catalog)}</Data></Cell>
        <Cell><Data ss:Type="String">${escapeXml(categoria)}</Data></Cell>
        <Cell><Data ss:Type="String">${escapeXml(moneda)}</Data></Cell>
        <Cell ss:StyleID="Money"><Data ss:Type="Number">${precio}</Data></Cell>
      </Row>`;
    })
    .join("");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:html="http://www.w3.org/TR/REC-html40">
 <Styles>
  <Style ss:ID="Header">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
   <Font ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#E85D04" ss:Pattern="Solid"/>
  </Style>
  <Style ss:ID="Money">
   <NumberFormat ss:Format="&quot;$&quot;#,##0"/>
  </Style>
 </Styles>
 <Worksheet ss:Name="Catálogo">
  <Table>
   <Column ss:Width="14"/>
   <Column ss:Width="55"/>
   <Column ss:Width="45"/>
   <Column ss:Width="28"/>
   <Column ss:Width="10"/>
   <Column ss:Width="16"/>
   <Row ss:Height="18">${headerCells}</Row>
   ${rowsXml}
  </Table>
 </Worksheet>
</Workbook>`;

  const blob = new Blob([xml], { type: "application/vnd.ms-excel;charset=utf-8" });
  const fechaStr = new Date().toISOString().slice(0, 10);
  const fileName = `catalogo_fica_${fechaStr}.xls`;

  await exportFileWithSaveDialog(
    blob,
    fileName,
    "Documento Excel",
    "application/vnd.ms-excel",
    "xls",
    productos.length,
  );
}

export async function exportarPng(): Promise<void> {
  const productos = getCatalogo();
  if (!productos.length) {
    showToast({ title: "Catálogo vacío", message: "No hay productos para exportar.", tone: "warning", icon: "information" });
    return;
  }

  try {
    const moneda = await elegirMonedaExportacion("PNG");
    if (!moneda) return;
    const blob = await conLoader(crearCatalogoPng(productos, moneda), "Generando catálogo PNG…");
    const nombre = `catalogo_fica_${moneda}_${new Date().toISOString().slice(0, 10)}.png`;
    await exportFileWithSaveDialog(blob, nombre, "Imagen PNG", "image/png", "png", productos.length);
  } catch {
    showToast({
      title: "No se pudo exportar el PNG",
      message: "No se pudo generar o guardar la imagen completa. Prueba exportar como PDF.",
      tone: "error",
      icon: "close",
    });
  }
}

export async function exportarPdf(): Promise<void> {
  const productos = getCatalogo();
  if (productos.length === 0) {
    showToast({
      title: "Sin productos",
      message: "No hay productos disponibles para exportar.",
      tone: "warning",
      icon: "information",
    });
    return;
  }

  const { jsPDF } = await import("jspdf");

  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const fechaStr = new Date().toLocaleDateString("es-CL");

  // Header Banner
  doc.setFillColor(24, 28, 36);
  doc.rect(0, 0, pageWidth, 22, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text("FICA TOSTADORES — LISTADO DE PRECIOS Y PRODUCTOS", 12, 14);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text(`Fecha: ${fechaStr} · ${productos.length} items`, pageWidth - 12, 14, { align: "right" });

  let y = 30;

  // Table Headers
  doc.setFillColor(224, 90, 24);
  doc.rect(12, y - 5, pageWidth - 24, 8, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);

  doc.text("#", 14, y);
  doc.text("PRODUCTO / MODELO", 26, y);
  doc.text("CATÁLOGO / CATEGORÍA", 115, y);
  doc.text("MONEDA", 160, y);
  doc.text("PRECIO LISTA", pageWidth - 14, y, { align: "right" });

  y += 6;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);

  productos.forEach((p, idx) => {
    if (y > 280) {
      doc.addPage();
      y = 18;

      // Header on new page
      doc.setFillColor(224, 90, 24);
      doc.rect(12, y - 5, pageWidth - 24, 8, "F");
      doc.setTextColor(255, 255, 255);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.text("#", 14, y);
      doc.text("PRODUCTO / MODELO", 26, y);
      doc.text("CATÁLOGO / CATEGORÍA", 115, y);
      doc.text("MONEDA", 160, y);
      doc.text("PRECIO LISTA", pageWidth - 14, y, { align: "right" });

      y += 6;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
    }

    if (idx % 2 === 1) {
      doc.setFillColor(246, 248, 250);
      doc.rect(12, y - 4, pageWidth - 24, 7, "F");
    }

    doc.setTextColor(50, 50, 55);
    doc.text(String(idx + 1), 14, y);

    const nameStr = String(p.name ?? p.nombre ?? "—");
    const modeloStr = p.modelo ? ` (${p.modelo})` : "";
    const fullName = doc.splitTextToSize(`${nameStr}${modeloStr}`, 85)[0] ?? nameStr;
    doc.text(fullName, 26, y);

    const catStr = catalogoLabel(p);
    const subCatStr = productCategory(p);
    const catFull = doc.splitTextToSize(`${catStr} / ${subCatStr}`, 40)[0] ?? catStr;
    doc.text(catFull, 115, y);

    doc.text(String(p.moneda ?? "CLP"), 160, y);

    const precio = getPrecioLocal(p);
    const precioStr = precio ? `$${precio.toLocaleString()}` : "$0";
    doc.setTextColor(24, 28, 36);
    doc.setFont("helvetica", "bold");
    doc.text(precioStr, pageWidth - 14, y, { align: "right" });
    doc.setFont("helvetica", "normal");

    y += 7;
  });

  const pdfArrayBuffer = doc.output("arraybuffer");
  const blob = new Blob([pdfArrayBuffer], { type: "application/pdf" });
  const fileName = `catalogo_fica_${new Date().toISOString().slice(0, 10)}.pdf`;

  await exportFileWithSaveDialog(
    blob,
    fileName,
    "Documento PDF",
    "application/pdf",
    "pdf",
    productos.length,
    () =>
      openPdfViewer({
        blob,
        fileName,
        url: "",
        item: {} as never,
      }),
  );
}
