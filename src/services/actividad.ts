import { kvGet, kvSet } from "../lib/kv";
import { toIsoDate } from "../lib/document-date";

export interface CambioFecha {
  campo: string;
  etiqueta: string;
  /** Fecha anterior en DD-MM-AAAA ("—" si no existía). */
  antes: string;
  /** Fecha nueva en DD-MM-AAAA ("—" si no existe). */
  despues: string;
}
import { isoDateToLocal } from "../lib/document-date";
import { parseTimestampMs } from "../lib/recency";
import type { SolicitudRemota } from "../lib/web-api";

/**
 * Registro local de cambios para la tarjeta "Actividad reciente" del Resumen.
 *
 * El servidor solo guarda el estado final de cada solicitud; no entrega un
 * historial. Por eso la app compara la versión anterior (estado en memoria o
 * snapshot persistido) con la nueva y registra qué cambió exactamente, para
 * poder mostrar el antes y el después de cada movimiento.
 */

export type ActividadTipo = "cotizacion" | "ot" | "mantencion" | "soporte";

export type ActividadCampo =
  | "creacion"
  | "estado"
  | "folio"
  | "modificacion"
  | "entrega"
  | "monto"
  | "edicion"
  | "eliminacion";

export type ActividadVista = "cotizaciones" | "ot" | "soporte";

export type ActividadTono =
  | "accent"
  | "info"
  | "success"
  | "warning"
  | "danger"
  | "muted";

export interface ActividadCambio {
  /** Identificador del evento; evita duplicados al recargar el registro. */
  clave: string;
  solicitudId: string;
  /** Momento del cambio (epoch ms). */
  at: number;
  tipo: ActividadTipo;
  campo: ActividadCampo;
  /** Nombre legible del dato cambiado ("Estado", "Entrega", ...). */
  campoLabel: string;
  /** Folio o nombre corto de la solicitud ("OT 0042"). */
  titulo: string;
  cliente: string;
  antes: string | null;
  despues: string | null;
  detalle: string | null;
  goto: ActividadVista;
  tono: ActividadTono;
  /** Fechas que cambiaron en una edición, con su valor anterior y nuevo. */
  cambiosFecha?: CambioFecha[];
  /**
   * Datos para deshacer el cambio: el estado anterior o los campos previos
   * que hay que reenviar al servidor. Ausente si el cambio no es reversible
   * (creación, eliminación, folio).
   */
  revert?: {
    estado?: string;
    campos?: Record<string, unknown>;
  };
}

interface OpcionesLectura {
  /** "soporte" clasifica el registro como ticket aunque no traiga estado. */
  origen?: "cotizaciones" | "soporte";
  /** Fija el momento del evento (cambios hechos en esta app). */
  ahora?: number;
}

interface Contexto {
  tipo: ActividadTipo;
  goto: ActividadVista;
  titulo: string;
  cliente: string;
  fallbackEstado: string;
}

const KEY = "actividad:cambios";
const MAX_EVENTOS = 60;
const GUARDADO_DELAY_MS = 400;

const ESTADO_LABELS: Record<string, string> = {
  pendiente: "Pendiente",
  en_revision: "En revisión",
  en_cotizacion: "En cotización",
  aprobada: "Aprobada",
  aprobada_ot: "Aprobada (OT)",
  rechazada: "Rechazada",
  completada: "Completada",
  abierta: "Abierta",
  en_curso: "En curso",
  en_produccion: "En producción",
  terminada: "Terminada",
  entregada: "Entregada",
  resuelta: "Resuelta",
  cerrada: "Cerrada",
};

const ESTADOS_OT = new Set([
  "aprobada_ot",
  "en_produccion",
  "terminada",
  "entregada",
]);

/** Campos editables que se resumen como "Cambios" cuando no hay un antes/después simple. */
const CAMPOS_EDITABLES: Array<[string, string]> = [
  ["products", "productos"],
  ["precioMantenimiento", "precio de mantención"],
  ["message", "mensaje"],
  ["falla", "falla"],
  ["clientName", "cliente"],
  ["clientPhone", "teléfono"],
  ["clientRut", "RUT"],
  ["clientEmail", "correo"],
  ["clientAddress", "dirección"],
  ["clientComuna", "comuna"],
  ["createdAt", "fecha de creación"],
  ["fechaEmision", "fecha de emisión"],
  ["fechaDespacho", "fecha de despacho"],
  ["formaEntrega", "forma de entrega"],
  ["ubicacion", "ubicación"],
  ["direccionDespacho", "dirección de despacho"],
  ["contactoDespacho", "contacto de despacho"],
  ["valorDespacho", "valor de despacho"],
  ["numeroFactura", "n.º de factura"],
  ["numeroSerie", "n.º de serie"],
  ["capacitacion", "capacitación"],
  ["garantia", "garantía"],
  ["actividad", "actividad"],
  ["pagos", "pagos"],
];

/** Nombre visible de un campo editable a partir de su clave tecnica. */
export function etiquetaCampo(campo: string): string {
  const encontrado = CAMPOS_EDITABLES.find(([clave]) => clave === campo);
  return encontrado ? encontrado[1] : campo;
}

const CAMPOS_FECHA = new Set(["createdAt", "fechaEmision", "fechaDespacho"]);

/** Indica si la clave corresponde a una fecha editable. */
export function esCampoFecha(campo: string): boolean {
  return CAMPOS_FECHA.has(campo);
}

/** Fecha corta DD-MM-AAAA para mostrar un cambio. */
export function formatearFechaCambio(valor: unknown): string {
  const iso = toIsoDate(valor);
  if (!iso) return "—";
  const [anio, mes, dia] = iso.split("-");
  return `${dia}-${mes}-${anio}`;
}

let log: ActividadCambio[] = [];
let carga: Promise<void> | null = null;
let guardadoTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

export function etiquetaEstado(estado: string): string {
  const limpio = estado.trim();
  if (!limpio) return "Sin estado";
  const conocido = ESTADO_LABELS[limpio];
  if (conocido) return conocido;
  return limpio.replace(/_/g, " ").replace(/^[a-z]/, (letra) => letra.toUpperCase());
}

function estadoDe(item: SolicitudRemota, fallback: string): string {
  return typeof item.estado === "string" && item.estado.trim()
    ? item.estado.trim()
    : fallback;
}

/** «CO 03240»; el folio de una OT sin cotización se deja como «OT 1286». */
function folioConPrefijo(folio: string): string {
  return /^OT\b/i.test(folio) ? folio : `CO ${numeroFolio(folio)}`;
}

function numeroFolio(value: unknown): string {
  return String(value ?? "")
    .trim()
    .replace(/^(?:CO|CT|OT)[\s-]*/i, "")
    .trim();
}

function clienteDe(item: SolicitudRemota): string {
  const nombre = String(item.clientName ?? "").trim();
  return nombre || "Sin nombre";
}

function contextoDe(
  item: SolicitudRemota,
  origen: OpcionesLectura["origen"],
): Contexto {
  const fallbackEstado = origen === "soporte" ? "abierta" : "pendiente";
  const estado = estadoDe(item, fallbackEstado);

  if (origen === "soporte") {
    return {
      tipo: "soporte",
      goto: "soporte",
      titulo: "Soporte técnico",
      cliente: clienteDe(item),
      fallbackEstado,
    };
  }

  if (item.esMantenimiento === true) {
    const numero = String(item.folio ?? "").trim();
    return {
      tipo: "mantencion",
      goto: "soporte",
      titulo: numero ? `Mantención ${numero}` : "Mantención",
      cliente: clienteDe(item),
      fallbackEstado,
    };
  }

  if (item.enOT === true || ESTADOS_OT.has(estado)) {
    const numero = numeroFolio(item.folioOt ?? item.folio);
    return {
      tipo: "ot",
      goto: "ot",
      titulo: numero ? `OT ${numero}` : "Orden de trabajo",
      cliente: clienteDe(item),
      fallbackEstado,
    };
  }

  const numero = numeroFolio(item.folio);
  return {
    tipo: "cotizacion",
    goto: "cotizaciones",
    titulo: numero ? `Cotización CO ${numero}` : "Cotización",
    cliente: clienteDe(item),
    fallbackEstado,
  };
}

function firmaValor(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value !== "object") return String(value);
  if (value instanceof Date) return String(value.getTime());
  if (Array.isArray(value)) {
    return `[${value.map(firmaValor).join(",")}]`;
  }
  const objeto = value as Record<string, unknown>;
  return `{${Object.keys(objeto)
    .sort()
    .map((clave) => `${clave}:${firmaValor(objeto[clave])}`)
    .join(",")}}`;
}

function montoTotal(item: SolicitudRemota): number {
  if (Number.isFinite(Number(item.total)) && Number(item.total) > 0) {
    return Number(item.total);
  }
  const products = Array.isArray(item.products) ? item.products : [];
  return products.reduce((acc, producto) => {
    if (!producto || typeof producto !== "object") return acc;
    const fila = producto as { unitPrice?: unknown; quantity?: unknown };
    return acc + (Number(fila.unitPrice) || 0) * (Number(fila.quantity) || 1);
  }, 0);
}

function formatoMonto(valor: number, moneda: unknown): string {
  const codigo = moneda === "USD" ? "USD" : "CLP";
  return new Intl.NumberFormat("es-CL", {
    style: "currency",
    currency: codigo,
    maximumFractionDigits: codigo === "USD" ? 2 : 0,
  }).format(valor);
}

function etiquetaFecha(value: unknown): string {
  const local = isoDateToLocal(value);
  if (local) {
    return local.toLocaleDateString("es-CL", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  }
  const ms = parseTimestampMs(value);
  if (ms) {
    return new Date(ms).toLocaleDateString("es-CL", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  }
  const texto = String(value ?? "").trim();
  return texto || "Sin fecha";
}

function resumenProductos(item: SolicitudRemota): string | null {
  const products = Array.isArray(item.products) ? item.products : [];
  const nombres = products
    .map((producto) =>
      producto && typeof producto === "object" && "name" in producto
        ? String((producto as { name?: unknown }).name ?? "").trim()
        : "",
    )
    .filter(Boolean);
  if (nombres.length === 0) return null;
  return nombres[0] + (nombres.length > 1 ? ` +${nombres.length - 1}` : "");
}

function tonoEstado(estado: string): ActividadTono {
  switch (estado) {
    case "rechazada":
      return "danger";
    case "aprobada":
    case "aprobada_ot":
      return "success";
    case "terminada":
    case "entregada":
    case "completada":
    case "resuelta":
    case "cerrada":
      return "success";
    case "en_produccion":
    case "en_curso":
      return "info";
    default:
      return "warning";
  }
}

/**
 * Deriva el tono de un estado a partir de su etiqueta visible. Permite que el
 * registro ya guardado adopte los colores nuevos sin migrar datos.
 */
export function tonoEstadoPorEtiqueta(etiqueta: string | null): ActividadTono {
  if (!etiqueta) return "warning";
  for (const [estado, label] of Object.entries(ESTADO_LABELS)) {
    if (label === etiqueta) return tonoEstado(estado);
  }
  if (etiqueta.trim().toLowerCase().startsWith("aprobada")) return "success";
  return "warning";
}

function momentoDe(
  item: SolicitudRemota,
  tipo: "estado" | "edicion",
  ahora?: number,
): number {
  if (typeof ahora === "number" && Number.isFinite(ahora)) return ahora;
  const ahoraMs = Date.now();
  const candidatos =
    tipo === "estado"
      ? [item.estadoActualizadoAt, item.actualizadoEn, item.updatedAt]
      : [item.actualizadoEn, item.updatedAt];
  for (const candidato of candidatos) {
    const ms = parseTimestampMs(candidato);
    if (ms > 0) return Math.min(ms, ahoraMs);
  }
  return ahoraMs;
}

function camposEditados(
  previo: SolicitudRemota,
  actual: SolicitudRemota,
): string[] {
  const cambiados: string[] = [];
  for (const [campo, etiqueta] of CAMPOS_EDITABLES) {
    if (firmaValor(previo[campo]) !== firmaValor(actual[campo])) {
      cambiados.push(etiqueta);
    }
  }
  return cambiados;
}

function clavesEditadas(
  previo: SolicitudRemota,
  actual: SolicitudRemota,
): string[] {
  return CAMPOS_EDITABLES.filter(
    ([campo]) => firmaValor(previo[campo]) !== firmaValor(actual[campo]),
  ).map(([campo]) => campo);
}

function copiaValor<T>(value: T): T {
  if (value === undefined || value === null) return value;
  try {
    return JSON.parse(JSON.stringify(value)) as T;
  } catch {
    return value;
  }
}

/** Arma el `revert` con los valores anteriores de los campos que cambiaron. */
function reversoCampos(
  previo: SolicitudRemota,
  actual: SolicitudRemota,
  claves: string[],
): ActividadCambio["revert"] {
  const campos: Record<string, unknown> = {};
  for (const clave of claves) {
    if (firmaValor(previo[clave]) === firmaValor(actual[clave])) continue;
    campos[clave] = copiaValor(previo[clave] ?? null);
  }
  return Object.keys(campos).length > 0 ? { campos } : undefined;
}

function listaDetalle(etiquetas: string[], prefijo: string): string | null {
  if (etiquetas.length === 0) return null;
  const visibles = etiquetas.slice(0, 3);
  const resto = etiquetas.length - visibles.length;
  return `${prefijo}${visibles.join(", ")}${resto > 0 ? ` y ${resto} más` : ""}`;
}

function crearEvento(
  previo: SolicitudRemota | null,
  actual: SolicitudRemota,
  origen: OpcionesLectura["origen"],
  campo: ActividadCampo,
  campoLabel: string,
  antes: string | null,
  despues: string | null,
  detalle: string | null,
  tono: ActividadTono,
  at: number,
): ActividadCambio {
  const contexto = contextoDe(actual, origen);
  const solicitudId = String(actual.id ?? previo?.id ?? "");
  return {
    clave: `${solicitudId}:${campo}:${antes ?? ""}>${despues ?? ""}:${at}`,
    solicitudId,
    at,
    tipo: contexto.tipo,
    campo,
    campoLabel,
    titulo: contexto.titulo,
    cliente: contexto.cliente,
    antes,
    despues,
    detalle,
    goto: contexto.goto,
    tono,
  };
}

function eventoCreacion(
  actual: SolicitudRemota,
  origen: OpcionesLectura["origen"],
  ahora?: number,
): ActividadCambio {
  const contexto = contextoDe(actual, origen);
  const estado = estadoDe(actual, contexto.fallbackEstado);
  const productos = resumenProductos(actual);
  const creada = parseTimestampMs(actual.createdAt) || parseTimestampMs(actual.fecha);
  const at = Math.min(creada || momentoDe(actual, "edicion", ahora), Date.now());
  return crearEvento(
    null,
    actual,
    origen,
    "creacion",
    "Estado",
    null,
    etiquetaEstado(estado),
    productos ? `Productos: ${productos}` : null,
    "accent",
    at,
  );
}

function eventoComparado(
  previo: SolicitudRemota,
  actual: SolicitudRemota,
  origen: OpcionesLectura["origen"],
  ahora?: number,
): ActividadCambio | null {
  const contexto = contextoDe(actual, origen);
  const estadoAntes = estadoDe(previo, contexto.fallbackEstado);
  const estadoDespues = estadoDe(actual, contexto.fallbackEstado);

  const montoAntes = montoTotal(previo);
  const montoDespues = montoTotal(actual);
  const monedaCambio = firmaValor(previo.moneda) !== firmaValor(actual.moneda);
  const montoCambio = monedaCambio || Math.abs(montoAntes - montoDespues) >= 0.5;

  const entregaCambio =
    firmaValor(previo.fechaEntrega) !== firmaValor(actual.fechaEntrega);
  const editados = camposEditados(previo, actual);

  const extras: string[] = [];
  if (montoCambio) extras.push("monto");
  if (entregaCambio) extras.push("entrega");
  extras.push(...editados);

  if (estadoAntes !== estadoDespues) {
    const folioOtNuevo =
      !String(previo.folioOt ?? "").trim() && String(actual.folioOt ?? "").trim()
        ? `OT ${numeroFolio(actual.folioOt)}`
        : "";
    const detalles: string[] = [];
    if (folioOtNuevo) detalles.push(`Se generó la ${folioOtNuevo}`);
    if (
      actual.necesitaModificacion === true &&
      previo.necesitaModificacion !== true
    ) {
      detalles.push("Quedó marcada para modificación");
    }
    return {
      ...crearEvento(
        previo,
        actual,
        origen,
        "estado",
        contexto.tipo === "soporte" ? "Estado del ticket" : "Estado",
        etiquetaEstado(estadoAntes),
        etiquetaEstado(estadoDespues),
        detalles.length > 0
          ? detalles.join(" · ")
          : listaDetalle(extras, "También cambió: "),
        tonoEstado(estadoDespues),
        momentoDe(actual, "estado", ahora),
      ),
      revert: { estado: estadoAntes },
    };
  }

  const folioAntes = String(previo.folio ?? "").trim();
  const folioDespues = String(actual.folio ?? "").trim();
  const folioOtAntes = String(previo.folioOt ?? "").trim();
  const folioOtDespues = String(actual.folioOt ?? "").trim();

  if (folioOtAntes !== folioOtDespues) {
    return crearEvento(
      previo,
      actual,
      origen,
      "folio",
      "Folio OT",
      folioOtAntes ? `OT ${numeroFolio(folioOtAntes)}` : "Sin folio",
      folioOtDespues ? `OT ${numeroFolio(folioOtDespues)}` : "Sin folio",
      listaDetalle(extras, "También cambió: "),
      "info",
      momentoDe(actual, "edicion", ahora),
    );
  }

  if (folioAntes !== folioDespues) {
    return crearEvento(
      previo,
      actual,
      origen,
      "folio",
      "Folio",
      folioAntes ? folioConPrefijo(folioAntes) : "Sin folio",
      folioDespues ? folioConPrefijo(folioDespues) : "Sin folio",
      listaDetalle(extras, "También cambió: "),
      "info",
      momentoDe(actual, "edicion", ahora),
    );
  }

  if (Boolean(previo.necesitaModificacion) !== Boolean(actual.necesitaModificacion)) {
    const pideCambios = actual.necesitaModificacion === true;
    const motivo = String(actual.motivoModificacion ?? "").trim();
    return {
      ...crearEvento(
        previo,
        actual,
        origen,
        "modificacion",
        "Observación",
        pideCambios ? "Sin observaciones" : "Requiere cambios",
        pideCambios ? "Requiere cambios" : "Resuelta",
        motivo || null,
        pideCambios ? "warning" : "success",
        momentoDe(actual, "edicion", ahora),
      ),
      revert: reversoCampos(previo, actual, [
        "necesitaModificacion",
        "motivoModificacion",
      ]),
    };
  }

  if (entregaCambio) {
    return {
      ...crearEvento(
        previo,
        actual,
        origen,
        "entrega",
        "Entrega",
        etiquetaFecha(previo.fechaEntrega),
        etiquetaFecha(actual.fechaEntrega),
        listaDetalle(
          extras.filter((etiqueta) => etiqueta !== "entrega"),
          "También cambió: ",
        ),
        "info",
        momentoDe(actual, "edicion", ahora),
      ),
      revert: reversoCampos(previo, actual, ["fechaEntrega"]),
    };
  }

  if (montoCambio) {
    return {
      ...crearEvento(
        previo,
        actual,
        origen,
        "monto",
        "Monto",
        formatoMonto(montoAntes, previo.moneda),
        formatoMonto(montoDespues, actual.moneda),
        listaDetalle(
          extras.filter((etiqueta) => etiqueta !== "monto"),
          "También cambió: ",
        ),
        "info",
        momentoDe(actual, "edicion", ahora),
      ),
      revert: reversoCampos(previo, actual, [
        "products",
        "moneda",
        "tipoCambio",
        "aplicaIva",
        "precioMantenimiento",
      ]),
    };
  }

  if (Boolean(previo.enOT) !== Boolean(actual.enOT)) {
    return crearEvento(
      previo,
      actual,
      origen,
      "edicion",
      "Tipo de registro",
      previo.enOT === true ? "Orden de trabajo" : "Cotización",
      actual.enOT === true ? "Orden de trabajo" : "Cotización",
      null,
      "accent",
      momentoDe(actual, "edicion", ahora),
    );
  }

  if (editados.length > 0) {
    const claves = clavesEditadas(previo, actual);
    const cambiosFecha: CambioFecha[] = claves
      .filter((clave) => CAMPOS_FECHA.has(clave))
      .map((clave) => ({
        campo: clave,
        etiqueta: etiquetaCampo(clave),
        antes: formatearFechaCambio(previo[clave]),
        despues: formatearFechaCambio(actual[clave]),
      }));
    return {
      ...crearEvento(
        previo,
        actual,
        origen,
        "edicion",
        "Cambios",
        null,
        "Datos actualizados",
        listaDetalle(editados, "Cambió: "),
        "muted",
        momentoDe(actual, "edicion", ahora),
      ),
      revert: reversoCampos(previo, actual, claves),
      ...(cambiosFecha.length > 0 ? { cambiosFecha } : {}),
    };
  }

  return null;
}

/** Compara dos versiones y devuelve los eventos de cambio (sin persistirlos). */
export function construirCambios(
  previos: readonly SolicitudRemota[],
  actuales: readonly SolicitudRemota[],
  origen: "cotizaciones" | "soporte",
  ahora?: number,
): ActividadCambio[] {
  const anteriores = new Map<string, SolicitudRemota>();
  for (const item of previos) {
    const id = String(item.id ?? "");
    if (id) anteriores.set(id, item);
  }

  const eventos: ActividadCambio[] = [];
  for (const item of actuales) {
    const id = String(item.id ?? "");
    if (!id) continue;
    const previo = anteriores.get(id);
    if (!previo) {
      eventos.push(eventoCreacion(item, origen, ahora));
      continue;
    }
    const evento = eventoComparado(previo, item, origen, ahora);
    if (evento) eventos.push(evento);
  }
  return eventos;
}

/** Evento de eliminación explícita (borrado desde esta app). */
export function construirEliminacion(
  item: SolicitudRemota,
  origen: "cotizaciones" | "soporte",
  ahora?: number,
): ActividadCambio {
  const contexto = contextoDe(item, origen);
  const estado = estadoDe(item, contexto.fallbackEstado);
  return crearEvento(
    item,
    item,
    origen,
    "eliminacion",
    "Estado",
    etiquetaEstado(estado),
    "Eliminada",
    null,
    "danger",
    momentoDe(item, "edicion", ahora),
  );
}

function ordenar(items: ActividadCambio[]): ActividadCambio[] {
  const vistos = new Set<string>();
  const unicos: ActividadCambio[] = [];
  for (const item of items) {
    if (vistos.has(item.clave)) continue;
    vistos.add(item.clave);
    unicos.push(item);
  }
  return unicos.sort((a, b) => b.at - a.at).slice(0, MAX_EVENTOS);
}

function notificar(): void {
  listeners.forEach((listener) => listener());
}

function programarGuardado(): void {
  if (guardadoTimer !== null) clearTimeout(guardadoTimer);
  guardadoTimer = setTimeout(() => {
    guardadoTimer = null;
    void persistir();
  }, GUARDADO_DELAY_MS);
}

async function persistir(): Promise<void> {
  try {
    await kvSet(KEY, JSON.stringify(log));
  } catch {
    /* almacenamiento no disponible: se reintenta en el próximo cambio */
  }
}

function esEventoValido(value: unknown): value is ActividadCambio {
  if (!value || typeof value !== "object") return false;
  const evento = value as Record<string, unknown>;
  return (
    typeof evento.clave === "string" &&
    typeof evento.solicitudId === "string" &&
    typeof evento.at === "number" &&
    Number.isFinite(evento.at) &&
    typeof evento.tipo === "string" &&
    typeof evento.campo === "string" &&
    typeof evento.campoLabel === "string" &&
    typeof evento.titulo === "string" &&
    typeof evento.cliente === "string" &&
    (evento.antes === null || typeof evento.antes === "string") &&
    (evento.despues === null || typeof evento.despues === "string") &&
    (evento.detalle === null || typeof evento.detalle === "string") &&
    typeof evento.goto === "string" &&
    typeof evento.tono === "string" &&
    (evento.revert === undefined ||
      (Boolean(evento.revert) && typeof evento.revert === "object"))
  );
}

/** Carga el registro persistido y lo mezcla con los cambios ya detectados. */
export function cargarActividad(): Promise<void> {
  carga ??= (async () => {
    let guardados: ActividadCambio[] = [];
    try {
      const raw = await kvGet(KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          guardados = parsed.filter(esEventoValido);
        }
      }
    } catch {
      /* registro corrupto: se empieza de cero */
    }

    log = ordenar([...log, ...guardados]);
    notificar();
    programarGuardado();
  })();

  return carga;
}

/** Registra los cambios entre dos versiones de una misma lista. */
export function registrarCambios(
  previos: readonly SolicitudRemota[],
  actuales: readonly SolicitudRemota[],
  opciones: OpcionesLectura = {},
): void {
  if (previos === actuales) return;
  const eventos = construirCambios(
    previos,
    actuales,
    opciones.origen ?? "cotizaciones",
    opciones.ahora,
  );
  agregar(eventos);
}

/** Registra el borrado de una solicitud. */
export function registrarEliminacion(
  item: SolicitudRemota,
  origen: "cotizaciones" | "soporte",
): void {
  agregar([construirEliminacion(item, origen, Date.now())]);
}

function agregar(eventos: ActividadCambio[]): void {
  if (eventos.length === 0) return;
  const existentes = new Set(log.map((evento) => evento.clave));
  const nuevos = eventos.filter((evento) => !existentes.has(evento.clave));
  if (nuevos.length === 0) return;

  log = ordenar([...nuevos, ...log]);
  programarGuardado();
  notificar();
}

export function getActividadReciente(limit = 8): ActividadCambio[] {
  return log.slice(0, Math.max(0, limit));
}

/** Busca un evento por su clave (para deshacer desde la tarjeta). */
export function getActividadEvento(clave: string): ActividadCambio | null {
  return log.find((evento) => evento.clave === clave) ?? null;
}

/** Quita un evento del registro después de deshacerlo. */
export function eliminarEventoActividad(clave: string): void {
  const antes = log.length;
  log = log.filter((evento) => evento.clave !== clave);
  if (log.length === antes) return;
  programarGuardado();
  notificar();
}

export function subscribeActividad(listener: () => void): () => void {
  listeners.add(listener);
  listener();
  return () => {
    listeners.delete(listener);
  };
}
