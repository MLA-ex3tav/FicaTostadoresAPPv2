/**
 * Nombres de archivo de los PDF oficiales.
 *
 * Se centralizan aquí para que la carpeta de respaldos, la caché y el correo
 * usen exactamente el mismo nombre. El PDF en USD lleva sufijo para no
 * sobrescribir el oficial en CLP (son documentos distintos).
 */

function base(value: unknown, fallback: string): string {
  const limpio = String(value ?? "").trim();
  return (limpio || fallback).toUpperCase();
}

export function nombreArchivoCotizacion(
  folio: unknown,
  id: unknown,
  moneda: string = "CLP",
): string {
  const nombre = base(folio ?? id, "SIN-NUMERO");
  return moneda === "USD" ? `${nombre}-USD.pdf` : `${nombre}.pdf`;
}

export function nombreArchivoOt(
  folioOt: unknown,
  folio: unknown,
  id: unknown,
  moneda: string = "CLP",
): string {
  const numero =
    base(folioOt ?? folio ?? id, "sin-numero")
      .replace(/^OT[\s-]*/i, "")
      .replace(/\s+/g, "") || "SIN-NUMERO";

  return moneda === "USD" ? `OT-${numero}-USD.pdf` : `OT-${numero}.pdf`;
}
