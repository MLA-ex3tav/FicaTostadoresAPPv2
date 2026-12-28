import { devStorageKey } from "../lib/dev-mode";
import { enqueueOp } from "../lib/offline-queue";
import {
  getNetworkState,
  onNetworkChange,
  reportFailure,
  reportSuccess,
  type NetworkState,
} from "../lib/network";
import { parseTimestampMs, sortNewestFirst } from "../lib/recency";
import { isoDateToLocal } from "../lib/document-date";
import {
  applyPendingToItem,
  removePendingSolicitud,
} from "../lib/pending-changes";
import {
  isPendingDeleteAny,
  markPendingDelete,
  unmarkPendingDelete,
} from "../lib/pending-deletes";
import {
  actualizarCotizacionSolicitud,
  actualizarEstadoSolicitud,
  eliminarSolicitud,
  fetchAllSolicitudes,
  type OcupanteNumeracion,
  type RegistroOrdenTrabajoPayload,
  type SolicitudRemota,
} from "../lib/web-api";
import {
  debounceSave,
  isSnapshotFresh,
  loadSolicitudesSnapshot,
  saveSolicitudesSnapshot,
  type SolicitudesSnapshot,
} from "./offline-snapshot";
import { registrarCambios, registrarEliminacion } from "./actividad";
import { mostrarTopLoader, ocultarTopLoader } from "../ui/loader";

export interface SolicitudesState {
  cotizaciones: SolicitudRemota[];
  soporte: SolicitudRemota[];
  loading: boolean;
  error: string | null;
  lastUpdatedAt: number | null;
  lastSuccessfulSyncAt: number | null;
  /** Refresco manual en curso (permite animar el botón de actualizar). */
  refreshing: boolean;
}

const ESTADOS_OT = new Set([
  "aprobada_ot",
  "en_produccion",
  "terminada",
  "entregada",
]);

interface ShippingInfoRecord {
  addressLine1?: unknown;
  addressLine2?: unknown;
  city?: unknown;
  region?: unknown;
  country?: unknown;
  postalCode?: unknown;
}

function asString(value: unknown): string {
  return String(value ?? "").trim();
}

const LOCAL_OT_STORAGE_KEY = devStorageKey("fica:ot:customizations");

export function getLocalOtCustomizations(id: string): Partial<SolicitudRemota> | null {
  try {
    const raw = localStorage.getItem(LOCAL_OT_STORAGE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, Partial<SolicitudRemota>>;
    return map[id] ?? null;
  } catch {
    return null;
  }
}

export function saveLocalOtCustomization(id: string, data: Partial<SolicitudRemota>): boolean {
  try {
    const raw = localStorage.getItem(LOCAL_OT_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, Partial<SolicitudRemota>>) : {};
    map[id] = { ...(map[id] ?? {}), ...data };
    localStorage.setItem(LOCAL_OT_STORAGE_KEY, JSON.stringify(map));
    return true;
  } catch {
    return false;
  }
}

/**
 * Deriva los campos planos de cliente (clientAddress, clientComuna, ...) que la
 * app usa en el PDF, la edición y el resumen. Combina las personalizaciones locales
 * guardadas con los datos de Firestore.
 */
function enriquecerSolicitud(item: SolicitudRemota): SolicitudRemota {
  const localCustom = { ...(getLocalOtCustomizations(item.id) ?? {}) };
  if (typeof item.necesitaModificacion === "boolean") {
    localCustom.necesitaModificacion = item.necesitaModificacion;
    localCustom.motivoModificacion = item.motivoModificacion;
    localCustom.modificacionSolicitadaAt = item.modificacionSolicitadaAt;
    localCustom.modificacionResueltaAt = item.modificacionResueltaAt;
  }

  const shipping =
    item.shipping && typeof item.shipping === "object"
      ? (item.shipping as ShippingInfoRecord)
      : {};

  const addressLine1 = asString(shipping.addressLine1);
  const addressLine2 = asString(shipping.addressLine2);
  const shippingAddress = addressLine2
    ? `${addressLine1}, ${addressLine2}`.trim()
    : addressLine1;

  const enriched: SolicitudRemota = {
    ...item,
    ...localCustom,
    clientAddress: asString(localCustom.clientAddress || item.clientAddress) || shippingAddress || null,
    clientComuna: asString(localCustom.clientComuna || item.clientComuna) || asString(shipping.city) || null,
    clientRegion: asString(localCustom.clientRegion || item.clientRegion) || asString(shipping.region) || null,
    clientCountry:
      asString(shipping.country) || asString(localCustom.clientCountry || item.clientCountry) || null,
    clientPostalCode:
      asString(localCustom.clientPostalCode || item.clientPostalCode) || asString(shipping.postalCode) || null,
  };

  return applyPendingToItem(enriched);
}

const state: SolicitudesState = {
  cotizaciones: [],
  soporte: [],
  loading: false,
  error: null,
  lastUpdatedAt: null,
  lastSuccessfulSyncAt: null,
  refreshing: false,
};

type SolicitudesListener = (state: SolicitudesState) => void;

const listeners = new Set<SolicitudesListener>();

/** El snapshot se hidrató al arrancar (aunque esté viejo). */
let snapshotHydrated = false;
/** Hubo al menos una sincronización completa con el servidor. */
let syncedAtLeastOnce = false;

const persistSnapshot = debounceSave(
  (snapshot: SolicitudesSnapshot) => void saveSolicitudesSnapshot(snapshot),
);

function emit(): void {
  listeners.forEach((listener) => listener({ ...state }));
  // No sobrescribimos la caché con un estado vacío salvo que ya exista una
  // base real: si el usuario borró lo último teniendo red, el snapshot debe
  // quedar vacío para que al reabrir no reaparezcan documentos eliminados.
  const hayDatos = state.cotizaciones.length > 0 || state.soporte.length > 0;
  if (hayDatos || syncedAtLeastOnce || snapshotHydrated) {
    persistSnapshot({
      cotizaciones: state.cotizaciones,
      soporte: state.soporte,
      version: knownVersion,
      since: knownSince,
      syncedAt: state.lastSuccessfulSyncAt,
      savedAt: Date.now(),
    });
  }
}

/** Marca que el estado local quedó al día sin releer Firestore. */
function touchLocalState(): void {
  lastStateTouchedAt = Date.now();
}

/** Hidrata las listas desde el snapshot guardado, antes del primer refresco. */
export async function hydrateSolicitudesSnapshot(): Promise<boolean> {
  const snapshot = await loadSolicitudesSnapshot();
  if (!snapshot) return false;
  snapshotHydrated = true;

  const syncedAt = snapshot.syncedAt ?? snapshot.savedAt ?? 0;
  // Un snapshot muy antiguo puede tener filas ya eliminadas cuyas tumbas
  // expiraron: se muestra igual (modo offline) pero se fuerza carga completa.
  const vigente = isSnapshotFresh(syncedAt);

  state.cotizaciones = dedupeSolicitudes(snapshot.cotizaciones).filter(
    (item) => !isPendingDeleteAny([item.id, item.docId, item.folio, item.clienteAppId]),
  );
  state.soporte = dedupeSolicitudes(snapshot.soporte).filter(
    (item) => !isPendingDeleteAny([item.id, item.docId, item.folio, item.clienteAppId]),
  );
  if (vigente) {
    if (snapshot.version !== null) knownVersion = snapshot.version;
    if (typeof snapshot.since === "number" && Number.isFinite(snapshot.since)) {
      knownSince = snapshot.since;
    }
  }
  state.lastSuccessfulSyncAt = syncedAt || null;
  emit();
  return true;
}

function formatFolioManualLocal(
  value: unknown,
  prefix: "CO" | "CM" | "OT",
  padLength: number,
): string | null {
  const digits = String(value ?? "")
    .trim()
    .replace(/^(?:CO|CM|CT|OT)[\s-]*/i, "")
    .trim();
  if (!/^\d{1,9}$/.test(digits)) return null;
  const numero = Number(digits);
  if (!Number.isSafeInteger(numero) || numero < 1) return null;
  return `${prefix} ${String(numero).padStart(padLength, "0")}`;
}

/** Aplica un parche a una solicitud ya cargada en memoria (vista optimista). */
function applyLocalSolicitudPatch(id: string, campos: Partial<SolicitudRemota>): void {
  const rec = campos as Record<string, unknown>;
  for (const list of [state.cotizaciones, state.soporte]) {
    const item = list.find((entry) => entry.id === id);
    if (item) {
      const extra: Partial<SolicitudRemota> = {};
      if (!campos.folio && rec.numeroCotizacion) {
        const prefix =
          campos.esMantenimiento === true || item.esMantenimiento === true
            ? "CM"
            : "CO";
        const folio = formatFolioManualLocal(rec.numeroCotizacion, prefix, 5);
        if (folio) extra.folio = folio;
      }
      if (!campos.folioOt && rec.numeroOtManual) {
        const folioOt = formatFolioManualLocal(rec.numeroOtManual, "OT", 4);
        if (folioOt) {
          extra.folioOt = folioOt;
          extra.folioOtManual = true;
        }
      }
      const previo = { ...item };
      Object.assign(item, campos, extra);
      registrarCambios([previo], [item], {
        origen: list === state.soporte ? "soporte" : "cotizaciones",
        ahora: Date.now(),
      });
    }
  }
  touchLocalState();
  emit();
}

/**
 * Aplica localmente el estado devuelto por una escritura, incluidos los campos
 * derivados que el servidor calcula (folio de OT, etapa de producción).
 */
function applyLocalSolicitudEstado(
  id: string,
  estado: string,
  folioOt?: string | null,
  folio?: string | null,
): void {
  const patch: Partial<SolicitudRemota> = { estado };

  // Una OT creada sin cotización recibe su número CO al volver a Cotizaciones.
  if (folio) patch.folio = folio;

  if (folioOt) {
    patch.folioOt = folioOt;
    patch.folioOtManual = true;
  }

  if (ESTADOS_OT.has(estado)) {
    patch.enOT = true;
  } else {
    // Volver a un estado de cotización (deshacer una aprobación, rechazar,
    // etc.) implica dejar de ser OT. El folio OT se conserva.
    patch.enOT = false;
    patch.produccion = false;
    patch.produccionEtapa = null;
    patch.produccionEtapaLabel = null;
    patch.aprobadaAt = null;
  }

  if (estado === "aprobada_ot") {
    patch.produccion = false;
    patch.produccionEtapa = "por_iniciar";
    patch.produccionEtapaLabel = "Por iniciar";
    patch.aprobadaAt = new Date().toISOString();
  } else if (estado === "en_produccion") {
    patch.produccion = true;
    patch.produccionEtapa = "en_produccion";
    patch.produccionEtapaLabel = "En producción";
  } else if (estado === "terminada" || estado === "entregada") {
    patch.produccion = true;
    patch.produccionEtapa = estado;
    patch.produccionEtapaLabel = estado === "terminada" ? "Terminada" : "Entregada";
  }

  applyLocalSolicitudPatch(id, patch);
}

const ESTADOS_SOPORTE = new Set(["abierta", "en_curso", "resuelta", "cerrada"]);

/** Quita una solicitud del estado local (tras eliminarla en el servidor). */
export function removeLocalSolicitud(id: string): void {
  const anteriorCotizacion = state.cotizaciones.find((item) => item.id === id);
  const anteriorSoporte = state.soporte.find((item) => item.id === id);
  const antes =
    state.cotizaciones.length + state.soporte.length;
  state.cotizaciones = state.cotizaciones.filter((item) => item.id !== id);
  state.soporte = state.soporte.filter((item) => item.id !== id);

  if (state.cotizaciones.length + state.soporte.length !== antes) {
    if (anteriorCotizacion) {
      registrarEliminacion(anteriorCotizacion, "cotizaciones");
    }
    if (anteriorSoporte) {
      registrarEliminacion(anteriorSoporte, "soporte");
    }
    touchLocalState();
    emit();
  }
}

/**
 * Inserta o reemplaza una solicitud en memoria tras crearla/editarla, sin
 * releer las colecciones completas de Firestore.
 */
export function upsertLocalSolicitud(item: SolicitudRemota): void {
  const enriched = enriquecerSolicitud(item);
  const existente = [...state.cotizaciones, ...state.soporte].find(
    (entry) => entry.id === enriched.id,
  );
  const merged = existente ? { ...existente, ...enriched } : enriched;
  // Las cotizaciones de mantención viven en solicitudes_cotizacion (state.cotizaciones),
  // aunque luego se muestren en la subpestaña de Soporte técnico.
  const esSoporte =
    merged.esMantenimiento !== true &&
    (state.soporte.some((entry) => entry.id === merged.id) ||
      ESTADOS_SOPORTE.has(String(merged.estado ?? "")));

  registrarCambios(existente ? [existente] : [], [merged], {
    origen: esSoporte ? "soporte" : "cotizaciones",
    ahora: Date.now(),
  });

  state.cotizaciones = state.cotizaciones.filter((entry) => entry.id !== merged.id);
  state.soporte = state.soporte.filter((entry) => entry.id !== merged.id);

  if (esSoporte) {
    state.soporte = sortNewestFirst(
      [...state.soporte, merged],
      (entry) => getSolicitudDate(entry)?.getTime() ?? 0,
    );
  } else {
    state.cotizaciones = sortNewestFirst(
      [...state.cotizaciones, merged],
      (entry) => getSolicitudDate(entry)?.getTime() ?? 0,
    );
  }

  touchLocalState();
  emit();
}

function normalizarFirma(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.\-]/g, "");
}

function firmaProductos(products: unknown): string {
  if (!Array.isArray(products)) return "";
  return products
    .map((product) => {
      const rec =
        product && typeof product === "object"
          ? (product as Record<string, unknown>)
          : {};
      return `${normalizarFirma(rec.name)}x${rec.quantity ?? rec.cantidad ?? 1}:${normalizarFirma(rec.tipoMantenimiento)}`;
    })
    .sort()
    .join("|");
}

function firmaDocumento(item: SolicitudRemota): string {
  return [
    normalizarFirma(item.folio ?? item.id),
    normalizarFirma(item.clientName),
    normalizarFirma(item.clientPhone),
    firmaProductos(item.products),
    String(item.createdAt ?? "").slice(0, 10),
  ].join("::");
}

/**
 * Mismo criterio de deduplicación que usa la web al entregar el catálogo:
 * folio + cliente + teléfono + productos + día de creación. Es lo que evita
 * que un duplicado legado "escondido" vuelva a aparecer al recibir solo su
 * documento modificado por el delta sync.
 */
function dedupeSolicitudes(items: SolicitudRemota[]): SolicitudRemota[] {
  const seen = new Map<string, SolicitudRemota>();

  for (const item of items) {
    const firma = firmaDocumento(item);
    const existente = seen.get(firma);

    if (!existente) {
      seen.set(firma, item);
      continue;
    }

    // Preferir el documento canónico, igual que el servidor.
    if (String(item.id) === String(item.folio ?? "")) {
      seen.set(firma, item);
    }
  }

  return Array.from(seen.values());
}

/** Deduplica por id y enriquece una lista completa recibida del servidor. */
function normalizarLista(items: SolicitudRemota[]): SolicitudRemota[] {
  const seen = new Map<string, SolicitudRemota>();
  for (const item of items) {
    if (isPendingDeleteAny([item.id, item.docId, item.folio, item.clienteAppId])) continue;
    if (!seen.has(item.id)) {
      seen.set(item.id, enriquecerSolicitud(item));
    }
  }
  return sortNewestFirst(
    dedupeSolicitudes(Array.from(seen.values())),
    (item) => getSolicitudDate(item)?.getTime() ?? 0,
  );
}

function fueEliminada(
  item: SolicitudRemota,
  eliminadas: Set<string>,
): boolean {
  return (
    eliminadas.has(String(item.id)) ||
    eliminadas.has(String(item.docId ?? "")) ||
    eliminadas.has(String(item.folio ?? ""))
  );
}

/**
 * Fusiona un lote delta con la lista local: reemplaza los documentos
 * modificados y quita los eliminados, sin tocar el resto.
 */
export function mergeDeltaList(
  current: SolicitudRemota[],
  changed: SolicitudRemota[],
  removedIds: string[],
): SolicitudRemota[] {
  const eliminadas = new Set(removedIds.map((id) => String(id)));
  const byId = new Map<string, SolicitudRemota>();

  for (const item of current) {
    if (isPendingDeleteAny([item.id, item.docId, item.folio, item.clienteAppId])) continue;
    if (!fueEliminada(item, eliminadas)) {
      byId.set(item.id, item);
    }
  }

  // Un documento modificado que viene en el lote existe ahora mismo (si se
  // hubiera eliminado, no aparecería en la consulta). Por eso gana sobre una
  // tumba antigua: cubre el caso "eliminar y volver a crear con el mismo id".
  for (const item of changed) {
    // Una eliminación local aún sin enviar gana: el documento sigue en el
    // servidor y llegaría en el delta, pero el usuario ya lo borró.
    if (isPendingDeleteAny([item.id, item.docId, item.folio, item.clienteAppId])) continue;
    // Compatibilidad: si una versión anterior insertó la fila con el folio como
    // id (respuesta sin `docId`), se retira para no mostrar el documento dos veces.
    const folio = String(item.folio ?? "");
    if (folio && item.id !== folio) {
      for (const [key, actual] of byId) {
        if (key !== item.id && actual.id === folio && !actual.docId) {
          byId.delete(key);
        }
      }
    }

    byId.set(item.id, enriquecerSolicitud(item));
  }

  return sortNewestFirst(
    dedupeSolicitudes(Array.from(byId.values())),
    (item) => getSolicitudDate(item)?.getTime() ?? 0,
  );
}

/**
 * Conserva los documentos creados sin conexión (marcados `pendienteSync`) que
 * todavía no existen en el servidor. Sin esto, un refresco antes de que la cola
 * se vacíe haría desaparecer el ticket o la cotización recién creada.
 */
function preservarPendientesSync(
  servidor: SolicitudRemota[],
  local: SolicitudRemota[],
): SolicitudRemota[] {
  const ids = new Set<string>();
  for (const item of servidor) {
    ids.add(item.id);
    const folio = String(item.folio ?? "").trim();
    if (folio) ids.add(folio);
    // El servidor le asigna un folio nuevo y conserva aquí el id de la app.
    if (typeof item.clienteAppId === "string" && item.clienteAppId) {
      ids.add(item.clienteAppId);
    }
  }

  const pendientes = local.filter(
    (item) =>
      item.pendienteSync === true &&
      !ids.has(item.id) &&
      !ids.has(String(item.folio ?? "").trim()),
  );
  if (pendientes.length === 0) return servidor;

  return sortNewestFirst(
    [...servidor, ...pendientes],
    (item) => getSolicitudDate(item)?.getTime() ?? 0,
  );
}

/** Devuelve la solicitud cargada en memoria, si sigue existiendo. */
export function getSolicitudLocal(id: string): SolicitudRemota | null {
  return (
    state.cotizaciones.find((item) => item.id === id) ??
    state.soporte.find((item) => item.id === id) ??
    null
  );
}

export function subscribeSolicitudes(
  listener: SolicitudesListener,
): () => void {
  listeners.add(listener);
  listener({ ...state });

  return () => {
    listeners.delete(listener);
  };
}

const POLL_INTERVAL_MS = 120_000;
const RECOVERY_BACKOFF_MS = [15_000, 30_000, 60_000] as const;

let pollTimer: number | null = null;
let recoveryTimer: number | null = null;
let consecutiveErrors = 0;
let unsubscribeNetwork: (() => void) | null = null;
let lastObservedNetwork: NetworkState | null = null;
let refreshInFlight: Promise<void> | null = null;
let hasLoadedOnce = false;
/** Última versión conocida del servidor (evita releer si no hubo cambios). */
let knownVersion: number | null = null;
/** Cursor del delta sync: hora del servidor (ms) de la última sincronización. */
let knownSince: number | null = null;
/** Última vez que el estado local quedó al día (fetch o escritura propia). */
let lastStateTouchedAt = 0;

/**
 * Si una mutación propia devolvió la versión consecutiva exacta (`knownVersion + 1`),
 * avanzamos el cursor para evitar una lectura delta redundante en el siguiente poll.
 * Si saltó más de 1, otro dispositivo escribió antes y conviene traer ese delta.
 */
export function advanceKnownVersionIfSequential(version: unknown): void {
  if (
    typeof version === "number" &&
    Number.isFinite(version) &&
    knownVersion !== null &&
    version === knownVersion + 1
  ) {
    knownVersion = version;
    touchLocalState();
  }
}

export interface RefreshOptions {
  /** Refresco de fondo (no altera el estado de `loading`/`refreshing` de la UI). */
  silent?: boolean;
  /**
   * Muestra el toast "Sin cambios" cuando el refresco manual no encontró
   * novedades. Solo aplica a refrescos explícitos del usuario (botón, Ctrl+R,
   * menú contextual); la navegación entre vistas no debe notificar.
   */
  notifyNoChanges?: boolean;
  /**
   * Omite el refresco si el estado local se actualizó hace menos de estos ms.
   * Se usa al navegar entre vistas o al recuperar el foco para no releer
   * Firestore en cada clic. Los refrescos manuales no lo pasan.
   */
  skipIfFreshMs?: number;
}

/**
 * Recarga cotizaciones y soporte desde la web.
 * - En el auto-refresco (`silent: true`) se ejecuta en segundo plano sin
 *   mostrar "actualizando…" ni animaciones en la UI.
 * - En el refresco manual (botón / menú contextual) marca `refreshing` para
 *   animar el botón de actualizar.
 */
export async function refreshSolicitudes(options?: RefreshOptions): Promise<void> {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  const silent = options?.silent ?? false;

  // Navegación/foco: si el estado se actualizó hace muy poco, no consultamos.
  if (
    options?.skipIfFreshMs &&
    lastStateTouchedAt > 0 &&
    Date.now() - lastStateTouchedAt < options.skipIfFreshMs
  ) {
    return;
  }

  refreshInFlight = (async () => {
    if (!silent) {
      mostrarTopLoader();
      if (!hasLoadedOnce) {
        state.loading = true;
      } else {
        state.refreshing = true;
      }
      emit();
    }

    try {
      if (silent && getNetworkState() === "offline") {
        state.error = "Sin conexión. Los datos se recargarán al reconectar.";
        emit();
        return;
      }

      // Una sola petición HTTP con tipo=all devuelve ambas colecciones.
      // Esto gasta 1 rate-limit check en Redis en lugar de 2.
      // Con `version` el servidor evita consultar si no hubo cambios; con
      // `since` devuelve solo lo modificado desde la última sincronización.
      let allResult = await fetchAllSolicitudes(knownVersion, knownSince);

      // Autorreparación del cursor: si una consulta delta falla con 400 o 5xx,
      // reiniciamos el cursor/versión e intentamos una carga completa limpia.
      if (
        !allResult.ok &&
        (knownSince !== null || knownVersion !== null) &&
        (allResult.status === 400 || (allResult.status !== null && allResult.status >= 500))
      ) {
        knownVersion = null;
        knownSince = null;
        allResult = await fetchAllSolicitudes(null, null);
      }

      let nuevasCotizaciones: SolicitudRemota[] = state.cotizaciones;
      let nuevasSoporte: SolicitudRemota[] = state.soporte;
      let nuevoError: string | null = null;
      let versionConocida: number | null = knownVersion;
      let loteCompleto = true;

      // Hasta 5 lotes delta encadenados si el servidor tiene más cambios de
      // los que caben en una respuesta.
      for (let intento = 0; intento < 5; intento += 1) {
        if (allResult.status === null) {
          reportFailure();
        }

        if (!allResult.ok || !allResult.data) {
          nuevoError = allResult.error ?? "Error desconocido";
          loteCompleto = false;
          break;
        }

        const data = allResult.data;

        if (typeof data.version === "number") {
          versionConocida = data.version;
        }

        if (data.changed === false) {
          break;
        }

        if (data.mode === "delta") {
          nuevasCotizaciones = mergeDeltaList(
            nuevasCotizaciones,
            data.cotizaciones?.solicitudes ?? [],
            data.eliminadas?.cotizaciones ?? [],
          );
          nuevasSoporte = mergeDeltaList(
            nuevasSoporte,
            data.soporte?.solicitudes ?? [],
            data.eliminadas?.soporte ?? [],
          );
        } else {
          if (data.cotizaciones) {
            nuevasCotizaciones = normalizarLista(data.cotizaciones.solicitudes);
          }
          if (data.soporte) {
            nuevasSoporte = normalizarLista(data.soporte.solicitudes);
          }
        }

        if (typeof data.syncedAt === "number" && Number.isFinite(data.syncedAt)) {
          // En un lote incompleto el cursor debe ser exactamente el devuelto
          // para continuar; en uno completo, solo avanza (nunca retrocede).
          knownSince = data.hasMore
            ? data.syncedAt
            : knownSince === null
              ? data.syncedAt
              : Math.max(knownSince, data.syncedAt);
        }

        if (!data.hasMore) {
          break;
        }

        loteCompleto = false;
        if (intento < 4) {
          allResult = await fetchAllSolicitudes(knownVersion, knownSince);
        } else {
          break;
        }
      }

      // Solo se avanza la versión cuando el lote quedó completo. Si hubo más
      // cambios pendientes, el próximo sondeo continúa desde `knownSince`.
      if (loteCompleto && nuevoError === null && versionConocida !== null) {
        knownVersion = versionConocida;
      }

      // Conserva lo creado sin conexión que aún no llegó al servidor.
      nuevasCotizaciones = preservarPendientesSync(
        nuevasCotizaciones,
        state.cotizaciones,
      );
      nuevasSoporte = preservarPendientesSync(nuevasSoporte, state.soporte);

      registrarCambios(state.cotizaciones, nuevasCotizaciones, {
        origen: "cotizaciones",
      });
      registrarCambios(state.soporte, nuevasSoporte, { origen: "soporte" });
      state.cotizaciones = nuevasCotizaciones;
      state.soporte = nuevasSoporte;
      state.error = nuevoError;
      if (!nuevoError) {
        state.lastSuccessfulSyncAt = Date.now();
        syncedAtLeastOnce = true;
        consecutiveErrors = 0;
        clearRecoveryTimer();
        reportSuccess();
        touchLocalState();
      } else {
        consecutiveErrors += 1;
        scheduleRecoveryRetry();
      }
    } finally {
      if (!silent) {
        ocultarTopLoader();
      }
      state.loading = false;
      state.refreshing = false;
      state.lastUpdatedAt = Date.now();
      hasLoadedOnce = true;
      emit();
    }
  })();

  try {
    await refreshInFlight;
  } finally {
    refreshInFlight = null;
  }
}

function clearRecoveryTimer(): void {
  if (recoveryTimer !== null) {
    window.clearTimeout(recoveryTimer);
    recoveryTimer = null;
  }
}

/**
 * Si la API se cae, programa un reintento automático con backoff progresivo
 * (15 s -> 30 s -> 60 s) en lugar de esperar el ciclo normal de 2 minutos.
 */
function scheduleRecoveryRetry(): void {
  if (pollTimer === null || recoveryTimer !== null) return;
  const idx = Math.min(consecutiveErrors - 1, RECOVERY_BACKOFF_MS.length - 1);
  const delayMs = RECOVERY_BACKOFF_MS[Math.max(0, idx)];
  recoveryTimer = window.setTimeout(() => {
    recoveryTimer = null;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      return;
    }
    void refreshSolicitudes({ silent: true });
  }, delayMs);
}

export function startSolicitudesPolling(): void {
  stopSolicitudesPolling();

  // Las llamadas a Firebase se priorizan: en cuanto la app recupera el foco
  // (o la pestaña pasa a estar visible) se hace un fetch inmediato, además
  // del polling periódico en segundo plano.
  document.addEventListener("visibilitychange", onPriorityRefresh);
  window.addEventListener("focus", onPriorityRefresh);

  // Autorrecuperación al reconectar: cuando la red o el servicio web pasan de
  // offline/degraded a online, sincroniza de inmediato.
  lastObservedNetwork = getNetworkState();
  unsubscribeNetwork = onNetworkChange((next) => {
    const prev = lastObservedNetwork;
    lastObservedNetwork = next;
    if (next === "online" && prev && prev !== "online") {
      clearRecoveryTimer();
      void refreshSolicitudes({ silent: true });
    }
  });

  // Primera carga: se muestra (la UI está vacía). Las siguientes van silenciosas.
  void refreshSolicitudes();
  pollTimer = window.setInterval(() => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      return;
    }
    void refreshSolicitudes({ silent: true });
  }, POLL_INTERVAL_MS);
}

function onPriorityRefresh(): void {
  if (typeof document !== "undefined" && document.visibilityState !== "visible") {
    return;
  }
  void refreshSolicitudes({ silent: true, skipIfFreshMs: 45_000 });
}

export function stopSolicitudesPolling(): void {
  if (pollTimer !== null) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
  clearRecoveryTimer();
  if (unsubscribeNetwork) {
    unsubscribeNetwork();
    unsubscribeNetwork = null;
  }
  document.removeEventListener("visibilitychange", onPriorityRefresh);
  window.removeEventListener("focus", onPriorityRefresh);
}

/* ── Helpers de dominio ── */

const ESTADOS_CERRADOS = new Set([
  "en_cotizacion",
  "aprobada",
  "aprobada_ot",
  "rechazada",
  "completada",
  "en_curso",
  "resuelta",
  "cerrada",
  "en_produccion",
  "terminada",
  "entregada",
]);

export function isSolicitudPendiente(item: SolicitudRemota): boolean {
  const estado = item.estado;

  if (typeof estado !== "string" || !estado.trim()) {
    return true;
  }

  return !ESTADOS_CERRADOS.has(estado);
}

/**
 * Estado de un ticket de soporte. Todo lo que no esté en curso ni cerrado
 * cuenta como abierto, para que ningún ticket quede sin contar ni atender.
 */
export function estadoSoporte(item: SolicitudRemota): string {
  const estado = typeof item.estado === "string" ? item.estado.trim() : "";
  if (estado === "en_revision") return "en_curso";
  return ESTADOS_SOPORTE.has(estado) ? estado : "abierta";
}

/** Encola una mutación cuando no hay conexión (se reenvía al reconectar). */
function esErrorDeRed(result: { status: number | null }): boolean {
  return result.status === null || getNetworkState() === "offline";
}

export async function aprobarCotizacion(
  id: string,
): Promise<{ ok: boolean; error: string | null }> {
  const result = await actualizarEstadoSolicitud(id, "aprobada_ot");

  if (esErrorDeRed(result)) {
    await enqueueOp("set_estado", { id, estado: "aprobada_ot" });
    applyLocalSolicitudEstado(id, "aprobada_ot");
    return { ok: true, error: null };
  }

  if (result.ok) {
    advanceKnownVersionIfSequential(result.data?.version);
    applyLocalSolicitudEstado(id, "aprobada_ot", result.data?.folioOt ?? null);
    return { ok: true, error: null };
  }

  return { ok: false, error: result.error ?? "Error desconocido" };
}

/**
 * Aprueba una cotización de mantención sin moverla a OT: queda "aprobada" y
 * permanece visible en Soporte técnico.
 */
export async function aprobarMantencion(
  id: string,
): Promise<{ ok: boolean; error: string | null }> {
  const result = await actualizarEstadoSolicitud(id, "aprobada");

  if (esErrorDeRed(result)) {
    await enqueueOp("set_estado", { id, estado: "aprobada" });
    applyLocalSolicitudEstado(id, "aprobada");
    return { ok: true, error: null };
  }

  if (result.ok) {
    advanceKnownVersionIfSequential(result.data?.version);
    applyLocalSolicitudEstado(id, "aprobada");
    return { ok: true, error: null };
  }

  return { ok: false, error: result.error ?? "Error desconocido" };
}

export async function rechazarCotizacion(
  id: string,
): Promise<{ ok: boolean; error: string | null }> {
  const result = await actualizarEstadoSolicitud(id, "rechazada");

  if (esErrorDeRed(result)) {
    await enqueueOp("set_estado", { id, estado: "rechazada" });
    applyLocalSolicitudEstado(id, "rechazada");
    return { ok: true, error: null };
  }

  if (result.ok) {
    advanceKnownVersionIfSequential(result.data?.version);
    applyLocalSolicitudEstado(id, "rechazada");
    return { ok: true, error: null };
  }

  return { ok: false, error: result.error ?? "Error desconocido" };
}

/**
 * Cambia la etapa de una OT. Se envía a la web al instante para que el resto de
 * dispositivos lo reciban cuanto antes; si no hay conexión, se encola.
 * Aplica el cambio en memoria para no releer Firestore.
 */
export async function avanzarEstadoSolicitud(
  id: string,
  estado: string,
): Promise<{ ok: boolean; error: string | null; queued: boolean }> {
  const result = await actualizarEstadoSolicitud(id, estado);

  if (esErrorDeRed(result)) {
    await enqueueOp("set_estado", { id, estado });
    applyLocalSolicitudEstado(id, estado);
    return { ok: true, error: null, queued: true };
  }

  if (result.ok) {
    advanceKnownVersionIfSequential(result.data?.version);
    applyLocalSolicitudEstado(
      id,
      estado,
      result.data?.folioOt ?? null,
      result.data?.folio ?? null,
    );
    return { ok: true, error: null, queued: false };
  }

  return { ok: false, error: result.error ?? "Error desconocido", queued: false };
}

export function getSolicitudDate(item: SolicitudRemota): Date | null {
  // La fecha de emisión es editable en el documento; si no existe (registros
  // antiguos) se mantiene la fecha de creación como antes.
  const emision = isoDateToLocal(item.fechaEmision);
  if (emision) return emision;

  const candidates = [
    item.createdAt,
    item.fecha,
    item.timestamp,
    item.created_at,
  ];
  for (const candidate of candidates) {
    const time = parseTimestampMs(candidate);
    if (time > 0) return new Date(time);
  }
  return null;
}

/**
 * Fecha de ordenamiento para OTs: usa la fecha de emisión del documento si
 * está definida; si no, la fecha de aprobación/pase a OT y la de creación.
 */
export function getOtDate(item: SolicitudRemota): Date | null {
  const emision = isoDateToLocal(item.fechaEmision);
  if (emision) return emision;

  const aprobadaMs = parseTimestampMs(item.aprobadaAt);
  if (aprobadaMs > 0) return new Date(aprobadaMs);
  return getSolicitudDate(item);
}

/* ── Edición y borrado vía API (menú contextual) ── */

/**
 * Edita una cotización/OT existente. Se envía a la web al instante para que el
 * resto de dispositivos lo reciban cuanto antes; si no hay conexión, se encola.
 */
export async function actualizarCotizacionRemota(
  id: string,
  payload: Partial<Omit<RegistroOrdenTrabajoPayload, "id">> &
    Partial<{ estado: string; enOT: boolean }>,
): Promise<{
  ok: boolean;
  error: string | null;
  queued: boolean;
  ocupante?: OcupanteNumeracion | null;
}> {
  const campos = payload as Record<string, unknown>;

  if (getNetworkState() === "offline") {
    await enqueueOp("update_cotizacion", { id, campos });
    applyLocalSolicitudPatch(id, payload as Partial<SolicitudRemota>);
    return { ok: true, error: null, queued: true };
  }

  const result = await actualizarCotizacionSolicitud(id, payload);

  if (esErrorDeRed(result)) {
    await enqueueOp("update_cotizacion", { id, campos });
    applyLocalSolicitudPatch(id, payload as Partial<SolicitudRemota>);
    return { ok: true, error: null, queued: true };
  }

  if (result.ok) {
    advanceKnownVersionIfSequential(result.data?.version);
    const serverFolios: Partial<SolicitudRemota> = {
      ...(result.data?.folio ? { folio: result.data.folio } : {}),
      ...(result.data?.folioOt ? { folioOt: result.data.folioOt } : {}),
      ...(payload.numeroOtManual ? { folioOtManual: true } : {}),
    };
    applyLocalSolicitudPatch(id, {
      ...(payload as Partial<SolicitudRemota>),
      ...serverFolios,
    });
    return { ok: true, error: null, queued: false };
  }

  return {
    ok: false,
    error: result.error ?? "Error desconocido",
    queued: false,
    ocupante: result.data?.ocupante ?? null,
  };
}

/** Elimina permanentemente una solicitud (cotización / OT / soporte). */
export async function eliminarSolicitudRemota(
  id: string,
): Promise<{ ok: boolean; error: string | null; queued: boolean }> {
  // Evita enviar ediciones pendientes de un documento que se va a eliminar.
  removePendingSolicitud(id);

  if (getNetworkState() === "offline") {
    markPendingDelete(id);
    await enqueueOp("delete_solicitud", { id });
    removeLocalSolicitud(id);
    return { ok: true, error: null, queued: true };
  }

  try {
    const result = await eliminarSolicitud(id);

    if (esErrorDeRed(result)) {
      markPendingDelete(id);
      await enqueueOp("delete_solicitud", { id });
      removeLocalSolicitud(id);
      return { ok: true, error: null, queued: true };
    }

    if (result.ok) {
      advanceKnownVersionIfSequential(result.data?.version);
      unmarkPendingDelete(id);
      removeLocalSolicitud(id);
      return { ok: true, error: null, queued: false };
    }

    return { ok: false, error: result.error ?? "No se pudo eliminar la solicitud.", queued: false };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      queued: false,
    };
  }
}

/**
 * Marca o resuelve el pendiente de modificación de una OT desde App v2.
 * Se envía a la web al instante para que el resto de dispositivos lo reciban;
 * si no hay conexión, se encola.
 */
export async function marcarModificacionOt(
  id: string,
  necesitaModificacion: boolean,
  motivo?: string,
): Promise<{ ok: boolean; error: string | null; queued: boolean }> {
  const payload = {
    necesitaModificacion,
    motivoModificacion: necesitaModificacion ? (motivo?.trim() || null) : null,
  };

  saveLocalOtCustomization(id, payload);

  if (getNetworkState() === "offline") {
    await enqueueOp("update_cotizacion", { id, campos: payload });
    applyLocalSolicitudPatch(id, payload as Partial<SolicitudRemota>);
    return { ok: true, error: null, queued: true };
  }

  const result = await actualizarCotizacionSolicitud(id, payload);

  if (esErrorDeRed(result)) {
    await enqueueOp("update_cotizacion", { id, campos: payload });
    applyLocalSolicitudPatch(id, payload as Partial<SolicitudRemota>);
    return { ok: true, error: null, queued: true };
  }

  if (result.ok) {
    advanceKnownVersionIfSequential(result.data?.version);
    const serverFolios: Partial<SolicitudRemota> = {
      ...(result.data?.folio ? { folio: result.data.folio } : {}),
      ...(result.data?.folioOt ? { folioOt: result.data.folioOt } : {}),
    };
    applyLocalSolicitudPatch(id, {
      ...(payload as Partial<SolicitudRemota>),
      ...serverFolios,
    });
    return { ok: true, error: null, queued: false };
  }

  return { ok: false, error: result.error ?? "Error desconocido", queued: false };
}

