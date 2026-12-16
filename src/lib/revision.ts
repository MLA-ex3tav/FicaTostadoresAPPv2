import { registrarVistaSolicitud } from "./web-api";

export interface PrimeraRevision {
  operadorId: string;
  nombre: string;
  vistaAt: number;
}

interface RevisionItem {
  id?: unknown;
  docId?: unknown;
  primeraVista?: unknown;
}

// Solo respuestas confirmadas por el servidor. Las marcas locales antiguas
// no permiten saber quién abrió primero entre dispositivos y se ignoran.
const confirmadas = new Map<string, PrimeraRevision>();
const pendientes = new Map<string, Promise<PrimeraRevision | null>>();

function clave(item: RevisionItem): string {
  return String(item.docId ?? item.id ?? "").trim();
}

function parseVista(value: unknown): PrimeraRevision | null {
  if (!value || typeof value !== "object") return null;
  const vista = value as Partial<PrimeraRevision>;
  if (typeof vista.operadorId !== "string" || !vista.operadorId.trim()
    || typeof vista.nombre !== "string" || !vista.nombre.trim()
    || typeof vista.vistaAt !== "number" || !Number.isFinite(vista.vistaAt)) return null;
  return { operadorId: vista.operadorId, nombre: vista.nombre, vistaAt: vista.vistaAt };
}

/** El servidor conserva al primero; abrir nunca espera ni bloquea la operación. */
export async function registrarPrimeraRevision(
  item: RevisionItem,
  operador: { token: string } | null,
): Promise<PrimeraRevision | null> {
  const key = clave(item);
  if (!key) return null;
  const existente = parseVista(item.primeraVista) ?? confirmadas.get(key);
  if (existente) {
    confirmadas.set(key, existente);
    return existente;
  }
  if (!operador?.token) return null;
  const pendiente = pendientes.get(key);
  if (pendiente) return pendiente;

  const request = (async () => {
    try {
      const result = await registrarVistaSolicitud(key, operador.token);
      const vista = result.ok ? parseVista(result.data?.primeraVista) : null;
      if (vista) confirmadas.set(key, vista);
      return vista;
    } catch {
      // Sin conexión no inventamos un primer visor ni interrumpimos el menú.
      return null;
    }
  })();
  pendientes.set(key, request);
  try {
    return await request;
  } finally {
    pendientes.delete(key);
  }
}

export function estadoRevisionVisible(item: RevisionItem): { etiqueta: string } {
  const primera = parseVista(item.primeraVista) ?? confirmadas.get(clave(item));
  return { etiqueta: primera ? `Visto por ${primera.nombre}` : "" };
}
