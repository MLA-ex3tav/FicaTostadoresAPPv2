import { invoke, isTauri } from "../lib/runtime";

export type DocumentCategory = "Cotizaciones" | "OT";

/**
 * Convierte un Blob a base64 de manera asíncrona sin bloquear la interfaz.
 */
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? "");
      const comma = dataUrl.indexOf(",");
      resolve(comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl);
    };
    reader.onerror = () =>
      reject(reader.error ?? new Error("No se pudo leer el archivo."));
    reader.readAsDataURL(blob);
  });
}

/**
 * Guarda un PDF generado en la carpeta de backup local, bajo la subcarpeta
 * correspondiente ('Cotizaciones' u 'OT').
 * Devuelve la ruta absoluta del archivo en disco si tuvo éxito, o null en entorno web / error.
 */
export async function guardarPdfEnBackup(
  category: DocumentCategory,
  fileName: string,
  blob: Blob,
): Promise<string | null> {
  if (!isTauri()) return null;
  try {
    const base64Data = await blobToBase64(blob);
    return await invoke<string>("save_pdf_document", {
      category,
      fileName,
      base64Data,
    });
  } catch (error) {
    console.error(`Error al guardar ${category}/${fileName} en carpeta de backup:`, error);
    return null;
  }
}

/**
 * Obtiene la ruta del directorio de una categoría ('Cotizaciones' | 'OT') o la raíz de backup.
 */
export async function obtenerCarpetaDocumentos(category?: DocumentCategory): Promise<string | null> {
  if (!isTauri()) return null;
  try {
    return await invoke<string>("get_documents_dir", { category: category ?? null });
  } catch (error) {
    console.error("Error al obtener ruta de carpeta de documentos:", error);
    return null;
  }
}

/**
 * Abre en el explorador de archivos la carpeta de Cotizaciones, OT o la raíz
 * del backup. Usa un comando nativo (no depende del alcance del plugin opener).
 */
export async function revelarCarpetaDocumentos(category?: DocumentCategory): Promise<void> {
  if (!isTauri()) return;

  const dirPath = await obtenerCarpetaDocumentos(category);
  if (dirPath) {
    await invoke("open_folder", { path: dirPath });
    return;
  }

  const dbPath = await invoke<string>("get_backup_dir");
  await invoke("reveal_in_folder", { path: dbPath });
}
