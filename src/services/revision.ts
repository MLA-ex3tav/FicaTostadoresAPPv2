import { getOperadorSesion } from "../lib/operador";
import { accionRevision, type RevisionResult } from "../lib/web-api";

/**
 * Acciones de revisión de cotizaciones desde APPv2. Envuelven `accionRevision`
 * añadiendo el token de la sesión de operador actual. Todas requieren conexión.
 */

function sinSesion(): RevisionResult {
  return {
    ok: false,
    status: null,
    por: null,
    expiraAt: null,
    error: "Sin sesión de operador. Inicie sesión para tomar o revisar cotizaciones.",
  };
}

function conToken(
  id: string,
  accion: "tomar" | "renovar" | "liberar" | "forzar" | "completar",
  revisadaEstado?: string,
): Promise<RevisionResult> {
  const sesion = getOperadorSesion();

  if (!sesion) {
    return Promise.resolve(sinSesion());
  }

  return accionRevision(id, accion, sesion.token, revisadaEstado);
}

export function tomarCotizacion(id: string): Promise<RevisionResult> {
  return conToken(id, "tomar");
}

export function renovarCotizacion(id: string): Promise<RevisionResult> {
  return conToken(id, "renovar");
}

export function liberarCotizacion(id: string): Promise<RevisionResult> {
  return conToken(id, "liberar");
}

export function forzarCotizacion(id: string): Promise<RevisionResult> {
  return conToken(id, "forzar");
}

export function completarRevision(
  id: string,
  revisadaEstado: "aprobada_ot" | "rechazada",
): Promise<RevisionResult> {
  return conToken(id, "completar", revisadaEstado);
}
