/** Traduce errores técnicos a algo que se entienda y diga qué hacer. */

function texto(error: unknown): string {
  return (error instanceof Error ? error.message : String(error ?? "")).trim();
}

/** Fallos al traer datos desde la web. */
export function mensajeErrorCarga(error: unknown): string {
  const detalle = texto(error);
  if (/^sin conexi[oó]n/i.test(detalle)) return detalle;
  if (/secreto|unauthori[sz]ed|forbidden|\b40[13]\b/i.test(detalle)) {
    return "La web no reconoció esta app. Revisa Conexiones, en Ajustes.";
  }
  if (/quota|resource_exhausted|too many requests|\b429\b/i.test(detalle)) {
    return "Se alcanzó el límite de uso por ahora. Espera unos minutos y reintenta.";
  }
  if (/unavailable|failed to fetch|network|time(d )?.?out|abort|deadline|\b50\d\b/i.test(detalle)) {
    return "La web no está respondiendo. Se volverá a intentar sola en unos segundos.";
  }
  return detalle || "Ocurrió un error inesperado.";
}

/** Igual que al cargar, pero un guardado fallido no se reintenta solo. */
export function mensajeErrorGuardado(error: unknown): string {
  return mensajeErrorCarga(error).replace("Se volverá a intentar sola en unos segundos.", "Inténtalo de nuevo en un momento.");
}

/** Fallos al enviar un correo por Gmail. */
export function mensajeErrorCorreo(error: unknown): string {
  const detalle = texto(error);
  if (/tauri-unavailable/i.test(detalle)) {
    return "Los correos solo se pueden enviar desde la app instalada.";
  }
  if (/\b53[45]\b|badcredentials|username and password|authentication/i.test(detalle)) {
    return "Gmail rechazó la contraseña. Revísala en Ajustes.";
  }
  if (/dns|resolve|lookup|connection|network|time(d )?.?out|unreachable/i.test(detalle)) {
    return "No se pudo conectar con Gmail. Revisa tu conexión a internet.";
  }
  return detalle || "Revisa la conexión o la configuración de Gmail.";
}
