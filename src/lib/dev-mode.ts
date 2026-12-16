/**
 * Modo desarrollo: simula el backend (API web + Firestore) para poder crear
 * cotizaciones, OTs y productos sin mover nada en Firebase.
 *
 * Solo puede activarse en builds de desarrollo (`import.meta.env.DEV`); en
 * producción estas funciones quedan inertes y no interceptan nada.
 *
 * Además de simular el backend, permite inyectar los errores típicos que puede
 * devolver Firebase (permisos, cuota, disponibilidad, timeout…) para probar el
 * manejo de errores de la app.
 */

export type DevErrorKey =
  | "permission-denied"
  | "unavailable"
  | "deadline-exceeded"
  | "resource-exhausted"
  | "not-found"
  | "invalid-argument"
  | "internal"
  | "network";

export interface DevErrorInfo {
  key: DevErrorKey;
  label: string;
  /** Código HTTP con el que se simula; `null` = fallo de red (fetch rechaza). */
  status: number | null;
  message: string;
}

export const DEV_ERRORS: DevErrorInfo[] = [
  {
    key: "permission-denied",
    label: "Permisos insuficientes (reglas)",
    status: 403,
    message: "7 PERMISSION_DENIED: Missing or insufficient permissions.",
  },
  {
    key: "unavailable",
    label: "Servicio no disponible",
    status: 503,
    message: "14 UNAVAILABLE: The service is currently unavailable.",
  },
  {
    key: "deadline-exceeded",
    label: "Timeout (deadline excedido)",
    status: 504,
    message: "4 DEADLINE_EXCEEDED: Deadline exceeded.",
  },
  {
    key: "resource-exhausted",
    label: "Cuota agotada (rate limit)",
    status: 429,
    message: "8 RESOURCE_EXHAUSTED: Quota exceeded.",
  },
  {
    key: "not-found",
    label: "Documento no encontrado",
    status: 404,
    message: "5 NOT_FOUND: The document was not found.",
  },
  {
    key: "invalid-argument",
    label: "Argumento inválido",
    status: 400,
    message: "3 INVALID_ARGUMENT: Invalid argument.",
  },
  {
    key: "internal",
    label: "Error interno",
    status: 500,
    message: "13 INTERNAL: Internal error.",
  },
  {
    key: "network",
    label: "Sin conexión (network)",
    status: null,
    message: "Failed to fetch",
  },
];

export type DevErrorMode = "none" | "random" | DevErrorKey;

export interface DevModeConfig {
  source: "demo" | "snapshot";
  /** Intercepta la API/Firebase y trabaja contra un almacén local. */
  enabled: boolean;
  /** Error a inyectar: `none`, `random` o un error concreto. */
  error: DevErrorMode;
  /** Probabilidad (0..1) cuando `error` es `random`. */
  errorRate: number;
  /** Latencia simulada por llamada (ms). */
  latencyMs: number;
}

const STORAGE_KEY = "fica:dev:mock";

const listeners = new Set<(config: DevModeConfig) => void>();

function defaults(): DevModeConfig {
  return { enabled: false, source: "demo", error: "none", errorRate: 0.3, latencyMs: 0 };
}

function load(): DevModeConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults();
    const parsed = JSON.parse(raw) as Partial<DevModeConfig>;
    return { ...defaults(), ...parsed };
  } catch {
    return defaults();
  }
}

let config = load();

/** ¿Estamos en un build de desarrollo? (Vite dev / tauri dev). */
export function isDevEnvironment(): boolean {
  return Boolean(import.meta.env.DEV);
}

/** ¿El mock está activo ahora mismo? (solo puede ser true en dev). */
export function isMockActive(): boolean {
  return isDevEnvironment() && config.enabled;
}

export function getDevModeConfig(): DevModeConfig {
  return { ...config };
}

export function setDevModeConfig(patch: Partial<DevModeConfig>): void {
  config = { ...config, ...patch };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    /* sin almacenamiento */
  }
  listeners.forEach((listener) => listener(getDevModeConfig()));
}

export function subscribeDevMode(
  listener: (config: DevModeConfig) => void,
): () => void {
  listeners.add(listener);
  listener(getDevModeConfig());
  return () => {
    listeners.delete(listener);
  };
}

export interface DevInjectedError {
  /** `null` = fallo de red (fetch rechaza, como un corte de conexión). */
  status: number | null;
  message: string;
}

/** Decide si esta llamada debe fallar y con qué error, según la config. */
export function decideDevError(): DevInjectedError | null {
  if (config.error === "none") return null;

  if (config.error === "random") {
    if (Math.random() > config.errorRate) return null;
    const pick = DEV_ERRORS[Math.floor(Math.random() * DEV_ERRORS.length)];
    return { status: pick.status, message: pick.message };
  }

  const info = DEV_ERRORS.find((entry) => entry.key === config.error);
  return info ? { status: info.status, message: info.message } : null;
}

/** Espera la latencia simulada configurada (0 = sin espera). */
export async function devLatency(): Promise<void> {
  if (config.latencyMs > 0) {
    await new Promise((resolve) => window.setTimeout(resolve, config.latencyMs));
  }
}

/** ¿La URL pertenece a la API de la app (la que hay que simular)? */
export function isAppApiUrl(url: string): boolean {
  return url.includes("/api/electron/") || url.includes("/api/catalog-config");
}

let installed = false;
let productionFetch: typeof fetch | null = null;

/** Solo estas lecturas pueden salir del entorno local al crear una copia. */
export async function readDevSnapshotResource(path: string): Promise<unknown> {
  if (!isMockActive() || !productionFetch) throw new Error("Activa DEV antes de copiar los datos.");
  const allowed = [
    "/api/electron/solicitudes?tipo=all",
    "/api/electron/operadores",
    "/api/electron/productos",
    "/api/catalog-config",
  ];
  if (!allowed.includes(path)) throw new Error("Lectura no permitida para la copia local.");
  const { getConfig } = await import("./config");
  const { getEffectiveSecret } = await import("./secret");
  const { webUrl } = getConfig();
  if (!webUrl) throw new Error("Configura la conexión con la web antes de copiar datos.");
  let res: Response;
  try {
    res = await productionFetch(`${webUrl.replace(/\/$/, "")}${path}`, {
      method: "GET", cache: "no-store",
      headers: { Authorization: `Bearer ${getEffectiveSecret()}` },
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    const label = path.includes("solicitudes") ? "cotizaciones y soporte" : "perfiles";
    throw new Error(`No se pudo conectar con la web para leer ${label}. Revisa la conexión, la URL configurada y el acceso CORS de ${path}.`);
  }
  if (!res.ok) throw new Error(`No se pudo copiar ${path} (HTTP ${res.status}).`);
  return res.json();
}

/** Espacio separado también para cachés, precios y operaciones pendientes. */
export function devStorageKey(key: string): string {
  return isMockActive() ? `fica:dev:${getDevModeConfig().source}:${key}` : key;
}

/**
 * Envuelve `window.fetch` para desviar las llamadas a la API hacia el backend
 * simulado cuando el mock está activo. Solo se instala en desarrollo.
 */
export function installDevFetchMock(): void {
  if (installed || !isDevEnvironment()) return;
  installed = true;

  const original = window.fetch.bind(window);
  productionFetch = original;
  // El cambio de entorno se completa con la recarga. Una petición en vuelo
  // del entorno local nunca debe salir a producción durante esa transición.
  const localSession = isMockActive();

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (localSession) {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;

      if (isAppApiUrl(url)) {
        const { handleDevRequest } = await import("./dev-backend");
        if (input instanceof Request) {
          const request = new Request(input, init);
          return handleDevRequest(url, {
            method: request.method, headers: request.headers,
            body: ["GET", "HEAD"].includes(request.method) ? undefined : await request.text(),
          });
        }
        return handleDevRequest(url, init);
      }
    }
    return original(input, init);
  };
}
