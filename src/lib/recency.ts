/**
 * Parsea un timestamp en cualquiera de los formatos que llegan desde la API,
 * Firestore (Timestamp / { seconds, nanoseconds }) o localStorage (ISO / epoch).
 * Devuelve milisegundos desde epoch, o 0 si no es válido.
 */
export function parseTimestampMs(value: unknown): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return 0;
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? ms : 0;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : 0;
  }
  if (typeof value === "object") {
    const obj = value as {
      toMillis?: () => number;
      toDate?: () => Date;
      seconds?: unknown;
      _seconds?: unknown;
      nanoseconds?: unknown;
      _nanoseconds?: unknown;
    };
    if (typeof obj.toMillis === "function") {
      const ms = obj.toMillis();
      return Number.isFinite(ms) ? ms : 0;
    }
    if (typeof obj.toDate === "function") {
      const ms = obj.toDate().getTime();
      return Number.isFinite(ms) ? ms : 0;
    }
    const seconds =
      typeof obj.seconds === "number"
        ? obj.seconds
        : typeof obj._seconds === "number"
          ? obj._seconds
          : null;
    if (seconds !== null && Number.isFinite(seconds)) {
      const nanos =
        typeof obj.nanoseconds === "number"
          ? obj.nanoseconds
          : typeof obj._nanoseconds === "number"
            ? obj._nanoseconds
            : 0;
      return seconds * 1000 + Math.floor(nanos / 1_000_000);
    }
  }
  return 0;
}

/**
 * Ordena una copia del arreglo del más reciente al más antiguo, preservando
 * el orden relativo cuando dos elementos tienen el mismo timestamp.
 */
export function sortNewestFirst<T>(
  items: readonly T[],
  getTimeMs: (item: T) => number,
): T[] {
  return items
    .map((item, index) => ({ item, index, time: getTimeMs(item) }))
    .sort((a, b) => (b.time - a.time) || (a.index - b.index))
    .map((entry) => entry.item);
}
