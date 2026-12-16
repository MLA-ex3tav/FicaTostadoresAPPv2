import { parseTimestampMs } from "./recency";

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})/;

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** Fecha local de hoy en formato AAAA-MM-DD (sin desfase por UTC). */
export function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * Normaliza a AAAA-MM-DD una fecha ISO (AAAA-MM-DD o ISO completa), un
 * timestamp de Firestore o un Date. Devuelve "" si no es válida.
 */
export function toIsoDate(value: unknown): string {
  if (typeof value === "string") {
    const match = ISO_DATE.exec(value.trim());
    if (match) {
      const month = Number(match[2]);
      const day = Number(match[3]);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        return `${match[1]}-${match[2]}-${match[3]}`;
      }
    }
  }

  const ms = parseTimestampMs(value);
  if (!ms) return "";

  const date = new Date(ms);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Fecha de emisión editable de un documento. Si el documento no la tiene
 * (registros antiguos), cae a la fecha de creación y finalmente a hoy.
 */
export function documentFecha(
  item:
    | { fechaEmision?: unknown; createdAt?: unknown; fecha?: unknown }
    | null
    | undefined,
): string {
  if (!item) return todayIso();
  return (
    toIsoDate(item.fechaEmision) ||
    toIsoDate(item.createdAt) ||
    toIsoDate(item.fecha) ||
    todayIso()
  );
}

/** Fecha local (mediodía) para ordenar y mostrar sin desfase de zona. */
export function isoDateToLocal(value: unknown): Date | null {
  const iso = toIsoDate(value);
  if (!iso) return null;
  const date = new Date(`${iso}T12:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Formatea AAAA-MM-DD como DD<sep>MM<sep>AAAA. */
export function formatIsoDate(value: unknown, separator = "-"): string {
  const iso = toIsoDate(value);
  if (!iso) return "";
  const [year, month, day] = iso.split("-");
  return `${day}${separator}${month}${separator}${year}`;
}
