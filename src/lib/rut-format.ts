/**
 * Sanitiza un RUT quitando espacios, puntos, guiones y caracteres no válidos.
 * Convierte el dígito verificador a mayúscula.
 */
export function cleanRut(value: unknown): string {
  if (value === null || value === undefined) return "";
  const raw = String(value).trim();
  if (!raw || raw.toUpperCase() === "N/A" || raw === "-") {
    return "";
  }
  return raw.replace(/[^0-9kK]/g, "").toUpperCase();
}

/**
 * Calcula el dígito verificador de un cuerpo de RUT según algoritmo Módulo 11.
 */
export function calculateDv(cuerpo: number | string): string {
  const digits = String(cuerpo).replace(/\D/g, "");
  if (!digits) return "";

  let sum = 0;
  let multiplier = 2;

  for (let i = digits.length - 1; i >= 0; i--) {
    sum += parseInt(digits[i], 10) * multiplier;
    multiplier = multiplier === 7 ? 2 : multiplier + 1;
  }

  const remainder = 11 - (sum % 11);
  if (remainder === 11) return "0";
  if (remainder === 10) return "K";
  return String(remainder);
}

/**
 * Valida si un RUT chileno es válido según el algoritmo Módulo 11.
 * Acepta con o sin puntos y guión (ej: "76.683.592-9", "766835929", "22.290.554-0").
 */
export function validateRut(value: unknown): boolean {
  const clean = cleanRut(value);
  if (clean.length < 7 || clean.length > 9) return false;

  const dv = clean.slice(-1);
  const cuerpo = clean.slice(0, -1);

  // El cuerpo debe ser numérico estricto
  if (!/^\d+$/.test(cuerpo)) return false;

  const expectedDv = calculateDv(cuerpo);
  return dv === expectedDv;
}

/**
 * Formatea un RUT chileno en formato estándar con puntos y guion (XX.XXX.XXX-X).
 * Si el valor ya viene formateado o es inválido/N/A, lo maneja limpiamente.
 *
 * Ejemplos:
 *  - "222905540"    -> "22.290.554-0"
 *  - "22290554-0"   -> "22.290.554-0"
 *  - "766835929"    -> "76.683.592-9"
 *  - "76.683.592-9" -> "76.683.592-9"
 *  - "91234567"     -> "9.123.456-7"
 *  - "12345678k"    -> "12.345.678-K"
 *  - "N/A"          -> "N/A"
 */
export function formatRut(value: unknown): string {
  if (value === null || value === undefined) return "";
  const raw = String(value).trim();
  if (!raw || raw.toUpperCase() === "N/A" || raw === "-") {
    return raw ? raw.toUpperCase() : "";
  }

  const clean = cleanRut(raw);
  if (clean.length < 2) {
    return raw.toUpperCase();
  }

  const dv = clean.slice(-1);
  const cuerpo = clean.slice(0, -1);

  // Formatear cuerpo con puntos cada 3 dígitos de derecha a izquierda
  const cuerpoFormateado = cuerpo.replace(/\B(?=(\d{3})+(?!\d))/g, ".");

  return `${cuerpoFormateado}-${dv}`;
}

/**
 * Cuenta cuántos caracteres válidos de RUT (0-9, K) hay antes de la posición del cursor.
 */
export function countRutCharsBefore(text: string, caret: number): number {
  let count = 0;
  const limit = Math.min(caret, text.length);
  for (let i = 0; i < limit; i++) {
    if (/[0-9kK]/.test(text[i])) {
      count++;
    }
  }
  return count;
}

/**
 * Calcula la nueva posición del cursor después de formatear el RUT.
 */
export function caretAfterRutChars(formatted: string, targetCount: number): number {
  if (targetCount <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < formatted.length; i++) {
    if (/[0-9kK]/.test(formatted[i])) {
      seen++;
      if (seen === targetCount) {
        return i + 1;
      }
    }
  }
  return formatted.length;
}
