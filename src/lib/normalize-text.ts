/**
 * Normaliza texto para búsquedas tolerantes a mayúsculas y tildes:
 * "Café" y "cafe" producen el mismo resultado.
 */
export function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}
