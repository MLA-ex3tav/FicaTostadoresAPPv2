export interface GeoResult {
  placeId: string;
  displayName: string;
  formattedAddress: string;
  comuna: string;
  region: string;
  country: string;
  lat: string;
  lon: string;
}

interface NominatimResult {
  place_id?: number;
  display_name?: string;
  lat?: string;
  lon?: string;
  address?: {
    road?: string;
    house_number?: string;
    city?: string;
    town?: string;
    village?: string;
    hamlet?: string;
    municipality?: string;
    county?: string;
    state?: string;
    country?: string;
    postcode?: string;
  };
}

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";

const COUNTRY_CODE_CHILE = "cl";

const RESULT_LIMIT = 5;

/** Normaliza una consulta para usarla como clave de caché. */
export function normalizarConsulta(query: string): string {
  return query
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
}

/* ── Caché en memoria (evita consultas repetidas al servidor) ── */

const CACHE_MAX = 60;
const addressCache = new Map<string, GeoResult[]>();

function cacheGet(key: string): GeoResult[] | null {
  const hit = addressCache.get(key);
  if (!hit) return null;
  return hit.map((result) => ({ ...result }));
}

function cacheSet(key: string, results: GeoResult[]): void {
  if (addressCache.has(key)) {
    addressCache.delete(key);
  }
  addressCache.set(key, results);
  while (addressCache.size > CACHE_MAX) {
    const oldest = addressCache.keys().next().value;
    if (oldest === undefined) break;
    addressCache.delete(oldest);
  }
}

/** Devuelve resultados cacheados (copia) o null si no hay caché para la consulta. */
export function obtenerDireccionesCacheadas(query: string): GeoResult[] | null {
  const key = normalizarConsulta(query);
  if (!key) return null;
  return cacheGet(key);
}

function formatAddress(address: NominatimResult["address"]): {
  formattedAddress: string;
  comuna: string;
  region: string;
  country: string;
} {
  const a = address ?? {};

  const street = [a.road, a.house_number].filter(Boolean).join(" ").trim();
  const comuna =
    a.city || a.town || a.village || a.municipality || a.county || a.hamlet || "";
  const region = a.state ?? "";
  const country = a.country ?? "";

  const parts = [street, comuna, region, country].filter(Boolean);
  const formattedAddress = parts.join(", ");

  return { formattedAddress, comuna, region, country };
}

function parseResults(data: unknown): GeoResult[] {
  if (!Array.isArray(data)) return [];

  return data
    .map((entry): GeoResult | null => {
      const raw = entry as NominatimResult | undefined;
      if (!raw || typeof raw !== "object") return null;

      const { formattedAddress, comuna, region, country } = formatAddress(raw.address);
      const displayName = raw.display_name?.trim() ?? "";

      return {
        placeId: String(raw.place_id ?? ""),
        displayName,
        formattedAddress: formattedAddress || displayName,
        comuna,
        region,
        country,
        lat: raw.lat ?? "",
        lon: raw.lon ?? "",
      };
    })
    .filter((result): result is GeoResult => result !== null && Boolean(result.formattedAddress));
}

async function queryNominatim(
  query: string,
  countryCodes: string | undefined,
  signal: AbortSignal,
): Promise<GeoResult[]> {
  const params = new URLSearchParams({
    format: "jsonv2",
    addressdetails: "1",
    limit: String(RESULT_LIMIT),
    "accept-language": "es-CL,es;q=0.8,en;q=0.5",
    q: query,
  });
  if (countryCodes) {
    params.set("countrycodes", countryCodes);
  }

  const response = await fetch(`${NOMINATIM_URL}?${params.toString()}`, {
    signal,
    headers: {
      "Accept-Language": "es-CL,es;q=0.8,en;q=0.5",
    },
  });

  if (!response.ok) {
    throw new Error(`OpenStreetMap respondió con estado ${response.status}`);
  }

  return parseResults(await response.json());
}

/**
 * Heurística para saber si una consulta parece referirse a un lugar fuera de
 * Chile (formato "Calle, Ciudad, País" o menciones a países/ciudades
 * extranjeros). Evita gastar una segunda petición cuando la búsqueda en Chile
 * vuelve vacía para consultas claramente locales.
 */
function pareceInternacional(query: string): boolean {
  if (query.includes(",")) return true;
  return /(argentina|brasil|peru|mexico|colombia|uruguay|paraguay|bolivia|ecuador|venezuela|espa|francia|italia|alemania|estados unidos|ee\.?\s?uu|usa|canada|inglaterra|portugal)/i.test(
    query,
  );
}

/**
 * Busca direcciones en OpenStreetMap (Nominatim). Primero busca en Chile;
 * si no hay resultados y la consulta parece internacional, reintenta sin
 * restricción de país. Usa una caché en memoria para devolver al instante
 * consultas ya realizadas.
 * Lanza si la red falla; el AbortError se propaga para que el llamador
 * cancele peticiones obsoletas.
 */
export async function buscarDirecciones(
  query: string,
  signal: AbortSignal,
): Promise<GeoResult[]> {
  const key = normalizarConsulta(query);
  if (key.length < 3) return [];

  const cached = cacheGet(key);
  if (cached) return cached;

  const chile = await queryNominatim(key, COUNTRY_CODE_CHILE, signal);
  if (chile.length > 0) {
    cacheSet(key, chile);
    return chile;
  }

  if (!pareceInternacional(key)) {
    cacheSet(key, []);
    return [];
  }

  const global = await queryNominatim(key, undefined, signal);
  cacheSet(key, global);
  return global;
}
