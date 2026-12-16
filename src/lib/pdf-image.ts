/**
 * Imágenes para los PDF.
 *
 * Las fotos de producto se reducen y se convierten a JPEG antes de incrustarlas:
 * un PNG de 2 MB puede dejar el PDF en decenas de MB, y el correo no lo admite.
 * Si la imagen no carga o el canvas queda contaminado por CORS, se omite en vez
 * de dejar la generación colgada.
 */

/** Lado mayor máximo (px) al incrustar una imagen. */
const DEFAULT_MAX_SIZE = 720;
/** Calidad JPEG (0–1). */
const DEFAULT_QUALITY = 0.82;
const DEFAULT_TIMEOUT_MS = 8000;

export interface ImageLimits {
  maxSize?: number;
  quality?: number;
  timeoutMs?: number;
}

/** Escala una imagen para que su lado mayor no supere `maxSize`. */
export function escalaImagen(
  width: number,
  height: number,
  maxSize: number = DEFAULT_MAX_SIZE,
): { width: number; height: number } {
  const ancho = Math.max(1, Math.round(Number(width) || 0));
  const alto = Math.max(1, Math.round(Number(height) || 0));
  const mayor = Math.max(ancho, alto);
  if (!Number.isFinite(maxSize) || maxSize <= 0 || mayor <= maxSize) {
    return { width: ancho, height: alto };
  }
  const factor = maxSize / mayor;
  return {
    width: Math.max(1, Math.round(ancho * factor)),
    height: Math.max(1, Math.round(alto * factor)),
  };
}

/** Convierte una URL en un data URL JPEG reducido, o null si no se puede. */
export function imageDataUrl(
  src: string,
  limits: ImageLimits = {},
): Promise<string | null> {
  const maxSize = limits.maxSize ?? DEFAULT_MAX_SIZE;
  const quality = limits.quality ?? DEFAULT_QUALITY;
  const timeoutMs = limits.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return new Promise((resolve) => {
    const limpio = String(src ?? "").trim();
    if (!limpio) {
      resolve(null);
      return;
    }

    let terminado = false;
    let timer: number | undefined;
    const terminar = (value: string | null): void => {
      if (terminado) return;
      terminado = true;
      if (timer !== undefined) window.clearTimeout(timer);
      resolve(value);
    };

    timer = window.setTimeout(() => terminar(null), timeoutMs);

    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      try {
        const { width, height } = escalaImagen(
          image.naturalWidth,
          image.naturalHeight,
          maxSize,
        );
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          terminar(null);
          return;
        }
        // Fondo blanco: el JPEG no tiene transparencia y las fotos van sobre papel.
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(image, 0, 0, width, height);
        terminar(canvas.toDataURL("image/jpeg", quality));
      } catch {
        // Canvas contaminado (CORS) o memoria insuficiente: se omite la imagen.
        terminar(null);
      }
    };
    image.onerror = () => terminar(null);
    image.src = limpio;
  });
}
