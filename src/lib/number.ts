/**
 * Parsea valores numéricos de forma robusta soportando:
 * - Números primitivos
 * - Monedas formateadas en CLP (ej. "$ 1.500.000", "1.500.000 CLP", "$ 500.000")
 * - Formatos internacionales con comas (ej. "1,500,000" o "1,500.50")
 * - Strings numéricos estándar ("1234.56", "-50")
 */
export function parseNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : fallback;
  }

  if (value === null || value === undefined) {
    return fallback;
  }

  const raw = String(value).trim();
  if (!raw) return fallback;

  // Quitar símbolos de moneda y texto no relevante
  let cleaned = raw
    .replace(/[$€£¥CLPclp\s]/g, "")
    .replace(/[^\d.,+-]/g, "")
    .trim();

  if (!cleaned) return fallback;

  // Si contiene puntos y comas (ej. "1.500.000,50" o "1,500,000.50")
  const hasDot = cleaned.includes(".");
  const hasComma = cleaned.includes(",");

  if (hasDot && hasComma) {
    const lastDot = cleaned.lastIndexOf(".");
    const lastComma = cleaned.lastIndexOf(",");
    if (lastComma > lastDot) {
      // Formato "1.500.000,50" (latino/europeo)
      cleaned = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      // Formato "1,500,000.50" (anglosajón)
      cleaned = cleaned.replace(/,/g, "");
    }
  } else if (hasDot) {
    const dotCount = (cleaned.match(/\./g) || []).length;
    if (dotCount > 1) {
      // Múltiples puntos: "1.500.000" -> separadores de miles
      cleaned = cleaned.replace(/\./g, "");
    } else if (dotCount === 1) {
      // Un solo punto con 3 dígitos exactos al final (ej: "500.000", "50.000", "5.000")
      // En contexto CLP se trata como separador de miles
      if (/^[+-]?\d{1,3}\.\d{3}$/.test(cleaned)) {
        cleaned = cleaned.replace(/\./g, "");
      }
    }
  } else if (hasComma) {
    const commaCount = (cleaned.match(/,/g) || []).length;
    if (commaCount > 1) {
      cleaned = cleaned.replace(/,/g, "");
    } else {
      // Si tiene una coma con 3 dígitos al final y sin decimales previos (ej: "1,500,000" o "500,000")
      if (/^[+-]?\d{1,3},\d{3}$/.test(cleaned) && raw.includes("$")) {
        cleaned = cleaned.replace(/,/g, "");
      } else {
        // Una sola coma estándar: tratarla como coma decimal
        cleaned = cleaned.replace(",", ".");
      }
    }
  }

  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : fallback;
}
