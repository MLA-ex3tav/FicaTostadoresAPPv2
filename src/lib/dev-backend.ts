import { getDevModeConfig, isMockActive } from "./dev-mode";
/**
 * Backend simulado para el modo dev (ver `dev-mode.ts`).
 *
 * Mantiene solicitudes, productos, configuración de catálogos, Gmail y modo
 * simulación en un almacén en localStorage. `installDevFetchMock()` desvía las
 * llamadas a la API hacia aquí, y `catalog.ts` / `catalog-config.ts` leen de
 * este mismo almacén, de modo que la app funciona igual pero sin tocar Firebase.
 */

import {
  defaultCatalogConfig,
  type CatalogConfigData,
  type OperadorPublico,
} from "./web-api";
import { parseTimestampMs, sortNewestFirst } from "./recency";

type Registro = Record<string, unknown>;

interface DevFolios {
  cotizacion: number;
  mantenimiento: number;
  ot: number;
}

interface DevStore {
  copiedAt?: string;
  operadores: Record<string, OperadorPublico>;
  solicitudes: Record<string, Registro>;
  productos: Record<string, Registro>;
  catalogConfig: CatalogConfigData;
  gmail: { email: string; password: string } | null;
  folios: DevFolios;
  siteMode?: "live" | "construction";
  deviceAliases?: Record<string, string>;
}

const SNAPSHOT_KEY = "fica:dev:real-snapshot";
const STORE_KEY = getDevModeConfig().source === "snapshot" ? SNAPSHOT_KEY : "fica:dev:store";

export interface DevSnapshot {
  solicitudes: Registro[];
  productos: Registro[];
  operadores: OperadorPublico[];
  catalogConfig: CatalogConfigData;
  cotizacion: number;
  ot: number;
}

export function hasDevSnapshot(): boolean {
  try { return Boolean(JSON.parse(localStorage.getItem(SNAPSHOT_KEY) ?? "null")?.copiedAt); }
  catch { return false; }
}

/** Publica la copia completa de forma atómica. Solo pisa la copia si se pide. */
export function saveDevSnapshot(
  snapshot: DevSnapshot,
  options?: { overwrite?: boolean },
): void {
  if (!isMockActive()) throw new Error("Activa DEV antes de copiar los datos.");
  if (hasDevSnapshot() && !options?.overwrite) return;
  const indexed = (items: Registro[]) => Object.fromEntries(items.map((item) => [String(item.id), item]));
  const next: DevStore = {
    ...emptyStore(),
    copiedAt: new Date().toISOString(),
    solicitudes: indexed(snapshot.solicitudes),
    productos: indexed(snapshot.productos),
    operadores: Object.fromEntries(snapshot.operadores.map((op) => [op.id, op])),
    catalogConfig: snapshot.catalogConfig,
    folios: {
      cotizacion: snapshot.cotizacion,
      mantenimiento: 1,
      ot: snapshot.ot,
    },
  };
  // No ocultar errores de cuota: solo se cambia de entorno si la copia quedó guardada.
  localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(next));
  store = null;
}

function seedFolios(): DevFolios {
  return { cotizacion: 3240, mantenimiento: 1, ot: 1286 };
}

function formatFolio(numero: number): string {
  return `CO ${String(numero).padStart(5, "0")}`;
}

function formatFolioCm(numero: number): string {
  return `CM ${String(numero).padStart(5, "0")}`;
}

function formatFolioOt(numero: number): string {
  return `OT ${String(numero).padStart(4, "0")}`;
}

function parseFolio(
  value: unknown,
  tipo?: "cotizacion" | "ot" | "mantenimiento",
): number | null {
  const text = String(value ?? "").trim().toUpperCase();
  if (!text) return null;
  const prefijo = text.match(/^(CO|CT|OT|CM)[\s-]*/i);
  if (prefijo) {
    const encontrado = prefijo[1].toUpperCase();
    if (
      tipo === "cotizacion" &&
      (encontrado === "OT" || encontrado === "CM")
    ) {
      return null;
    }
    if (tipo === "ot" && encontrado !== "OT") return null;
    if (tipo === "mantenimiento" && encontrado !== "CM") return null;
  }
  const digits = text.replace(/^(?:CO|CT|OT|CM)[\s-]*/i, "").trim();
  if (!/^\d{1,9}$/.test(digits)) return null;
  const numero = Number(digits);
  return Number.isSafeInteger(numero) && numero >= 1 ? numero : null;
}

function describirOcupanteDev(item: Registro, excluir?: string): string {
  const nombre =
    typeof item.clientName === "string" && item.clientName.trim()
      ? item.clientName.trim()
      : "otra solicitud";
  const referencias = [item.folio, item.folioOt]
    .map((value) => String(value ?? "").trim())
    .filter((value) => value.length > 0 && value !== excluir);

  return referencias.length > 0
    ? `${nombre} (${referencias.join(" · ")})`
    : nombre;
}

function infoOcupanteDev(id: string, item: Registro) {
  return {
    id,
    folio: typeof item.folio === "string" ? item.folio : null,
    folioOt: typeof item.folioOt === "string" ? item.folioOt : null,
    clientName:
      typeof item.clientName === "string" ? item.clientName : null,
    estado: typeof item.estado === "string" ? item.estado : null,
    enOT: item.enOT === true,
    esMantenimiento: item.esMantenimiento === true,
  };
}

function reservarFolioOt(store: DevStore): string {
  const folio = formatFolioOt(store.folios.ot);
  store.folios.ot += 1;
  return folio;
}

function asegurarFolioOt(store: DevStore, item: Registro): string {
  if (typeof item.folioOt === "string" && item.folioOt.trim()) {
    return item.folioOt;
  }
  const folioOt = reservarFolioOt(store);
  item.folioOt = folioOt;
  return folioOt;
}

/* â”€â”€ Datos de ejemplo â”€â”€ */

function seedOperadores(): Record<string, OperadorPublico> {
  return Object.fromEntries([
    { id: "dev-cheente", nombre: "Cheente", color: "#EF4444" },
    { id: "dev-camila", nombre: "Camila", color: "#10B981" },
    { id: "dev-maria-jose", nombre: "María José", color: "#3B82F6" },
  ].map((perfil) => [perfil.id, perfil]));
}

function seedProductos(): Record<string, Registro> {
  const list: Registro[] = [
    {
      id: "TLC-5",
      name: "Tostador de café TLC 5",
      modelo: "TLC-5",
      serie: "TLC-0005",
      catalog: "cafe",
      category: "cafe",
      capacity: "5 kg",
      listPrice: 2450000,
      description: "Tostador de café de especialidad para producción artesanal.",
      specs: ["Gas o eléctrico", "5 kg por batch", "Acero inoxidable"],
      features: [],
      images: [],
      variaciones: [
        { id: "gas", name: "Gas", price: 2450000 },
        { id: "electrico", name: "Eléctrico", price: 2790000 },
      ],
    },
    {
      id: "COM-30",
      name: "Tostador comercial 30",
      modelo: "COM-30",
      serie: "COM-0030",
      catalog: "frutos",
      category: "comercial",
      capacity: "30 kg",
      listPrice: 5900000,
      description: "Tostador comercial para maní, avellanas, trigo y semillas.",
      specs: ["Gas o leña", "30 kg por batch"],
      features: [],
      images: [],
      variaciones: [],
    },
    {
      id: "IND-120",
      name: "Tostador industrial 120",
      modelo: "IND-120",
      serie: "IND-0120",
      catalog: "frutos",
      category: "industrial",
      capacity: "120 kg",
      listPrice: 18500000,
      description: "Tostador industrial para plantas de producción continua.",
      specs: ["Alta capacidad", "120 kg por batch"],
      features: [],
      images: [],
      variaciones: [],
    },
  ];

  return Object.fromEntries(list.map((item) => [String(item.id), item]));
}

function seedSolicitudes(): Record<string, Registro> {
  const iso = (dias: number): string =>
    new Date(Date.now() - dias * 86_400_000).toISOString();

  const list: Registro[] = [
    {
      id: "COT-100001",
      folio: "CO 03238",
      estado: "pendiente",
      enOT: false,
      clientName: "Café del Patio · Demo",
      clientPhone: "+56 9 1111 2222",
      clientComuna: "Santiago",
      message: "Cotización de prueba (modo dev).",
      createdAt: iso(2),
      shipping: { city: "Santiago" },
      products: [
        { name: "Tostador de café TLC 5", quantity: 1, unitPrice: 2450000 },
      ],
    },
    {
      id: "COT-100002",
      folio: "CO 03239",
      folioOt: "OT 1285",
      estado: "aprobada_ot",
      enOT: true,
      clientName: "Tostaduría del Puerto · Demo",
      clientPhone: "+56 9 3333 4444",
      clientComuna: "Valparaíso",
      message: "OT de prueba (modo dev).",
      createdAt: iso(5),
      shipping: { city: "Valparaíso" },
      products: [
        { name: "Tostador comercial 30", quantity: 1, unitPrice: 5900000 },
      ],
    },
    {
      id: "SOP-200001",
      folio: "SOP-200001",
      estado: "pendiente",
      enOT: false,
      clientName: "Café del Sur · Demo",
      clientPhone: "+56 9 5555 6666",
      equipmentModel: "TLC-5",
      issueCategory: "mantencion",
      message: "Solicitud de soporte de prueba (modo dev).",
      createdAt: iso(1),
      products: [],
    },
    {
      id: "COT-100003", folio: "COT-100003", estado: "pendiente", enOT: false,
      clientName: "Frutos del Valle · Demo", clientComuna: "Talca",
      message: "Datos ficticios: comparar dos equipos y sus capacidades.",
      createdAt: iso(0), shipping: { city: "Talca" },
      products: [
        { name: "Tostador comercial 30", quantity: 2, unitPrice: 5900000 },
        { name: "Tostador industrial 120", quantity: 1, unitPrice: 18500000 },
      ],
    },
    {
      id: "COT-100004", folio: "COT-100004", estado: "pendiente", enOT: false,
      clientName: "Proyecto de cafetería · Demo",
      message: "Datos ficticios: solicitud sin teléfono ni dirección para probar datos incompletos.",
      createdAt: iso(7), products: [],
    },
  ];

  return Object.fromEntries(list.map((item) => [String(item.id), item]));
}

function emptyStore(): DevStore {
  return {
    operadores: {},
    solicitudes: {},
    productos: {},
    catalogConfig: defaultCatalogConfig,
    gmail: null,
    folios: seedFolios(),
    siteMode: "live",
  };
}

function seededStore(): DevStore {
  return {
    operadores: seedOperadores(),
    solicitudes: seedSolicitudes(),
    productos: seedProductos(),
    catalogConfig: defaultCatalogConfig,
    gmail: null,
    folios: seedFolios(),
    siteMode: "live",
  };
}

let store: DevStore | null = null;

/**
 * Repara el almacén dev afectado por el bug que ponía el precio CLP en 0 al
 * guardar un precio USD: si un producto quedó con CLP 0 y USD > 0, recupera el
 * CLP desde el seed cuando el producto existe ahí.
 */
function repararPreciosUsdDev(productos: Record<string, Registro>): boolean {
  const seeds = seedProductos();
  let changed = false;

  for (const [id, product] of Object.entries(productos)) {
    const seed = seeds[id];
    if (!seed) continue;

    const clp = Number(product.listPrice ?? product.price ?? product.precio ?? 0);
    const usd = Number(product.priceUsd ?? product.listPriceUsd ?? product.precioUsd ?? 0);
    const seedClp = Number(seed.listPrice ?? seed.price ?? seed.precio ?? 0);

    if (clp === 0 && usd > 0 && seedClp > 0) {
      product.listPrice = seedClp;
      changed = true;
    }
  }

  return changed;
}

function loadStore(): DevStore {
  if (store) return store;
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      // Los datos ficticios antiguos guardaron caracteres UTF-8 como Latin-1.
      const parsed = JSON.parse(raw, STORE_KEY === SNAPSHOT_KEY ? undefined : (key, value) =>
        typeof value === "string" && /^(clientName|clientAddress|clientComuna|message|city|addressLine1|name|description|nombre)$/.test(key)
          ? value.replace(/[\u00c2\u00c3][\u0080-\u00bf]/g, (pair) =>
              String.fromCharCode(((pair.charCodeAt(0) & 31) << 6) | (pair.charCodeAt(1) & 63)))
          : value
      ) as Partial<DevStore>;
      store = {
        copiedAt: parsed.copiedAt,
        operadores: parsed.operadores ?? seedOperadores(),
        solicitudes: parsed.solicitudes ?? {},
        productos: parsed.productos ?? {},
        catalogConfig: parsed.catalogConfig ?? defaultCatalogConfig,
        gmail: parsed.gmail ?? null,
        folios: parsed.folios ? { ...seedFolios(), ...parsed.folios } : seedFolios(),
      };
      if (repararPreciosUsdDev(store.productos)) {
        persistStore();
      }
      return store;
    }
  } catch {
    /* almacén corrupto: se regenera */
  }
  store = STORE_KEY === SNAPSHOT_KEY ? emptyStore() : seededStore();
  persistStore();
  return store;
}

function persistStore(): void {
  if (!store) return;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch {
    /* sin almacenamiento */
  }
}

const productoListeners = new Set<(productos: Registro[]) => void>();

function emitProductos(): void {
  const productos = getDevProductos();
  productoListeners.forEach((listener) => listener(productos));
}

/* â”€â”€ API pública para los servicios de la app â”€â”€ */

export function getDevProductos(): Registro[] {
  return sortNewestFirst(
    Object.values(loadStore().productos),
    (item) => parseTimestampMs(item.createdAt),
  );
}

export function subscribeDevProductos(
  listener: (productos: Registro[]) => void,
): () => void {
  productoListeners.add(listener);
  listener(getDevProductos());
  return () => {
    productoListeners.delete(listener);
  };
}

export function getDevCatalogConfig(): CatalogConfigData {
  return loadStore().catalogConfig;
}

/** Regenera los datos de ejemplo (productos, solicitudes, config). */
export function resetDevStore(): void {
  store = seededStore();
  persistStore();
  emitProductos();
}

/** Deja el almacén vacío (sin datos de ejemplo) manteniéndolo presente. */
export function clearDevStore(): void {
  store = emptyStore();
  persistStore();
  emitProductos();
}

/** Agrega un registro ficticio sin reemplazar los datos del usuario. */
export function createDevSolicitud(tipo: "cotizacion" | "soporte" | "mantencion" | "ot"): string {
  if (!isMockActive()) throw new Error("Activa el backend simulado para crear datos de prueba.");
  const current = loadStore();
  const soporte = tipo === "soporte";
  const mantencion = tipo === "mantencion";
  const ot = tipo === "ot";
  const id = `${soporte ? "SOP" : "COT"}-DEV-${crypto.randomUUID()}`;
  let folio = id;
  let folioOt: string | undefined;
  if (ot) {
    folioOt = reservarFolioOt(current);
    folio = folioOt;
  } else if (!soporte) {
    let numero = current.folios.cotizacion;
    const ocupados = new Set(Object.values(current.solicitudes).map((item) => item.folio));
    while (ocupados.has(formatFolio(numero))) numero += 1;
    folio = formatFolio(numero);
    current.folios.cotizacion = numero + 1;
  }
  current.solicitudes[id] = {
    id, folio, estado: ot ? "aprobada_ot" : "pendiente", enOT: ot,
    ...(folioOt ? { folioOt } : {}),
    clientName: soporte
      ? "Café del Sur · Demo"
      : mantencion
        ? "Mantención Demo · Café del Patio"
        : ot
          ? "Orden Demo · Café del Patio"
          : "Café del Patio · Demo",
    clientEmail: "pruebas@example.invalid", clientComuna: "Santiago",
    clientAddress: "Dirección de prueba 123",
    message: soporte
      ? "Solicitud ficticia: revisar el encendido y realizar mantención del tostador."
      : mantencion
        ? "Cotización ficticia de mantención preventiva del tostador."
        : ot
          ? "Orden de trabajo ficticia: tostador TLC 5 a gas para una cafetería."
          : "Cotización ficticia: tostador TLC 5 a gas para una cafetería.",
    createdAt: new Date().toISOString(),
    shipping: { city: "Santiago", addressLine1: "Dirección de prueba 123" },
    ...(soporte ? { source: "app", equipmentModel: "TLC-5", issueCategory: "falla_mecanica" } : {}),
    ...(mantencion ? { esMantenimiento: true, precioMantenimiento: 85000 } : {}),
    products: soporte ? [] : [{
      productId: "TLC-5", name: "Tostador de café TLC 5", quantity: 1,
      unitPrice: mantencion ? 0 : 2450000, variacionId: "gas", variacionName: "Gas",
      ...(mantencion ? { tipoMantenimiento: "Mantención preventiva" } : {}),
    }],
  };
  persistStore();
  return id;
}

export interface DevStoreStats {
  copiedAt?: string;
  operadores: number;
  solicitudes: number;
  productos: number;
  gmailConfigurado: boolean;
}

export function getDevStoreStats(): DevStoreStats {
  const current = loadStore();
  return {
    copiedAt: current.copiedAt,
    operadores: Object.keys(current.operadores).length,
    solicitudes: Object.keys(current.solicitudes).length,
    productos: Object.keys(current.productos).length,
    gmailConfigurado: Boolean(current.gmail),
  };
}

/* â”€â”€ Manejo de peticiones â”€â”€ */

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function readJsonBody(init?: RequestInit): Registro {
  const body = init?.body;
  if (typeof body === "string" && body) {
    try {
      return JSON.parse(body) as Registro;
    } catch {
      return {};
    }
  }
  return {};
}

function esSoporte(item: Registro): boolean {
  const estado = typeof item.estado === "string" ? item.estado : "";
  return (
    estado === "resuelta" ||
    estado === "cerrada" ||
    Boolean(item.equipmentModel) ||
    Boolean(item.issueCategory)
  );
}

function solicitudesDe(tipo: string): Registro[] {
  const all = sortNewestFirst(
    Object.values(loadStore().solicitudes),
    (item) => parseTimestampMs(item.createdAt),
  );
  if (tipo === "cotizaciones") return all.filter((item) => !esSoporte(item));
  if (tipo === "soporte") return all.filter(esSoporte);
  return all;
}

function listado(tipo: string): { ok: true; count: number; solicitudes: Registro[] } {
  const solicitudes = solicitudesDe(tipo);
  return { ok: true, count: solicitudes.length, solicitudes };
}

const PLACEHOLDER_IMAGE =
  "data:image/svg+xml;charset=utf-8," +
  encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' width='640' height='420'>" +
      "<rect width='100%' height='100%' fill='#1f2937'/>" +
      "<text x='50%' y='50%' fill='#9ca3af' font-family='sans-serif' font-size='30' " +
      "text-anchor='middle' dominant-baseline='middle'>IMAGEN DEV</text></svg>",
  );

/**
 * Resuelve una petición de la API contra el almacén local. Devuelve siempre una
 * `Response` (o rechaza con `TypeError` cuando el error simulado es de red).
 */
export async function handleDevRequest(
  url: string,
  init?: RequestInit,
): Promise<Response> {
  const current = loadStore();
  const { decideDevError, devLatency } = await import("./dev-mode");

  await devLatency();

  const injected = decideDevError();
  if (injected) {
    if (injected.status === null) {
      throw new TypeError(injected.message);
    }
    return json({ ok: false, error: injected.message }, injected.status);
  }

  const method = (init?.method ?? "GET").toUpperCase();
  const parsed = new URL(url, window.location.origin);
  const path = parsed.pathname;
  const body = readJsonBody(init);

  if (path === "/api/electron/operadores" && method === "GET") {
    return json({ ok: true, operadores: Object.values(current.operadores) });
  }
  if (path === "/api/electron/operadores" && method === "POST") {
    const nombre = typeof body.nombre === "string" ? body.nombre.trim() : "";
    if (!nombre || nombre.length > 80) {
      return json({ error: "El nombre es requerido (máx. 80 caracteres)." }, 400);
    }
    const color = typeof body.color === "string" && /^#[0-9a-f]{6}$/i.test(body.color)
      ? body.color : "#E8873A";
    const operador = { id: `dev-${crypto.randomUUID()}`, nombre, color };
    current.operadores[operador.id] = operador;
    persistStore();
    return json({ ok: true, operador }, 201);
  }
  if (path === "/api/electron/operadores/session" && method === "POST") {
    const operador = Object.values(current.operadores).find((op) => op.id === body.operadorId);
    if (!operador) return json({ error: "Perfil no encontrado." }, 404);
    return json({
      ok: true, nombre: operador.nombre, color: operador.color,
      token: `dev-only:${operador.id}`,
      expiraAt: Date.now() + 24 * 60 * 60 * 1000,
    });
  }

  const idFrom = (match: RegExpMatchArray | null): string =>
    match ? decodeURIComponent(match[1]) : "";

  const devicesAliasMatch = path.match(/^\/api\/electron\/devices\/([^/]+)\/alias$/);

  /* Solicitudes */
  const reviewMatch = path.match(/^\/api\/electron\/solicitudes\/([^/]+)\/(revision|visto)$/);  if (reviewMatch && method === "POST") {
    const item = current.solicitudes[idFrom(reviewMatch)];
    const token = new Headers(init?.headers).get("X-Operador-Token") ?? "";
    const operador = token.startsWith("dev-only:") ? current.operadores[token.slice(9)] : null;
    if (!item) return json({ error: "Solicitud no encontrada." }, 404);
    if (!operador) return json({ error: "Selecciona un perfil de esta copia local." }, 401);
    if (reviewMatch[2] === "visto") {
      item.primeraVista ??= { operadorId: operador.id, nombre: operador.nombre, vistaAt: Date.now() };
      persistStore();
      return json({ ok: true, primeraVista: item.primeraVista });
    }
    const accion = String(body.accion ?? "");
    if (!["tomar", "renovar", "forzar", "liberar", "completar"].includes(accion)) {
      return json({ error: "Acción de revisión inválida." }, 400);
    }
    if (accion === "liberar" || accion === "completar") {
      Object.assign(item, { revisionOperadorId: null, revisionOperadorNombre: null, revisionExpiraAt: null });
      if (accion === "completar") {
        Object.assign(item, { revisadaPorId: operador.id, revisadaPorNombre: operador.nombre, revisadaAt: new Date().toISOString(), revisadaEstado: body.revisadaEstado ?? null });
      }
    } else {
      Object.assign(item, { revisionOperadorId: operador.id, revisionOperadorNombre: operador.nombre, revisionExpiraAt: Date.now() + 300000 });
    }
    persistStore();
    return json({ ok: true });
  }
  const estadoMatch = path.match(/^\/api\/electron\/solicitudes\/([^/]+)\/estado$/);
  if (estadoMatch && method === "PATCH") {
    const id = idFrom(estadoMatch);
    const existing = current.solicitudes[id];
    if (existing) {
      const estado = String(body.estado ?? existing.estado ?? "pendiente");
      existing.estado = estado;
      if (estado === "aprobada_ot" || body.enOT === true) {
        if (!existing.aprobadaAt) {
          existing.aprobadaAt = new Date().toISOString();
        }
        asegurarFolioOt(current, existing);
      }
      // Igual que la web: una OT sin cotización recibe número CO al volver.
      const vuelve = !["aprobada_ot", "en_produccion", "terminada", "entregada"].includes(estado);
      if (vuelve && /^OT\b/.test(String(existing.folio ?? ""))) {
        existing.folio = formatFolio(current.folios.cotizacion);
        current.folios.cotizacion += 1;
        persistStore();
        return json({ ok: true, folio: existing.folio });
      }
      persistStore();
    }
    return json({ ok: true });
  }

  const solicitudMatch = path.match(/^\/api\/electron\/solicitudes\/([^/]+)$/);
  if (solicitudMatch && method === "PATCH") {
    const id = idFrom(solicitudMatch);
    const existing = current.solicitudes[id] ?? { id };

    const esMantenimiento = existing.esMantenimiento === true;
    const manualCoTexto = String(body.numeroCotizacion ?? "").trim();
    const manualCoNumero = manualCoTexto
      ? parseFolio(
          manualCoTexto,
          esMantenimiento ? "mantenimiento" : "cotizacion",
        )
      : null;
    if (manualCoTexto && manualCoNumero === null) {
      return json(
        {
          error: esMantenimiento
            ? "Número de mantención inválido. Usa el formato CM 00001."
            : "Número de cotización inválido. Usa el formato CO 03240.",
        },
        400,
      );
    }

    const manualOtTexto = String(body.numeroOtManual ?? "").trim();
    const manualOtNumero = manualOtTexto
      ? parseFolio(manualOtTexto, "ot")
      : null;
    if (manualOtTexto && manualOtNumero === null) {
      return json(
        { error: "Número de OT inválido. Usa el formato OT 1286." },
        400,
      );
    }

    const campos = { ...body };
    delete campos.folio;
    delete campos.id;
    delete campos.folioOt;
    delete campos.folioOtManual;
    Object.assign(existing, campos);

    if (manualCoNumero !== null) {
      const nuevoFolio = esMantenimiento
        ? formatFolioCm(manualCoNumero)
        : formatFolio(manualCoNumero);
      const legado = `CT${manualCoNumero}`;
      const ocupante = Object.entries(current.solicitudes).find(
        ([entryId, item]) =>
          entryId !== id &&
          (String(item.folio ?? "") === nuevoFolio ||
            String(item.id ?? "") === nuevoFolio ||
            entryId === nuevoFolio ||
            String(item.folio ?? "") === legado ||
            String(item.id ?? "") === legado),
      );

      if (ocupante) {
        return json(
          {
            error: `El número ${nuevoFolio} ya está en uso por ${describirOcupanteDev(
              ocupante[1],
              nuevoFolio,
            )}. Elige otro.`,
            ocupante: infoOcupanteDev(ocupante[0], ocupante[1]),
          },
          409,
        );
      }

      existing.folio = nuevoFolio;
      if (esMantenimiento) {
        current.folios.mantenimiento = Math.max(
          current.folios.mantenimiento,
          manualCoNumero + 1,
        );
      } else {
        current.folios.cotizacion = Math.max(
          current.folios.cotizacion,
          manualCoNumero + 1,
        );
      }
    }

    if (manualOtNumero !== null) {
      const nuevoFolioOt = formatFolioOt(manualOtNumero);
      const ocupante = Object.entries(current.solicitudes).find(
        ([entryId, item]) =>
          entryId !== id && String(item.folioOt ?? "") === nuevoFolioOt,
      );

      if (ocupante) {
        return json(
          {
            error: `El número ${nuevoFolioOt} ya está en uso por ${describirOcupanteDev(
              ocupante[1],
              nuevoFolioOt,
            )}. Elige otro.`,
            ocupante: infoOcupanteDev(ocupante[0], ocupante[1]),
          },
          409,
        );
      }

      if (/^OT\b/.test(String(existing.folio ?? ""))) existing.folio = nuevoFolioOt;
      existing.folioOt = nuevoFolioOt;
      existing.folioOtManual = true;
      current.folios.ot = Math.max(current.folios.ot, manualOtNumero + 1);
    }

    current.solicitudes[id] = existing;
    persistStore();
    return json({
      ok: true,
      id,
      estado: existing.estado ?? "pendiente",
      ...(existing.folio ? { folio: existing.folio } : {}),
      ...(existing.folioOt ? { folioOt: existing.folioOt } : {}),
    });
  }

  if (solicitudMatch && method === "DELETE") {
    const id = idFrom(solicitudMatch);
    const item = current.solicitudes[id];
    if (item) {
      const numeroCm = item.folio ? parseFolio(item.folio, "mantenimiento") : null;
      if (numeroCm !== null && current.folios.mantenimiento === numeroCm + 1) {
        current.folios.mantenimiento = numeroCm;
      }
      const numeroCo = item.folio ? parseFolio(item.folio, "cotizacion") : null;
      if (numeroCo !== null && current.folios.cotizacion === numeroCo + 1) {
        current.folios.cotizacion = numeroCo;
      }
      const numeroOt = item.folioOt ? parseFolio(item.folioOt, "ot") : null;
      if (numeroOt !== null && current.folios.ot === numeroOt + 1) {
        current.folios.ot = numeroOt;
      }
    }
    delete current.solicitudes[id];
    persistStore();
    return json({ ok: true });
  }

  if (path === "/api/electron/solicitudes" && method === "GET") {
    const tipo = parsed.searchParams.get("tipo") ?? "cotizaciones";
    if (tipo === "all") {
      return json({ ok: true, cotizaciones: listado("cotizaciones"), soporte: listado("soporte") });
    }
    return json(listado(tipo));
  }

  if (path === "/api/electron/soporte" && method === "POST") {
    const name = String(body.name ?? "").trim();
    const phone = String(body.phone ?? "").trim();
    const equipmentModel = String(body.equipmentModel ?? "").trim();
    const issueDescription = String(body.issueDescription ?? "").trim();
    const issueCategory = String(body.issueCategory ?? "otro").trim() || "otro";

    if (!name || !phone || !equipmentModel || !issueDescription) {
      return json({ error: "Datos de servicio técnico inválidos." }, 400);
    }

    const id = `SOP-APP-${crypto.randomUUID().slice(0, 8)}`;
    current.solicitudes[id] = {
      id,
      source: "app",
      estado: "abierta",
      clientName: name,
      clientPhone: phone,
      clientEmail: String(body.email ?? "").trim() || null,
      equipmentModel,
      issueCategory,
      issueDescription,
      equipmentLocation: String(body.equipmentLocation ?? "").trim() || null,
      createdAt: new Date().toISOString(),
    };
    persistStore();
    return json({ ok: true, id, message: "Solicitud de soporte registrada." }, 201);
  }

  if (path === "/api/electron/solicitudes" && method === "POST") {
    // Igual que la web: sin estado se registra una cotización pendiente.
    const estado = String(body.estado ?? "pendiente");
    const enOT = typeof body.enOT === "boolean" ? body.enOT : estado === "aprobada_ot";
    const esMantenimiento = body.esMantenimiento === true;
    const manualTexto = String(body.numeroCotizacion ?? "").trim();
    const manualNumero = manualTexto
      ? parseFolio(
          manualTexto,
          esMantenimiento ? "mantenimiento" : "cotizacion",
        )
      : null;

    if (manualTexto && manualNumero === null) {
      return json({ error: "Número de cotización inválido. Usa el formato CO 03240." }, 400);
    }

    const manualOtTexto = String(body.numeroOtManual ?? "").trim();
    const manualOtNumero = manualOtTexto ? parseFolio(manualOtTexto, "ot") : null;

    if (manualOtTexto && manualOtNumero === null) {
      return json({ error: "Número de OT inválido. Usa el formato OT 1286." }, 400);
    }

    const requestId = String(body.id ?? "");
    const existing = requestId ? current.solicitudes[requestId] : undefined;

    let folio = typeof existing?.folio === "string" ? existing.folio : "";
    let folioOt =
      typeof existing?.folioOt === "string" && existing.folioOt.trim()
        ? existing.folioOt
        : null;

    const folioOtSolicitado =
      manualOtNumero !== null ? formatFolioOt(manualOtNumero) : null;

    if (enOT && folioOtSolicitado) {
      const ocupanteOt = Object.values(current.solicitudes).find(
        (item) => item.folioOt === folioOtSolicitado,
      );
      if (ocupanteOt) {
        return json(
          {
            error: `El número ${folioOtSolicitado} ya está en uso por ${describirOcupanteDev(
              ocupanteOt,
              folioOtSolicitado,
            )}. Elige otro.`,
          },
          409,
        );
      }
    }

    const sinCotizacion =
      body.sinCotizacion === true && enOT && !esMantenimiento && manualNumero === null;

    if (!existing) {
      if (sinCotizacion) {
        // OT directa: sin número CO; el folio es el de la OT (más abajo).
      } else if (esMantenimiento) {
        const numero = manualNumero ?? current.folios.mantenimiento;
        folio = formatFolioCm(numero);

        const ocupado = Object.values(current.solicitudes).some(
          (item) => item.folio === folio || item.id === folio,
        );
        if (ocupado) {
          return json({ error: `Ese número de mantención (${folio}) ya está ocupado.` }, 409);
        }

        current.folios.mantenimiento = Math.max(
          current.folios.mantenimiento,
          numero + 1,
        );
      } else {
        const numero = manualNumero ?? current.folios.cotizacion;
        folio = formatFolio(numero);

        const ocupado = Object.values(current.solicitudes).some(
          (item) =>
            item.folio === folio ||
            item.id === folio ||
            item.folio === `CT${numero}` ||
            item.id === `CT${numero}`,
        );
        if (ocupado) {
          return json({ error: `Ese número de cotización (${folio}) ya está ocupado.` }, 409);
        }

        current.folios.cotizacion = Math.max(current.folios.cotizacion, numero + 1);
      }

      if (enOT) {
        if (folioOtSolicitado) {
          folioOt = folioOtSolicitado;
          current.folios.ot = Math.max(
            current.folios.ot,
            (manualOtNumero as number) + 1,
          );
        } else {
          folioOt = reservarFolioOt(current);
        }
        if (sinCotizacion) folio = folioOt;
      }
    } else if (enOT && !folioOt) {
      if (folioOtSolicitado) {
        folioOt = folioOtSolicitado;
        current.folios.ot = Math.max(
          current.folios.ot,
          (manualOtNumero as number) + 1,
        );
      } else {
        folioOt = reservarFolioOt(current);
      }
    }

    const id = requestId || folio;

    current.solicitudes[id] = {
      ...(existing ?? {}),
      ...body,
      id,
      folio,
      ...(folioOt ? { folioOt } : {}),
      estado,
      createdAt: body.createdAt ?? existing?.createdAt ?? new Date().toISOString(),
    };
    delete current.solicitudes[id].sinCotizacion;
    persistStore();
    return json({ ok: true, id, estado, folio, folioOt });
  }

  /* Productos */
  if (path === "/api/electron/productos/precios" && method === "GET") {
    const prices = Object.fromEntries(
      Object.entries(current.productos).map(([id, product]) => [
        id,
        {
          listPrice: product.listPrice,
          priceUsd: product.priceUsd,
        },
      ]),
    );
    return json({ ok: true, prices });
  }

  if (path === "/api/electron/productos/import/preview" && method === "POST") {
    return json({
      ok: true,
      items: [],
      sheet: "TABLA MAESTRA",
      total: 0,
      dev: true,
    });
  }

  const precioMatch = path.match(/^\/api\/electron\/productos\/([^/]+)\/precio$/);
  if (precioMatch && method === "PATCH") {
    const id = idFrom(precioMatch);
    const product = current.productos[id];
    if (product) {
      if (body.price !== undefined || body.listPrice !== undefined || body.precio !== undefined) {
        const price = Number(body.price ?? body.listPrice ?? body.precio ?? 0);
        product.listPrice = price;
      }
      if (body.priceUsd !== undefined || body.listPriceUsd !== undefined || body.precioUsd !== undefined) {
        const priceUsd = Number(body.priceUsd ?? body.listPriceUsd ?? body.precioUsd ?? 0);
        product.priceUsd = priceUsd;
      }
      persistStore();
      emitProductos();
    }
    return json({ ok: true });
  }

  const productoMatch = path.match(/^\/api\/electron\/productos\/([^/]+)$/);
  if (productoMatch && method === "PATCH") {
    const id = idFrom(productoMatch);
    const product = current.productos[id] ?? { id };
    Object.assign(product, body);
    current.productos[id] = product;
    persistStore();
    emitProductos();
    return json({ ok: true });
  }

  if (productoMatch && method === "DELETE") {
    delete current.productos[idFrom(productoMatch)];
    persistStore();
    emitProductos();
    return json({ ok: true });
  }

  if (path === "/api/electron/productos" && method === "POST") {
    const id = String(body.id ?? `PROD-${Date.now().toString().slice(-6)}`);
    current.productos[id] = {
      ...body,
      id,
      createdAt: body.createdAt ?? new Date().toISOString(),
    };
    persistStore();
    emitProductos();
    return json({ ok: true, id });
  }

  /* Gmail */
  if (path === "/api/electron/gmail-config" && method === "GET") {
    const includePassword = parsed.searchParams.get("includePassword") === "true";
    return json({
      email: current.gmail?.email ?? "",
      configured: Boolean(current.gmail),
      hasPassword: Boolean(current.gmail?.password),
      ...(includePassword ? { password: current.gmail?.password ?? "" } : {}),
    });
  }
  if (path === "/api/electron/gmail-config" && method === "POST") {
    const email = String(body.email ?? "").trim();
    const password = String(body.password ?? "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return json({ ok: false, error: "El correo no es válido." }, 400);
    }
    if (password.replace(/\s/g, "").length !== 16) {
      return json(
        { ok: false, error: "La contraseña de aplicación debe tener 16 caracteres." },
        400,
      );
    }
    current.gmail = { email, password };
    persistStore();
    return json({ email: current.gmail.email });
  }
  if (path === "/api/electron/gmail-config" && method === "DELETE") {
    current.gmail = null;
    persistStore();
    return json({ ok: true });
  }

  /* Numeración de cotizaciones y OT */
  if (path === "/api/electron/folios" && method === "GET") {
    return json({
      ok: true,
      cotizacion: { next: current.folios.cotizacion, folio: formatFolio(current.folios.cotizacion) },
      mantenimiento: { next: current.folios.mantenimiento, folio: formatFolioCm(current.folios.mantenimiento) },
      ot: { next: current.folios.ot, folio: formatFolioOt(current.folios.ot) },
    });
  }
  if (path === "/api/electron/folios" && method === "POST") {
    const tieneCotizacion = body.cotizacion !== undefined && body.cotizacion !== null;
    const tieneMantenimiento =
      body.mantenimiento !== undefined && body.mantenimiento !== null;
    const tieneOt = body.ot !== undefined && body.ot !== null;

    if (!tieneCotizacion && !tieneMantenimiento && !tieneOt) {
      return json({ error: 'Envía "cotizacion" y/o "ot" con el próximo número.' }, 400);
    }

    const activos = current.folios;
    const siguiente = { ...activos };

    if (tieneCotizacion) {
      const numero = parseFolio(body.cotizacion);
      if (numero === null) {
        return json({ error: "Número de cotización inválido. Usa el formato CO 03240." }, 400);
      }
      if (numero < activos.cotizacion) {
        return json({ error: "La próxima cotización no puede ser menor a la actual." }, 409);
      }
      siguiente.cotizacion = numero;
    }

    if (tieneMantenimiento) {
      const numero = parseFolio(body.mantenimiento, "mantenimiento");
      if (numero === null) {
        return json({ error: "Número de mantención inválido. Usa el formato CM 00001." }, 400);
      }
      if (numero < activos.mantenimiento) {
        return json({ error: "La próxima mantención no puede ser menor a la actual." }, 409);
      }
      siguiente.mantenimiento = numero;
    }

    if (tieneOt) {
      const numero = parseFolio(body.ot);
      if (numero === null) {
        return json({ error: "Número de OT inválido. Usa el formato OT 1286." }, 400);
      }
      if (numero < activos.ot) {
        return json({ error: "La próxima OT no puede ser menor a la actual." }, 409);
      }
      siguiente.ot = numero;
    }

    current.folios = siguiente;
    persistStore();

    return json({
      ok: true,
      cotizacion: { next: siguiente.cotizacion, folio: formatFolio(siguiente.cotizacion) },
      mantenimiento: { next: siguiente.mantenimiento, folio: formatFolioCm(siguiente.mantenimiento) },
      ot: { next: siguiente.ot, folio: formatFolioOt(siguiente.ot) },
    });
  }

  /* Equipos con PC Master (modo dev: datos de ejemplo) */
  if (path === "/api/electron/devices" && method === "GET") {
    const now = Date.now();
    const alias = (id: string): string | null => current.deviceAliases?.[id] ?? null;
    return json({
      ok: true,
      devices: [
        {
          instanceId: "dev-pc-master",
          hostname: "PC-DEMO-MASTER",
          alias: alias("dev-pc-master"),
          version: "dev",
          pcMaster: true,
          lastSeenAt: new Date(now - 5_000).toISOString(),
          secondsSinceLastSeen: 5,
          connected: true,
        },
        {
          instanceId: "dev-pc-secundario",
          hostname: "PC-DEMO-SECUNDARIO",
          alias: alias("dev-pc-secundario"),
          version: "dev",
          pcMaster: false,
          lastSeenAt: new Date(now - 120_000).toISOString(),
          secondsSinceLastSeen: 120,
          connected: false,
        },
      ],
    });
  }

  /* Alias de un equipo (modo dev) */
  if (devicesAliasMatch && method === "PATCH") {
    const key = decodeURIComponent(devicesAliasMatch[1]);
    const alias = typeof body.alias === "string" ? body.alias.trim() : "";
    current.deviceAliases = { ...(current.deviceAliases ?? {}) };
    if (alias) current.deviceAliases[key] = alias;
    else delete current.deviceAliases[key];
    persistStore();
    return json({
      ok: true,
      device: {
        instanceId: key,
        hostname: key,
        alias: current.deviceAliases[key] ?? null,
        version: "dev",
        pcMaster: key === "dev-pc-master",
        lastSeenAt: new Date().toISOString(),
        secondsSinceLastSeen: 0,
        connected: true,
      },
    });
  }

  /* Heartbeat */
  if (path === "/api/electron/heartbeat") {
    return json({ ok: true, lastSeenAt: new Date().toISOString() });
  }

  /* Subida de imágenes */
  if (path === "/api/electron/upload" && method === "POST") {
    return json({ ok: true, url: PLACEHOLDER_IMAGE });
  }
  if (path === "/api/electron/upload" && method === "DELETE") {
    const urls = Array.isArray(body.urls)
      ? body.urls
      : typeof body.url === "string"
        ? [body.url]
        : [];
    return json({ ok: true, deleted: urls.length, failed: [] });
  }

  /* Configuración de catálogos */
  /* Ping de conectividad: en DEV siempre responde. */
  if (path === "/api/electron/ping" && method === "GET") {
    return json({ ok: true, dev: true, now: new Date().toISOString() });
  }

  /* Modo del sitio publico (DEV: guardado local). */
  if (path === "/api/electron/site-mode" && method === "GET") {
    return json({ ok: true, mode: current.siteMode ?? "live", persistent: false });
  }
  if (path === "/api/electron/site-mode" && method === "PUT") {
    current.siteMode = body.mode === "construction" ? "construction" : "live";
    persistStore();
    return json({ ok: true, mode: current.siteMode, persistent: false });
  }

  /* Dispositivos de notificaciones (DEV: uno de ejemplo). */
  if (path === "/api/electron/fcm-devices" && method === "GET") {
    return json({
      ok: true,
      devices: [
        {
          deviceId: "dev-movil",
          platform: "android",
          app: "movil",
          deviceModel: "Dispositivo de prueba",
          appVersion: "dev",
          lastIp: null,
          pais: "CL",
          region: "Maule",
          ciudad: "Talca",
          lastSeenAt: new Date().toISOString(),
        },
      ],
    });
  }
  if (path === "/api/electron/fcm-devices" && method === "DELETE") {
    const todos = parsed.searchParams.get("all") === "true";
    return json({ ok: true, deleted: todos ? 1 : 0 });
  }

  /* Duplicados legados: en DEV no hay nada que limpiar. */
  if (path === "/api/electron/solicitudes/cleanup-duplicados" && method === "POST") {
    const apply = parsed.searchParams.get("apply") === "true";
    return json({
      ok: true,
      apply,
      totalDocs: Object.keys(current.solicitudes).length,
      totalGroups: 0,
      deletedCount: 0,
      groups: [],
      deleted: [],
    });
  }

  if (path === "/api/catalog-config" && method === "GET") {
    return json(current.catalogConfig);
  }
  if (path === "/api/electron/catalog-config" && method === "PUT") {
    current.catalogConfig = {
      catalogs: Array.isArray(body.catalogs) ? (body.catalogs as CatalogConfigData["catalogs"]) : [],
      categories: Array.isArray(body.categories) ? (body.categories as CatalogConfigData["categories"]) : [],
    };
    persistStore();
    return json(current.catalogConfig);
  }

  return json({ ok: false, error: `Modo dev sin handler para ${method} ${path}` }, 404);
}
