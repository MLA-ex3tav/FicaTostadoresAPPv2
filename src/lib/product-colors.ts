export interface ProductColorOption {
  id: string;
  name: string;
  hex: string;
}

/** Colores oficiales Fica Tostadores (catálogo de pintura), iguales a los de la web. */
export const PRODUCT_COLORS: ProductColorOption[] = [
  { id: "azul", name: "Azul", hex: "#1e3a5f" },
  { id: "verde-claro", name: "Verde claro", hex: "#8fbc8f" },
  { id: "rojo-berries", name: "Rojo Berries", hex: "#a61b2e" },
  { id: "turquesa", name: "Turquesa", hex: "#3d8b8b" },
  { id: "amarillo", name: "Amarillo", hex: "#d4a017" },
  { id: "negro-maqui", name: "Negro Maqui", hex: "#2b2b2b" },
  { id: "blanco", name: "Blanco", hex: "#e8e8e8" },
  { id: "naranjo-fica", name: "Naranjo Fica Tostadores", hex: "#e85d04" },
  { id: "verde-pistacho", name: "Verde Pistacho", hex: "#8fb339" },
  { id: "celeste-quandong", name: "Celeste Quandong", hex: "#5eb3d9" },
  { id: "dorado-almendra", name: "Dorado Almendra", hex: "#c4a574" },
  { id: "cobre-albaricoque", name: "Cobre Albaricoque", hex: "#b87333" },
  { id: "cafe-avellana", name: "Café Avellana", hex: "#5c4033" },
];

export const DEFAULT_PRODUCT_COLOR_ID = "naranjo-fica";

/** Color especial "Sin color" (productos metálicos / sin pintar). */
export const SIN_COLOR_ID = "sin-color";
export const SIN_COLOR_LABEL = "Sin color";

export function isSinColor(id: string | null | undefined): boolean {
  return id === SIN_COLOR_ID;
}

export function getProductColorById(id: string | null | undefined): ProductColorOption | undefined {
  if (!id) return undefined;
  return PRODUCT_COLORS.find((color) => color.id === id);
}

export function getProductColorLabel(id: string | null | undefined): string | null {
  if (isSinColor(id)) return SIN_COLOR_LABEL;
  return getProductColorById(id)?.name ?? null;
}

interface ProductoConColores {
  disableColors?: unknown;
  disabledColors?: unknown;
  [key: string]: unknown;
}

/**
 * Colores seleccionables para un producto. Devuelve [] cuando la selección de
 * colores está deshabilitada (productos metálicos, `disableColors`) y excluye
 * los colores bloqueados individualmente (`disabledColors`). Fuente de verdad
 * compartida con la web y la app móvil (Firestore).
 */
export function getProductColors(
  product: ProductoConColores | null | undefined,
): ProductColorOption[] {
  if (!product) return PRODUCT_COLORS;
  if (Boolean(product.disableColors)) return [];

  let blocked: string[] = [];
  if (Array.isArray(product.disabledColors)) {
    blocked = product.disabledColors.filter((id): id is string => typeof id === "string");
  }
  if (blocked.length === 0) return PRODUCT_COLORS;
  return PRODUCT_COLORS.filter((color) => !blocked.includes(color.id));
}
