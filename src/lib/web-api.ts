import { getConfig } from "./config";
import { getEffectiveSecret } from "./secret";

export interface ApiResult<T> {
  ok: boolean;
  status: number | null;
  latencyMs: number;
  data: T | null;
  error: string | null;
}

function ok<T>(status: number, latencyMs: number, data: T): ApiResult<T> {
  return { ok: true, status, latencyMs, data, error: null };
}

function fail<T>(
  status: number | null,
  latencyMs: number,
  error: string,
): ApiResult<T> {
  return { ok: false, status, latencyMs, data: null, error };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function friendlyNetworkError(error: unknown): string {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return "Sin conexión a internet";
  }
  const msg = errorMessage(error);
  if (error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return "Tiempo de espera agotado (12 s)";
  }
  if (/failed to fetch|networkerror|load failed/i.test(msg)) {
    return "Servidor web no disponible o error interno (Failed to fetch)";
  }
  return `Sin respuesta (${msg})`;
}

const FETCH_TIMEOUT_MS = 12_000;
const RETRYABLE_STATUSES = new Set([500, 502, 503, 504]);

/** fetch con timeout: evita que las comprobaciones de conexión se cuelguen. */
function fetchWithTimeout(input: string, init?: RequestInit): Promise<Response> {
  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  const signal = init?.signal
    ? AbortSignal.any([init.signal, timeout])
    : timeout;
  return fetch(input, { ...init, signal });
}

/**
 * Reintenta lecturas idempotentes ante fallos transitorios de red o 5xx
 * (cold starts, reinicios de Vercel o cortes breves) con backoff corto.
 */
async function fetchWithRetry(
  input: string,
  init?: RequestInit,
  maxRetries = 2,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const res = await fetchWithTimeout(input, init);
      if (
        !RETRYABLE_STATUSES.has(res.status) ||
        attempt === maxRetries ||
        (typeof navigator !== "undefined" && navigator.onLine === false)
      ) {
        return res;
      }
      // Drena el cuerpo antes de reintentar para liberar la conexión.
      await res.text().catch(() => {});
    } catch (error) {
      lastError = error;
      if (
        attempt === maxRetries ||
        (typeof navigator !== "undefined" && navigator.onLine === false) ||
        init?.signal?.aborted
      ) {
        throw error;
      }
    }
    const delayMs = 350 * Math.pow(3, attempt); // 350ms, 1050ms
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  throw lastError;
}

function authHeaders(): HeadersInit {
  const appSecret = getEffectiveSecret();
  return appSecret ? { Authorization: `Bearer ${appSecret}` } : {};
}

async function readApiError(res: Response): Promise<string | null> {
  try {
    const body = (await res.json()) as { error?: unknown };
    return typeof body.error === "string" ? body.error : null;
  } catch {
    return null;
  }
}

/** Sube una imagen de producto a la web (Vercel Blob). variant: "product" | "carousel". */
export async function subirImagenProducto(
  blob: Blob,
  variant: "product" | "carousel" = "product",
): Promise<ApiResult<{ ok: boolean; url: string }>> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();

  try {
    const formData = new FormData();
    formData.append("file", blob, "image.webp");
    formData.append("variant", variant);

    const res = await fetchWithTimeout(`${webUrl}/api/electron/upload`, {
      method: "POST",
      headers: { ...authHeaders() },
      body: formData,
    });
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as { ok: boolean; url: string };
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(
      null,
      Math.round(performance.now() - started),
      `Sin respuesta (${errorMessage(error)})`,
    );
  }
}

/** Elimina imágenes subidas (p. ej. al borrar un producto). */
export async function eliminarImagenesProducto(
  urls: string[],
): Promise<ApiResult<{ ok: boolean; deleted: number; failed: string[] }>> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();

  try {
    const res = await fetchWithTimeout(`${webUrl}/api/electron/upload`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ urls }),
    });
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as {
        ok: boolean;
        deleted: number;
        failed: string[];
      };
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(
      null,
      Math.round(performance.now() - started),
      `Sin respuesta (${errorMessage(error)})`,
    );
  }
}

/** Verifica la API con el endpoint ligero (sin lecturas a Firestore). */
export async function pingWeb(): Promise<ApiResult<null>> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();

  try {
    const res = await fetchWithTimeout(`${webUrl}/api/electron/ping`, {
      cache: "no-store",
    });
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      return ok(res.status, latencyMs, null);
    }

    // Si el endpoint ligero aún no está desplegado (404), se cae al anterior
    // para no dejar la sonda rota durante el despliegue.
    if (res.status === 404) {
      const fallbackStarted = performance.now();
      try {
        const fallback = await fetchWithTimeout(
          `${webUrl}/api/electron/solicitudes?tipo=cotizaciones`,
          { headers: { ...authHeaders() }, cache: "no-store" },
        );
        const fallbackLatencyMs = Math.round(performance.now() - fallbackStarted);
        if (fallback.ok) {
          return ok(fallback.status, fallbackLatencyMs, null);
        }
        return fail(fallback.status, fallbackLatencyMs, `HTTP ${fallback.status}`);
      } catch (fallbackError) {
        return fail(
          null,
          Math.round(performance.now() - fallbackStarted),
          `Sin respuesta (${errorMessage(fallbackError)})`,
        );
      }
    }

    return fail(res.status, latencyMs, `HTTP ${res.status}`);
  } catch (error) {
    return fail(
      null,
      Math.round(performance.now() - started),
      `Sin respuesta (${errorMessage(error)})`,
    );
  }
}

export interface HeartbeatPayload {
  appId?: "appv2" | "movil";
  platform?: string;
  operatorName?: string | null;
  version?: string;
  instanceId?: string;
  hostname?: string;
  /** true si este equipo tiene activado PC Master. */
  pcMaster?: boolean;
}

export interface HeartbeatResponse {
  ok: boolean;
  lastSeenAt?: string;
}

export async function sendHeartbeat(
  payload: HeartbeatPayload,
): Promise<ApiResult<HeartbeatResponse>> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();

  try {
    const res = await fetchWithTimeout(`${webUrl}/api/electron/heartbeat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(payload),
    });
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as HeartbeatResponse;
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(
      null,
      Math.round(performance.now() - started),
      `Sin respuesta (${errorMessage(error)})`,
    );
  }
}

export type SolicitudesTipo = "cotizaciones" | "soporte";

export interface OtPagoItem {
  id: string;
  fecha: string;
  monto: number;
  formaPago: string;
  bancoEmpresa: string;
  /** Nombre libre cuando `bancoEmpresa` es "Otro". */
  bancoEmpresaOtro?: string;
  observacion: string;
  comprobanteNombre?: string;
  comprobanteData?: string;
}

export interface OtPersonalizacion {
  /** Fecha de emisión editable del documento (AAAA-MM-DD). */
  fechaEmision?: string | null;
  /** Moneda del documento. Ausente = CLP. */
  moneda?: "CLP" | "USD";
  /** Tipo de cambio CLP por 1 USD (solo documentos USD). */
  tipoCambio?: number | null;
  tipoCambioFecha?: string | null;
  /** false = cotización exenta (sin desglose de IVA). */
  aplicaIva?: boolean;
  total?: number;
  pricing?: {
    subtotal?: number;
    neto?: number;
    iva?: number;
    total?: number;
    moneda?: "CLP" | "USD";
    tipoCambio?: number | null;
    aplicaIva?: boolean;
  };
  fechaEntrega?: string;
  numeroFactura?: string;
  formaEntrega?: string;
  ubicacion?: string;
  direccionDespacho?: string;
  contactoDespacho?: string;
  valorDespacho?: number | string;
  fechaDespacho?: string;
  pagos?: OtPagoItem[];
  saldoAbonado?: number;
  saldoPendiente?: number;
  capacitacion?: string;
  garantia?: string;
  numeroSerie?: string;
  actividad?: string;
  necesitaModificacion?: boolean;
  motivoModificacion?: string | null;
  modificacionSolicitadaAt?: string | null;
  modificacionResueltaAt?: string | null;
}

export interface SolicitudRemota extends OtPersonalizacion {
  id: string;
  [key: string]: unknown;
}

export interface SolicitudesResponse {
  ok: boolean;
  count: number;
  solicitudes: SolicitudRemota[];
}

export interface ActualizarEstadoPayload {
  estado: string;
}

export async function actualizarEstadoSolicitud(
  id: string,
  estado: string,
): Promise<
  ApiResult<{
    ok: boolean;
    id?: string;
    estado?: string;
    folioOt?: string | null;
    version?: number;
  }>
> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();

  try {
    const res = await fetchWithTimeout(`${webUrl}/api/electron/solicitudes/${encodeURIComponent(id)}/estado`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ estado } satisfies ActualizarEstadoPayload),
    });
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as {
        ok: boolean;
        id?: string;
        estado?: string;
        folioOt?: string | null;
        version?: number;
      };
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(
      null,
      Math.round(performance.now() - started),
      `Sin respuesta (${errorMessage(error)})`,
    );
  }
}

export async function fetchSolicitudes(
  tipo: SolicitudesTipo,
  options?: { limit?: number },
): Promise<ApiResult<SolicitudesResponse>> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();
  const params = new URLSearchParams({ tipo });
  if (typeof options?.limit === "number" && Number.isFinite(options.limit)) {
    params.set("limit", String(Math.max(1, Math.round(options.limit))));
  }

  try {
    const res = await fetchWithRetry(`${webUrl}/api/electron/solicitudes?${params.toString()}`, {
      headers: { ...authHeaders() },
      cache: "no-store",
    });
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as SolicitudesResponse;
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(
      null,
      Math.round(performance.now() - started),
      friendlyNetworkError(error),
    );
  }
}

export interface AllSolicitudesResponse {
  ok: boolean;
  changed?: boolean;
  /** `full` reemplaza las listas; `delta` se fusiona con el estado local. */
  mode?: "full" | "delta";
  version?: number;
  /** Hora del servidor (ms) hasta la que esta respuesta está al día. */
  syncedAt?: number;
  /** El delta quedó incompleto (hay más cambios de los devueltos). */
  hasMore?: boolean;
  cotizaciones?: Omit<SolicitudesResponse, "ok"> & { ok?: boolean };
  soporte?: Omit<SolicitudesResponse, "ok"> & { ok?: boolean };
  eliminadas?: {
    cotizaciones?: string[];
    soporte?: string[];
  };
}

/**
 * Obtiene cotizaciones y soporte en una sola petición HTTP (tipo=all).
 * Reduce el consumo de rate-limit de Upstash Redis a la mitad.
 *
 * - Con `version`, el servidor responde `{ changed: false }` sin leer las
 *   colecciones cuando no hubo cambios desde esa versión.
 * - Con `since`, el servidor devuelve solo los documentos modificados y las
 *   eliminaciones desde ese cursor (`mode: "delta"`).
 */
export interface PrecioVariacionRemota {
  price?: number;
  priceUsd?: number;
}

export interface CatalogoProductosResponse {
  ok: boolean;
  changed?: boolean;
  version?: string;
  productos?: Array<Record<string, unknown>>;
}

/** Catálogo público de productos vía API cacheada (con versión para evitar lecturas en frío). */
export async function fetchCatalogoProductos(
  version?: string | null,
): Promise<ApiResult<CatalogoProductosResponse>> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();
  const query = version ? `?version=${encodeURIComponent(version)}` : "";

  try {
    const res = await fetchWithTimeout(
      `${webUrl}/api/electron/productos${query}`,
      {
        headers: { ...authHeaders() },
        cache: "no-store",
      },
    );
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as CatalogoProductosResponse;
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(
      null,
      Math.round(performance.now() - started),
      `Sin respuesta (${errorMessage(error)})`,
    );
  }
}

export interface PrecioProductoRemoto {
  listPrice?: number;
  priceUsd?: number;
  variaciones?: Record<string, PrecioVariacionRemota>;
}

export interface PreciosCatalogoResponse {
  ok: boolean;
  prices: Record<string, PrecioProductoRemoto>;
}

/** Precios privados del catálogo (lectura autenticada, fuera de Firestore público). */
export async function fetchPreciosCatalogo(): Promise<
  ApiResult<PreciosCatalogoResponse>
> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();

  try {
    const res = await fetchWithTimeout(
      `${webUrl}/api/electron/productos/precios`,
      {
        headers: { ...authHeaders() },
        cache: "no-store",
      },
    );
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as PreciosCatalogoResponse;
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(
      null,
      Math.round(performance.now() - started),
      `Sin respuesta (${errorMessage(error)})`,
    );
  }
}

export async function fetchAllSolicitudes(
  version?: number | null,
  since?: number | null,
): Promise<ApiResult<AllSolicitudesResponse>> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();
  const params = new URLSearchParams({ tipo: "all" });

  if (typeof version === "number" && Number.isFinite(version)) {
    params.set("version", String(version));
  }

  if (typeof since === "number" && Number.isFinite(since)) {
    params.set("since", String(since));
  }

  try {
    const res = await fetchWithRetry(
      `${webUrl}/api/electron/solicitudes?${params.toString()}`,
      {
        headers: { ...authHeaders() },
        cache: "no-store",
      },
    );
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as AllSolicitudesResponse;
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(
      null,
      Math.round(performance.now() - started),
      friendlyNetworkError(error),
    );
  }
}

export interface RegistroOrdenTrabajoPayload {
  numeroCotizacion?: string;
  /** Folio de OT escrito a mano (formato "OT 01286"). */
  numeroOtManual?: string;
  /** Fecha de creación manual (ISO). Solo se usa al editarlo desde la app. */
  createdAt?: string;
  /** Fecha de emisión editable del documento (AAAA-MM-DD). */
  fechaEmision?: string;
  clientName: string;
  clientPhone?: string;
  clientRut?: string;
  clientEmail?: string;
  clientComuna?: string;
  clientRegion?: string;
  clientCountry?: string;
  clientAddress?: string;
  clienteTipo?: "empresa" | "persona";
  message?: string;
  falla?: string;
  precioMantenimiento?: number;
  shipping?: Record<string, unknown> | null;
  moneda?: "CLP" | "USD";
  tipoCambio?: number;
  tipoCambioFecha?: string;
  aplicaIva?: boolean;
  esMantenimiento?: boolean;
  /** Campos propios de la OT (pagos, despacho, garantía, fechas). */
  ot?: Record<string, unknown>;
  products: Array<{
    productId?: string;
    name?: string;
    quantity: number;
    unitPrice?: number;
    /** Equivalente CLP congelado (fuente de verdad del catálogo). */
    unitPriceClp?: number;
    precioManual?: boolean;
    selectedColorId?: string | null;
    selectedColor?: string | null;
    variacionId?: string | null;
    variacionName?: string | null;
    tipoMantenimiento?: string;
  }>;
}

export interface OcupanteNumeracion {
  id: string;
  folio: string | null;
  folioOt: string | null;
  clientName: string | null;
  estado: string | null;
  enOT: boolean;
  esMantenimiento: boolean;
}

export interface RegistroOrdenTrabajoResponse {
  ok: boolean;
  /** Id visible del folio (CO 03240). */
  id: string;
  /** Id real del documento en Firestore (puede diferir del folio visible). */
  docId?: string;
  estado: string;
  folio?: string;
  folioOt?: string | null;
  /** Documento que ya usa el número cuando la API responde 409. */
  ocupante?: OcupanteNumeracion | null;
  /** Nueva versión global de solicitudes (permite omitir la relectura completa). */
  version?: number;
  subtotal?: number;
  total?: number;
  pricing?: {
    subtotal?: number;
    neto?: number;
    iva?: number;
    total?: number;
  };
}

export interface FolioCounterInfo {
  /** Próximo número que se usará. */
  next: number;
  /** Formato visible, p. ej. "CO 03240" u "OT 1286". */
  folio: string;
}

export interface FoliosResponse {
  ok: boolean;
  cotizacion: FolioCounterInfo;
  mantenimiento: FolioCounterInfo;
  ot: FolioCounterInfo;
  /** Avisos de números ya usados (no bloquean el guardado). */
  advertencias?: string[];
}

/** Lee la próxima numeración de cotizaciones y OT. */
export async function getEstadoFolios(): Promise<ApiResult<FoliosResponse>> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();

  try {
    const res = await fetchWithTimeout(`${webUrl}/api/electron/folios`, {
      headers: { ...authHeaders() },
      cache: "no-store",
    });
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as FoliosResponse;
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(
      null,
      Math.round(performance.now() - started),
      `Sin respuesta (${errorMessage(error)})`,
    );
  }
}

/** Comprueba (sin guardar) si los próximos números ya están en uso. */
export async function verificarFoliosOcupados(input: {
  cotizacion?: string | number;
  ot?: string | number;
}): Promise<ApiResult<{ ok: boolean; advertencias: string[] }>> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();

  try {
    const res = await fetchWithTimeout(`${webUrl}/api/electron/folios`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ ...input, preview: true }),
    });
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as { ok: boolean; advertencias: string[] };
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(null, Math.round(performance.now() - started), `Sin respuesta (${errorMessage(error)})`);
  }
}

/**
 * Define desde qué número arrancan las próximas cotizaciones y OT.
 * Acepta el formato visible ("CO 03240", "OT 1286") o solo el número.
 */
export async function setEstadoFolios(input: {
  cotizacion?: string | number;
  mantenimiento?: string | number;
  ot?: string | number;
}): Promise<ApiResult<FoliosResponse>> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();

  try {
    const res = await fetchWithTimeout(`${webUrl}/api/electron/folios`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(input),
    });
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as FoliosResponse;
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(
      null,
      Math.round(performance.now() - started),
      `Sin respuesta (${errorMessage(error)})`,
    );
  }
}

export interface DispositivoRemoto {
  key: string;
  instanceId: string | null;
  hostname: string | null;
  alias: string | null;
  appId: string | null;
  platform: string | null;
  operatorName: string | null;
  version: string | null;
  pcMaster: boolean;
  lastSeenAt: string;
  secondsSinceLastSeen: number;
  connected: boolean;
}

/** Lista los equipos que han enviado heartbeat y cuáles tienen PC Master. */
export async function getDispositivos(): Promise<
  ApiResult<{ ok: boolean; devices: DispositivoRemoto[] }>
> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();

  try {
    const res = await fetchWithTimeout(`${webUrl}/api/electron/devices`, {
      headers: { ...authHeaders() },
      cache: "no-store",
    });
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as {
        ok: boolean;
        devices: DispositivoRemoto[];
      };
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(
      null,
      Math.round(performance.now() - started),
      `Sin respuesta (${errorMessage(error)})`,
    );
  }
}

/**
 * Elimina una solicitud (cotización / OT / soporte) por su id, vía la API
 * protegida de la web (DELETE /api/electron/solicitudes/[id]).
 */
export async function eliminarSolicitud(
  id: string,
): Promise<ApiResult<{ ok: boolean; version?: number }>> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();

  try {
    const res = await fetchWithTimeout(
      `${webUrl}/api/electron/solicitudes/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
        headers: { ...authHeaders() },
      },
    );
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as { ok: boolean };
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(
      null,
      Math.round(performance.now() - started),
      `Sin respuesta (${errorMessage(error)})`,
    );
  }
}

export interface DuplicadosGrupo {
  kind: "mismo-id" | "misma-firma";
  key: string;
  keep: string;
  removals: string[];
}

export interface CleanupDuplicadosResponse {
  ok: boolean;
  apply: boolean;
  totalDocs: number;
  totalGroups: number;
  deletedCount: number;
  groups: DuplicadosGrupo[];
  deleted: string[];
}

/**
 * Busca duplicados legados de cotizaciones. Con `apply=false` solo previsualiza;
 * con `apply=true` los elimina y deja la tumba para el delta sync.
 */
export async function limpiarSolicitudesDuplicadas(
  apply = false,
): Promise<ApiResult<CleanupDuplicadosResponse>> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();

  try {
    const res = await fetchWithTimeout(
      `${webUrl}/api/electron/solicitudes/cleanup-duplicados?apply=${apply ? "true" : "false"}`,
      {
        method: "POST",
        headers: { ...authHeaders() },
      },
    );
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as CleanupDuplicadosResponse;
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(
      null,
      Math.round(performance.now() - started),
      `Sin respuesta (${errorMessage(error)})`,
    );
  }
}

/** Elimina un producto del catálogo (DELETE en /api/electron/productos/[id]). */
export async function eliminarProducto(
  id: string,
): Promise<ApiResult<{ ok: boolean }>> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();

  try {
    const res = await fetchWithTimeout(
      `${webUrl}/api/electron/productos/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
        headers: { ...authHeaders() },
      },
    );
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as { ok: boolean };
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(
      null,
      Math.round(performance.now() - started),
      `Sin respuesta (${errorMessage(error)})`,
    );
  }
}

export interface ProductoUpdate {
  name?: string;
  modelo?: string;
  serie?: string;
  catalog?: string;
  catalogo?: string;
  category?: string;
  categoria?: string;
  capacity?: string;
  description?: string;
  longDescription?: string;
  specs?: string[];
  features?: string[];
  technicalDetails?: { label: string; value: string }[];
  disabledColors?: string[];
  isOutOfStock?: boolean;
  disableColors?: boolean;
  isFeatured?: boolean;
  listPrice?: number;
  price?: number;
  precio?: number;
  priceUsd?: number;
  listPriceUsd?: number;
  precioUsd?: number;
  variaciones?: {
    id: string;
    name: string;
    description?: string;
    price?: number;
    priceUsd?: number;
  }[];
  images?: {
    carousel: { src: string; focus?: { x: number; y: number } };
    product: { src: string; focus?: { x: number; y: number } };
  }[];
}

/** Crea un producto nuevo en Firestore (POST en /api/electron/productos). */
export async function crearProducto(
  campos: ProductoUpdate & { id?: string },
): Promise<ApiResult<{ ok: boolean; id: string }>> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();

  try {
    const res = await fetchWithTimeout(`${webUrl}/api/electron/productos`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(campos),
    });
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as { ok: boolean; id: string };
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(
      null,
      Math.round(performance.now() - started),
      `Sin respuesta (${errorMessage(error)})`,
    );
  }
}

/** Actualiza campos editables de un producto (PATCH en /api/electron/productos/[id]). */
export async function actualizarProducto(
  id: string,
  campos: ProductoUpdate,
): Promise<ApiResult<{ ok: boolean }>> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();

  try {
    const res = await fetchWithTimeout(
      `${webUrl}/api/electron/productos/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify(campos),
      },
    );
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as { ok: boolean };
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(
      null,
      Math.round(performance.now() - started),
      `Sin respuesta (${errorMessage(error)})`,
    );
  }
}

/**
 * Edita una cotización EXISTENTE en el mismo documento (PATCH en
 * /api/electron/solicitudes/[id]) para no crear una copia duplicada.
 */
export async function actualizarCotizacionSolicitud(
  id: string,
  payload: Partial<RegistroOrdenTrabajoPayload> &
    Partial<OtPersonalizacion> &
    Partial<{ estado: string; enOT: boolean; [key: string]: unknown }>,
): Promise<ApiResult<RegistroOrdenTrabajoResponse>> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();

  try {
    const res = await fetchWithTimeout(
      `${webUrl}/api/electron/solicitudes/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify(payload),
      },
    );
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as RegistroOrdenTrabajoResponse;
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(
      null,
      Math.round(performance.now() - started),
      `Sin respuesta (${errorMessage(error)})`,
    );
  }
}

export interface CatalogDefinition {
  id: string;
  label: string;
}

export interface CategoryDefinition {
  id: string;
  catalogId: string;
  label: string;
  description: string;
}

export interface CatalogConfigData {
  catalogs: CatalogDefinition[];
  categories: CategoryDefinition[];
}

export const defaultCatalogConfig: CatalogConfigData = {
  catalogs: [
    { id: "cafe", label: "Tostadores de café" },
    { id: "frutos", label: "Frutos secos y trigo" },
  ],
  categories: [
    {
      id: "cafe",
      catalogId: "cafe",
      label: "Línea TLC",
      description: "Tostadores de café de especialidad y producción artesanal.",
    },
    {
      id: "comercial",
      catalogId: "frutos",
      label: "Tostadores comerciales",
      description: "Maní, avellanas, trigo, almendras, semillas y más. Gas o leña.",
    },
    {
      id: "industrial",
      catalogId: "frutos",
      label: "Tostadores industriales",
      description: "Alta capacidad para plantas de producción continua.",
    },
    {
      id: "procesamiento",
      catalogId: "frutos",
      label: "Equipos de procesamiento",
      description: "Partidores, molinos y descascaradores.",
    },
  ],
};

/** Trae la configuración de catálogos y categorías desde FicaTostadoresWEB. */
export async function fetchCatalogConfig(): Promise<ApiResult<CatalogConfigData>> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();

  try {
    const res = await fetchWithTimeout(`${webUrl}/api/catalog-config`, {
      headers: { ...authHeaders() },
      cache: "no-store",
    });
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as CatalogConfigData;
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(
      null,
      Math.round(performance.now() - started),
      `Sin respuesta (${errorMessage(error)})`,
    );
  }
}

/**
 * Registra una cotización como orden de trabajo (OT) en Firestore, vía la API
 * protegida de la web. La OT queda con estado "aprobada_ot" y enOT: true.
 */
export async function registrarOrdenTrabajo(
  payload: RegistroOrdenTrabajoPayload,
): Promise<ApiResult<RegistroOrdenTrabajoResponse>> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();

  try {
    const res = await fetchWithTimeout(`${webUrl}/api/electron/solicitudes`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(payload),
    });
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as RegistroOrdenTrabajoResponse;
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(
      null,
      Math.round(performance.now() - started),
      `Sin respuesta (${errorMessage(error)})`,
    );
  }
}

export interface NuevaSolicitudSoportePayload {
  name: string;
  phone: string;
  email?: string | null;
  equipmentModel: string;
  issueCategory: string;
  issueDescription: string;
  equipmentLocation?: string | null;
  idempotencyKey?: string | null;
}

/** Registra una solicitud de soporte técnico creada desde APPv2 (source app). */
export async function crearSolicitudSoporteApp(
  payload: NuevaSolicitudSoportePayload,
): Promise<ApiResult<{ ok: boolean; id: string; message?: string; version?: number }>> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();

  try {
    const res = await fetchWithTimeout(`${webUrl}/api/electron/soporte`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(payload),
    });
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as {
        ok: boolean;
        id: string;
        message?: string;
        version?: number;
      };
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(
      null,
      Math.round(performance.now() - started),
      `Sin respuesta (${errorMessage(error)})`,
    );
  }
}

export interface GmailConfigWeb {
  email: string;
  password?: string;
  configured: boolean;
  hasPassword?: boolean;
}

/** Lee la configuracion Gmail guardada en la nube (compartida entre apps). */
export async function obtenerGmailConfigWeb(
  includePassword = false,
): Promise<ApiResult<GmailConfigWeb>> {
  const { webUrl } = getConfig();
  const started = performance.now();
  try {
    const res = await fetchWithTimeout(
      `${webUrl}/api/electron/gmail-config${includePassword ? "?includePassword=true" : ""}`,
      {
        headers: authHeaders(),
      },
    );
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as GmailConfigWeb;
      return ok(res.status, latencyMs, data);
    }
    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(null, Math.round(performance.now() - started), `Sin respuesta (${errorMessage(error)})`);
  }
}

/** Guarda el correo y la contrasena de aplicacion de Gmail en la nube. */
export async function guardarGmailConfigWeb(config: { email: string; password: string }): Promise<ApiResult<{ email: string }>> {
  const { webUrl } = getConfig();
  const started = performance.now();
  try {
    const res = await fetchWithTimeout(`${webUrl}/api/electron/gmail-config`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(config),
    });
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as { email: string };
      return ok(res.status, latencyMs, data);
    }
    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(null, Math.round(performance.now() - started), `Sin respuesta (${errorMessage(error)})`);
  }
}

/* ── Operadores y revisión de cotizaciones ── */

export interface OperadorPublico {
  id: string;
  nombre: string;
  color: string;
}

export interface OperadorSesionRemota {
  ok: boolean;
  token: string;
  nombre: string;
  color?: string;
  expiraAt: number;
}

/** Lista de perfiles activos para la pantalla de selección. */
export async function fetchOperadores(): Promise<
  ApiResult<{ ok: boolean; operadores: OperadorPublico[] }>
> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();

  try {
    const res = await fetchWithTimeout(`${webUrl}/api/electron/operadores`, {
      headers: { ...authHeaders() },
      cache: "no-store",
    });
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as { ok: boolean; operadores: OperadorPublico[] };
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(null, Math.round(performance.now() - started), `Sin respuesta (${errorMessage(error)})`);
  }
}

/** Crea un perfil desde el selector usando la autenticación habitual de la app. */
export async function crearOperador(input: {
  nombre: string;
  color?: string;
}): Promise<ApiResult<{ ok: boolean; operador: OperadorPublico }>> {
  const { webUrl } = getConfig();
  if (!webUrl) return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  const started = performance.now();
  try {
    const res = await fetchWithTimeout(`${webUrl}/api/electron/operadores`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(input),
    });
    const latencyMs = Math.round(performance.now() - started);
    if (res.ok) {
      const data = (await res.json()) as { ok: boolean; operador: OperadorPublico };
      return ok(res.status, latencyMs, data);
    }
    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(null, Math.round(performance.now() - started), `Sin respuesta (${errorMessage(error)})`);
  }
}

/** Obtiene una sesión (token firmado) para el perfil elegido. Sin PIN. */
export async function crearSesionOperador(
  operadorId: string,
): Promise<ApiResult<OperadorSesionRemota>> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return fail(null, 0, "VITE_WEB_API_URL no definida en .env");
  }

  const started = performance.now();

  try {
    const res = await fetchWithTimeout(`${webUrl}/api/electron/operadores/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify({ operadorId }),
    });
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as OperadorSesionRemota;
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(null, Math.round(performance.now() - started), `Sin respuesta (${errorMessage(error)})`);
  }
}

export type AccionRevision = "tomar" | "renovar" | "liberar" | "forzar" | "completar";

export interface RevisionResult {
  ok: boolean;
  status: number | null;
  /** Nombre del operador que tiene tomada la cotización (solo en conflicto 409). */
  por: string | null;
  /** Epoch ms en que expira el claim del otro operador (solo en conflicto 409). */
  expiraAt: number | null;
  error: string | null;
}

/** Ejecuta una acción de revisión (claim / sello) sobre una cotización. */
export async function accionRevision(
  id: string,
  accion: AccionRevision,
  token: string,
  revisadaEstado?: string,
): Promise<RevisionResult> {
  const { webUrl } = getConfig();

  if (!webUrl) {
    return { ok: false, status: null, por: null, expiraAt: null, error: "VITE_WEB_API_URL no definida en .env" };
  }

  try {
    const res = await fetchWithTimeout(
      `${webUrl}/api/electron/solicitudes/${encodeURIComponent(id)}/revision`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Operador-Token": token,
          ...authHeaders(),
        },
        body: JSON.stringify({ accion, ...(revisadaEstado ? { revisadaEstado } : {}) }),
      },
    );

    if (res.ok) {
      return { ok: true, status: res.status, por: null, expiraAt: null, error: null };
    }

    let por: string | null = null;
    let expiraAt: number | null = null;
    let apiError: string | null = null;

    try {
      const body = (await res.json()) as Record<string, unknown>;
      por = typeof body.por === "string" ? body.por : null;
      expiraAt = typeof body.expiraAt === "number" ? body.expiraAt : null;
      apiError = typeof body.error === "string" ? body.error : null;
    } catch {
      apiError = `HTTP ${res.status}`;
    }

    return { ok: false, status: res.status, por, expiraAt, error: apiError };
  } catch (error) {
    return { ok: false, status: null, por: null, expiraAt: null, error: `Sin respuesta (${errorMessage(error)})` };
  }
}

/** Elimina la configuracion Gmail guardada en la nube. */
export async function borrarGmailConfigWeb(): Promise<ApiResult<{ ok: boolean }>> {
  const { webUrl } = getConfig();
  const started = performance.now();
  try {
    const res = await fetchWithTimeout(`${webUrl}/api/electron/gmail-config`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      return ok(res.status, latencyMs, { ok: true });
    }
    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(null, Math.round(performance.now() - started), `Sin respuesta (${errorMessage(error)})`);
  }
}

/** Marca informativa compartida: la primera apertura gana, sin tomar cargo. */
export async function registrarVistaSolicitud(
  id: string,
  token: string,
): Promise<ApiResult<{ primeraVista: unknown }>> {
  const { webUrl } = getConfig();
  if (!webUrl) return fail(null, 0, "URL de la web no configurada.");
  const started = performance.now();
  try {
    const res = await fetchWithTimeout(`${webUrl}/api/electron/solicitudes/${encodeURIComponent(id)}/visto`, {
      method: "POST",
      headers: { ...authHeaders(), "X-Operador-Token": token },
      signal: AbortSignal.timeout(12_000),
    });
    const latency = Math.round(performance.now() - started);
    if (!res.ok) return fail(res.status, latency, await readApiError(res) ?? `HTTP ${res.status}`);
    return ok(res.status, latency, await res.json() as { primeraVista: unknown });
  } catch (error) {
    return fail(null, Math.round(performance.now() - started), errorMessage(error));
  }
}

/** Lee todas las colecciones y páginas para el respaldo; nunca usa la lista limitada de la UI. */
export async function fetchBackupDatabase(): Promise<Record<string, unknown>> {
  const { webUrl } = getConfig();
  const read = async (query = "") => {
    let res: Response;
    try {
      res = await fetch(`${webUrl}/api/electron/backup${query}`, {
        headers: authHeaders(), cache: "no-store", signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new Error("No se pudo conectar con el servicio de respaldo. Comprueba la conexión y que la web tenga publicada la ruta /api/electron/backup con acceso para la app. No se creó una copia incompleta.");
    }
    if (!res.ok) throw new Error(res.status === 404
      ? "La web necesita actualizarse para permitir respaldos completos. No se creó una copia incompleta."
      : (await readApiError(res)) ?? "No se pudo descargar el respaldo completo.");
    let body;
    try { body = await res.json(); }
    catch { throw new Error("La web no devolvió datos de respaldo. Actualiza la web para habilitar /api/electron/backup."); }
    if (body.ok !== true) throw new Error("Respuesta de respaldo incompleta.");
    return body;
  };
  const root = await read();
  if (!Array.isArray(root.collections)) throw new Error("Lista de colecciones incompleta.");
  const pending: string[] = [...root.collections];
  const visited = new Set<string>();
  const documents: Record<string, unknown> = {};
  for (let i = 0; i < pending.length; i++) {
    const collection = pending[i];
    if (visited.has(collection)) continue;
    visited.add(collection);
    let after: string | null = null;
    do {
      const params = new URLSearchParams({ collection });
      if (after) params.set("after", after);
      const page = await read(`?${params}`);
      if (!Array.isArray(page.documents)) throw new Error("Página de respaldo incompleta.");
      for (const document of page.documents) {
        if (typeof document.path !== "string" || !document.data || !Array.isArray(document.collections)) throw new Error("Documento de respaldo inválido.");
        documents[document.path] = document.data;
        pending.push(...document.collections);
      }
      if (page.next !== null && (typeof page.next !== "string" || page.next === after)) throw new Error("Paginación de respaldo inválida.");
      after = page.next;
    } while (after);
  }
  const assets: Array<{ url: string; name: string; base64: string }> = [];
  let assetCursor: string | null = null;
  const { blobToBase64 } = await import("../services/document-storage");
  do {
    const query = new URLSearchParams({ assets: "1" });
    if (assetCursor) query.set("after", assetCursor);
    const page = await read(`?${query}`);
    if (!Array.isArray(page.assets)) throw new Error("Listado de imágenes incompleto.");
    for (const asset of page.assets) {
      const url = new URL(asset.url, webUrl);
      if (url.origin !== new URL(webUrl).origin && !(url.protocol === "https:" && url.hostname.endsWith(".public.blob.vercel-storage.com"))) {
        throw new Error("Origen de archivo de respaldo no reconocido.");
      }
      let response: Response;
      try {
        response = await fetch(url.href, { credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(60_000) });
      } catch {
        throw new Error(`No se pudo descargar el archivo ${asset.name}. Revisa la conexión y el acceso al almacenamiento de imágenes. No se creó una copia incompleta.`);
      }
      if (!response.ok) throw new Error(`No se pudo respaldar el archivo ${asset.name}.`);
      const blob = await response.blob();
      if (typeof asset.size === "number" && blob.size !== asset.size) throw new Error(`Descarga incompleta: ${asset.name}.`);
      assets.push({ url: url.href, name: asset.name, base64: await blobToBase64(blob) });
    }
    if (page.next !== null && (typeof page.next !== "string" || page.next === assetCursor)) throw new Error("Paginación de archivos inválida.");
    assetCursor = page.next;
  } while (assetCursor);
  return { collections: [...visited], documents, assets };
}

/* ── Administración desde APPv2 ── */

export interface OperadorAdmin {
  id: string;
  nombre: string;
  color: string;
  activo: boolean;
}

function jsonHeaders(): HeadersInit {
  return { "Content-Type": "application/json", ...authHeaders() };
}

async function adminRequest<T>(
  path: string,
  init?: RequestInit,
): Promise<ApiResult<T>> {
  const { webUrl } = getConfig();
  if (!webUrl) return fail(null, 0, "VITE_WEB_API_URL no definida en .env");

  const started = performance.now();
  try {
    const res = await fetchWithTimeout(`${webUrl}${path}`, {
      cache: "no-store",
      ...init,
    });
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      return ok(res.status, latencyMs, (await res.json()) as T);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(null, Math.round(performance.now() - started), `Sin respuesta (${errorMessage(error)})`);
  }
}

export function listarOperadoresAdmin(): Promise<ApiResult<{ ok: boolean; operadores: OperadorAdmin[] }>> {
  return adminRequest("/api/electron/operadores?all=true", { headers: authHeaders() });
}

export function crearOperadorAdmin(payload: { nombre: string; color?: string }): Promise<ApiResult<{ ok: boolean; operador: OperadorAdmin }>> {
  return adminRequest("/api/electron/operadores", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify(payload),
  });
}

export function actualizarOperadorAdmin(
  id: string,
  payload: { nombre?: string; color?: string; activo?: boolean },
): Promise<ApiResult<{ ok: boolean; operador: OperadorAdmin }>> {
  return adminRequest(`/api/electron/operadores/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: jsonHeaders(),
    body: JSON.stringify(payload),
  });
}

export function eliminarOperadorAdmin(id: string): Promise<ApiResult<{ ok: boolean }>> {
  return adminRequest(`/api/electron/operadores/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: authHeaders(),
  });
}

export type SiteMode = "live" | "construction";

export function obtenerSiteMode(): Promise<ApiResult<{ ok: boolean; mode: SiteMode; persistent: boolean }>> {
  return adminRequest("/api/electron/site-mode", { headers: authHeaders() });
}

export function guardarSiteMode(mode: SiteMode): Promise<ApiResult<{ ok: boolean; mode: SiteMode; persistent: boolean }>> {
  return adminRequest("/api/electron/site-mode", {
    method: "PUT",
    headers: jsonHeaders(),
    body: JSON.stringify({ mode }),
  });
}

export function renombrarEquipo(key: string, alias: string | null): Promise<ApiResult<{ ok: boolean; device: DispositivoRemoto }>> {
  return adminRequest(`/api/electron/devices/${encodeURIComponent(key)}/alias`, {
    method: "PATCH",
    headers: jsonHeaders(),
    body: JSON.stringify({ alias }),
  });
}

export interface FcmDeviceRemoto {
  deviceId: string;
  platform: string;
  app: string;
  deviceModel: string | null;
  appVersion: string | null;
  lastIp: string | null;
  pais: string | null;
  region: string | null;
  ciudad: string | null;
  lastSeenAt: string | null;
}

export function listarFcmDevices(): Promise<ApiResult<{ ok: boolean; devices: FcmDeviceRemoto[] }>> {
  return adminRequest("/api/electron/fcm-devices", { headers: authHeaders() });
}

export function eliminarFcmDevices(
  options: { all?: boolean; staleDays?: number },
): Promise<ApiResult<{ ok: boolean; deleted: number }>> {
  const params = new URLSearchParams();
  if (options.all) params.set("all", "true");
  else if (options.staleDays) params.set("staleDays", String(options.staleDays));
  return adminRequest(`/api/electron/fcm-devices?${params.toString()}`, {
    method: "DELETE",
    headers: authHeaders(),
  });
}

export interface ExcelPreviewItem {
  id: string;
  name: string;
  price: number | null;
  capacity: string;
  group: string;
  serie: string;
  technicalDetails: { label: string; value: string }[];
}

export async function previsualizarExcelProductos(
  file: File,
): Promise<ApiResult<{ ok: boolean; items: ExcelPreviewItem[]; sheet: string; total: number }>> {
  const { webUrl } = getConfig();
  if (!webUrl) return fail(null, 0, "VITE_WEB_API_URL no definida en .env");

  const started = performance.now();
  try {
    const formData = new FormData();
    formData.append("file", file);

    const res = await fetchWithTimeout(`${webUrl}/api/electron/productos/import/preview`, {
      method: "POST",
      headers: { ...authHeaders() },
      body: formData,
    });
    const latencyMs = Math.round(performance.now() - started);

    if (res.ok) {
      const data = (await res.json()) as {
        ok: boolean;
        items: ExcelPreviewItem[];
        sheet: string;
        total: number;
      };
      return ok(res.status, latencyMs, data);
    }

    const apiError = await readApiError(res);
    return fail(res.status, latencyMs, apiError ?? `HTTP ${res.status}`);
  } catch (error) {
    return fail(null, Math.round(performance.now() - started), `Sin respuesta (${errorMessage(error)})`);
  }
}
