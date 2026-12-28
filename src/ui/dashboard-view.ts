import "./dashboard-view.css";
import { animate, stagger } from "motion";
import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  LinearScale,
  Tooltip,
} from "chart.js";
import { renderIcon, type IconName } from "./icons";
import { navigateTo, type ViewId } from "./sidebar";
import {
  estadoSoporte,
  getSolicitudDate,
  getSolicitudLocal,
  isSolicitudPendiente,
  subscribeSolicitudes,
  type SolicitudesState,
} from "../services/solicitudes";
import {
  cargarActividad,
  eliminarEventoActividad,
  esCampoFecha,
  etiquetaCampo,
  formatearFechaCambio,
  getActividadEvento,
  getActividadReciente,
  subscribeActividad,
  tonoEstadoPorEtiqueta,
  type ActividadCambio,
  type ActividadTipo,
  type CambioFecha,
} from "../services/actividad";
import { actualizarCotizacionRemota, avanzarEstadoSolicitud } from "../services/solicitudes";
import { showConfirmDialog } from "./confirm-dialog";
import { showToast } from "./toast";
import { htmlDatosDesactualizados, htmlErrorCarga } from "./error-carga";
import { renderLoadingState } from "./loading-state";
import { focusSolicitud, type VistaConFoco } from "./focus";
import type { SolicitudRemota } from "../lib/web-api";
import { parseTimestampMs } from "../lib/recency";
import { devStorageKey } from "../lib/dev-mode";
import { formatMoney } from "../lib/currency";
import { porCobrarPorMoneda } from "../lib/saldo-ot";

const OT_ESTADOS = ["aprobada_ot", "en_produccion", "terminada", "entregada"];
const COT_FINAL = new Set([
  "aprobada_ot",
  "en_produccion",
  "terminada",
  "entregada",
  "completada",
  "rechazada",
  "cerrada",
  "resuelta",
]);
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

Chart.register(BarController, BarElement, CategoryScale, LinearScale, Tooltip);
let chartDashboard: Chart | null = null;

/** Rangos disponibles para el gráfico de actividad por semanas. */
const WEEKS_OPTIONS = [4, 8, 12, 26] as const;
const WEEKS_STORAGE_KEY = devStorageKey("fica:dashboard:weeks");

function leerSemanasVisibles(): number {
  try {
    const guardado = Number(localStorage.getItem(WEEKS_STORAGE_KEY));
    return (WEEKS_OPTIONS as readonly number[]).includes(guardado) ? guardado : 8;
  } catch {
    return 8;
  }
}

let semanasVisibles: number = leerSemanasVisibles();

function guardarSemanasVisibles(value: number): void {
  try {
    localStorage.setItem(WEEKS_STORAGE_KEY, String(value));
  } catch {
    /* almacenamiento no disponible */
  }
}

interface SeriesVisibles {
  co: boolean;
  ot: boolean;
}

const SERIES_STORAGE_KEY = devStorageKey("fica:dashboard:series");

function leerSeriesVisibles(): SeriesVisibles {
  try {
    const raw = localStorage.getItem(SERIES_STORAGE_KEY);
    if (!raw) return { co: true, ot: true };
    const parsed = JSON.parse(raw) as Partial<SeriesVisibles>;
    const co = parsed?.co !== false;
    const ot = parsed?.ot !== false;
    // Nunca dejar el gráfico sin ninguna serie.
    return co || ot ? { co, ot } : { co: true, ot: true };
  } catch {
    return { co: true, ot: true };
  }
}

let seriesVisibles: SeriesVisibles = leerSeriesVisibles();

function guardarSeriesVisibles(value: SeriesVisibles): void {
  try {
    localStorage.setItem(SERIES_STORAGE_KEY, JSON.stringify(value));
  } catch {
    /* almacenamiento no disponible */
  }
}

let lastState: SolicitudesState | null = null;
let firstRender = true;
let frame = 0;
/** Firma del gráfico: solo animamos cuando cambian datos, rango o series. */
let ultimaFirmaGrafico = "";

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char,
  );
}

function estadoDe(item: SolicitudRemota, fallback = ""): string {
  return typeof item.estado === "string" && item.estado.trim()
    ? item.estado.trim()
    : fallback;
}

function esOT(item: SolicitudRemota): boolean {
  return item.enOT === true || OT_ESTADOS.includes(estadoDe(item));
}

function esCotizacionActiva(item: SolicitudRemota): boolean {
  return !COT_FINAL.has(estadoDe(item, "pendiente"));
}

function esMantencion(item: SolicitudRemota): boolean {
  return item.esMantenimiento === true;
}

function fechaEntrega(item: SolicitudRemota): Date | null {
  const ms = parseTimestampMs(item.fechaEntrega);
  return ms ? new Date(ms) : null;
}

function esHoy(date: Date | null): boolean {
  if (!date) return false;
  const now = new Date();
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  );
}

function inicioSemana(date: Date): Date {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = (copy.getDay() + 6) % 7;
  copy.setDate(copy.getDate() - day);
  return copy;
}

function enEstaSemana(date: Date | null): boolean {
  if (!date) return false;
  const start = inicioSemana(new Date()).getTime();
  const time = date.getTime();
  return time >= start && time < start + WEEK_MS;
}

function formatoDia(date: Date | null): string {
  if (!date) return "—";
  return date.toLocaleDateString("es-CL", { day: "2-digit", month: "short" });
}

/** Etiqueta compacta para gráficos con muchas semanas. */
function formatoDiaCorto(date: Date): string {
  return `${date.getDate()}/${date.getMonth() + 1}`;
}

function formatoFechaHora(date: Date | null): string {
  if (!date) return "—";
  return date.toLocaleString("es-CL", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatoMonto(value: number): string {
  return new Intl.NumberFormat("es-CL", {
    style: "currency",
    currency: "CLP",
    maximumFractionDigits: 0,
  }).format(value);
}

function kpiCard(
  label: string,
  value: string,
  icon: IconName,
  tone: "accent" | "warning" | "info" | "success" | "muted",
  hint: string,
  goto: ViewId,
  valorExtra = "",
): string {
  return `
    <button type="button" class="dash-kpi dash-kpi--${tone}" data-goto="${goto}">
      <span class="dash-kpi__icon" aria-hidden="true">${renderIcon(icon, { size: 18 })}</span>
      <span class="dash-kpi__body">
        <span class="dash-kpi__label">${escapeHtml(label)}</span>
        <span class="dash-kpi__value">${escapeHtml(value)}</span>
        ${valorExtra ? `<span class="dash-kpi__extra">${escapeHtml(valorExtra)}</span>` : ""}
        <span class="dash-kpi__hint">${escapeHtml(hint)}</span>
      </span>
    </button>`;
}

function renderActividad(entry: ActividadCambio): string {
  const antes =
    entry.antes !== null
      ? `<span class="dash-activity__chip dash-activity__chip--before">${escapeHtml(entry.antes)}</span>`
      : "";
  const flecha =
    antes && entry.despues !== null
      ? `<span class="dash-activity__arrow" aria-hidden="true">${renderIcon("angleRight", { size: 11 })}</span>`
      : "";
  const despues =
    entry.despues !== null
      ? `<span class="dash-activity__chip dash-activity__chip--${entry.campo === "estado" || entry.campo === "creacion" ? tonoEstadoPorEtiqueta(entry.despues) : entry.tono}">${escapeHtml(entry.despues)}</span>`
      : "";
  const cambiosFecha = cambiosFechaDeEvento(entry);
  const fechas = cambiosFecha.length
    ? cambiosFecha
        .map(
          (cambio) =>
            `<span class="dash-activity__chip dash-activity__chip--before">${escapeHtml(cambio.antes)}</span><span class="dash-activity__arrow" aria-hidden="true">${renderIcon("angleRight", { size: 11 })}</span><span class="dash-activity__chip dash-activity__chip--success">${escapeHtml(cambio.despues)}</span>`,
        )
        .join('<span class="dash-activity__sep">·</span>')
    : "";
  const meta = cambiosFecha.length
    ? entry.cliente
    : [entry.cliente, entry.detalle].filter(Boolean).join(" · ");
  const puedeDeshacer =
    Boolean(entry.revert) &&
    (Boolean(entry.revert?.estado) ||
      Object.keys(entry.revert?.campos ?? {}).length > 0);
  return `
    <div class="dash-activity__item">
      <button type="button" class="dash-activity__row" data-goto="${entry.goto}" data-solicitud-id="${escapeHtml(entry.solicitudId)}">
        <span class="dash-activity__icon" aria-hidden="true">${renderIcon(ICONO_ACTIVIDAD[entry.tipo], { size: 15 })}</span>
        <span class="dash-activity__body">
          <span class="dash-activity__title">${escapeHtml(entry.titulo)}</span>
          <span class="dash-activity__change">
            <span class="dash-activity__field">${escapeHtml(entry.campoLabel)}</span>
            ${fechas || `${antes}${flecha}${despues}`}
          </span>
          <span class="dash-activity__meta">${escapeHtml(meta)}</span>
        </span>
        <span class="dash-activity__time">${escapeHtml(formatoFechaHora(new Date(entry.at)))}</span>
      </button>
      ${
        puedeDeshacer
          ? `<button type="button" class="dash-activity__undo" data-undo-activity="${escapeHtml(entry.clave)}" title="Deshacer este cambio">Deshacer</button>`
          : ""
      }
    </div>`;
}

/** Fechas del evento; en eventos antiguos se reconstruyen con la copia local. */
function cambiosFechaDeEvento(entry: ActividadCambio): CambioFecha[] {
  const cambios: CambioFecha[] = entry.cambiosFecha?.length
    ? entry.cambiosFecha
    : (() => {
        const campos = entry.revert?.campos;
        if (!campos) return [];
        const actual = getSolicitudLocal(entry.solicitudId);
        if (!actual) return [];
        return Object.keys(campos)
          .filter((campo) => esCampoFecha(campo))
          .map((campo) => ({
            campo,
            etiqueta: etiquetaCampo(campo),
            antes: formatearFechaCambio(campos[campo]),
            despues: formatearFechaCambio((actual as Record<string, unknown>)[campo]),
          }));
      })();

  // Si dos campos terminaron en la misma fecha nueva, el que no tenía fecha
  // anterior sobra: queda un solo par antes › después.
  return cambios.filter(
    (cambio, _index, todos) =>
      cambio.antes !== "—" ||
      !todos.some(
        (otro) =>
          otro !== cambio &&
          otro.despues === cambio.despues &&
          otro.antes !== "—",
      ),
  );
}

const ICONO_ACTIVIDAD: Record<ActividadTipo, IconName> = {
  cotizacion: "fileText",
  ot: "clipboardList",
  mantencion: "gear",
  soporte: "headphones",
};

const VISTAS_CON_FOCO = new Set<ViewId>(["cotizaciones", "ot", "soporte"]);

/** Vista donde vive hoy la solicitud (pudo haber cambiado desde el evento). */
function vistaDestino(id: string, porDefecto: ViewId): ViewId {
  if (!lastState) return porDefecto;

  const item = lastState.cotizaciones.find(
    (entry) => String(entry.id ?? "") === id,
  );
  if (item) {
    if (esOT(item)) return "ot";
    if (item.esMantenimiento === true) return "soporte";
    if (esCotizacionActiva(item)) return "cotizaciones";
    return porDefecto;
  }

  if (lastState.soporte.some((entry) => String(entry.id ?? "") === id)) {
    return "soporte";
  }

  return porDefecto;
}

interface DatosGraficoDashboard {
  etiquetas: string[];
  titulos: string[];
  co: number[];
  ot: number[];
  visibleCo: boolean;
  visibleOt: boolean;
  paso: number;
  animar: boolean;
}

function cssVar(nombre: string, fallback: string): string {
  const valor = getComputedStyle(document.documentElement)
    .getPropertyValue(nombre)
    .trim();
  return valor || fallback;
}

function colorConAlfa(color: string, alfa: number): string {
  if (!color.startsWith("#")) return color;
  const hex = color.slice(1);
  const completo =
    hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex;
  if (!/^[0-9a-f]{6}$/i.test(completo)) return color;
  const numero = Number.parseInt(completo, 16);
  return `rgba(${(numero >> 16) & 255}, ${(numero >> 8) & 255}, ${numero & 255}, ${alfa})`;
}


function crearGraficoDashboard(
  canvas: HTMLCanvasElement,
  datos: DatosGraficoDashboard,
): Chart {
  const accent = cssVar("--accent", "#e85d04");
  const info = cssVar("--info", "#4da3ff");
  const textoMuted = cssVar("--text-muted", "#9aa2ab");
  const textoPrincipal = cssVar("--text-primary", "#eef0f3");
  const borde = cssVar("--border-subtle", "rgba(238, 240, 243, .12)");
  const fuente = cssVar("--font-sans", "Inter, sans-serif");
  const muchasSemanas = datos.etiquetas.length > 12;
  const grosor = muchasSemanas ? 18 : datos.etiquetas.length <= 8 ? 40 : 26;
  const rellenoCo = colorConAlfa(accent, 0.88);
  const rellenoCoHover = colorConAlfa(accent, 1);
  const rellenoOt = colorConAlfa(info, 0.82);
  const rellenoOtHover = colorConAlfa(info, 1);

  const readout = canvas
    .closest(".dash-card")
    ?.querySelector<HTMLElement>("[data-chart-readout]");
  const lecturaInicial = readout?.innerHTML ?? "";
  const actualizarLectura = (index: number | null): void => {
    if (!readout) return;
    if (index === null || index < 0) {
      readout.innerHTML = lecturaInicial;
      return;
    }

    const co = datos.co[index] ?? 0;
    const ot = datos.ot[index] ?? 0;
    const filas: string[] = [];
    if (datos.visibleCo) {
      filas.push(
        `<span class="dash-chart__hovercard-row dash-chart__hovercard-row--co"><i class="dash-dot dash-dot--co"></i>Cotizaciones <strong>${co}</strong></span>`,
      );
    }
    if (datos.visibleOt) {
      filas.push(
        `<span class="dash-chart__hovercard-row dash-chart__hovercard-row--ot"><i class="dash-dot dash-dot--ot"></i>OT <strong>${ot}</strong></span>`,
      );
    }
    readout.innerHTML = `<div class="dash-chart__hovercard"><span class="dash-chart__hovercard-title">${escapeHtml(datos.titulos[index])}</span><span class="dash-chart__hovercard-rows">${filas.join("")}</span></div>`;
  };

  const conjuntos = [];
  if (datos.visibleCo) {
    conjuntos.push({
      label: "Cotizaciones",
      data: datos.co,
      backgroundColor: rellenoCo,
      borderColor: accent,
      borderWidth: muchasSemanas ? 0 : 1,
      borderRadius: 4,
      borderSkipped: false,
      hoverBackgroundColor: rellenoCoHover,
      hoverBorderColor: accent,
      maxBarThickness: grosor,
      categoryPercentage: 0.72,
      barPercentage: 0.9,
    });
  }
  if (datos.visibleOt) {
    conjuntos.push({
      label: "OT",
      data: datos.ot,
      backgroundColor: rellenoOt,
      borderColor: info,
      borderWidth: muchasSemanas ? 0 : 1,
      borderRadius: 4,
      borderSkipped: false,
      hoverBackgroundColor: rellenoOtHover,
      hoverBorderColor: info,
      maxBarThickness: grosor,
      categoryPercentage: 0.72,
      barPercentage: 0.9,
    });
  }

  // Estilo propio de las barras: tapa superior sólida y valor solo en rangos
  // cortos. En 26 semanas se dejan barras limpias para no saturar el gráfico.
  const estiloBarras = {
    id: "estiloBarras",
    afterDatasetsDraw(chart: Chart) {
      if (muchasSemanas) return;
      const { ctx } = chart;
      ctx.save();
      chart.data.datasets.forEach((dataset, index) => {
        const meta = chart.getDatasetMeta(index);
        meta.data.forEach((elemento, i) => {
          const valor = Number(dataset.data[i] ?? 0);
          if (!valor) return;
          const barra = elemento as unknown as {
            x: number;
            y: number;
            width: number;
            base: number;
          };
          const color = String(dataset.borderColor ?? textoPrincipal);
          const alto = barra.base - barra.y;

          if (alto > 8) {
            const ancho = Math.max(6, barra.width - 4);
            ctx.fillStyle = color;
            ctx.beginPath();
            if (typeof ctx.roundRect === "function") {
              ctx.roundRect(barra.x - ancho / 2, barra.y + 1.5, ancho, 3, 1.5);
            } else {
              ctx.rect(barra.x - ancho / 2, barra.y + 1.5, ancho, 3);
            }
            ctx.fill();
          }

          if (datos.etiquetas.length <= 12) {
            ctx.fillStyle = color;
            ctx.font = `700 10px ${fuente}`;
            ctx.textAlign = "center";
            ctx.textBaseline = "bottom";
            ctx.fillText(String(valor), barra.x, barra.y - 5);
          }
        });
      });
      ctx.restore();
    },
  };

  const chart = new Chart(canvas, {
    type: "bar",
    data: { labels: datos.etiquetas, datasets: conjuntos },
    plugins: [estiloBarras],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: datos.animar
        ? { duration: 600, easing: "easeOutQuart" }
        : false,
      layout: { padding: { top: 10, right: 4, left: 0, bottom: 0 } },
      interaction: { mode: "index", intersect: false },
      onHover: (_event, elements) => {
        actualizarLectura(elements.length ? elements[0].index : null);
      },
      onClick: (_event, elements) => {
        actualizarLectura(elements.length ? elements[0].index : null);
      },
      plugins: {
        legend: { display: false },
        tooltip: { enabled: false },
      },
      scales: {
        x: {
          grid: { display: false },
          border: { display: false },
          ticks: {
            color: textoMuted,
            font: { size: 10, family: fuente },
            autoSkip: false,
            maxRotation: 0,
            callback: (_value, index) =>
              index % datos.paso === 0 ? datos.etiquetas[index] : "",
          },
        },
        y: {
          beginAtZero: true,
          grace: "12%",
          ticks: {
            precision: 0,
            color: textoMuted,
            font: { size: 10, family: fuente },
            maxTicksLimit: 4,
            padding: 6,
          },
          grid: { color: borde, drawTicks: false },
          border: { display: false },
        },
      },
    },
  });

  canvas.addEventListener("mouseleave", () => actualizarLectura(null));
  return chart;
}

/** Deshace un cambio de la actividad reciente (estado o campos editados). */
async function deshacerActividad(clave: string): Promise<void> {
  const evento = getActividadEvento(clave);
  const revert = evento?.revert;
  if (!evento || !revert) return;

  const actual = getSolicitudLocal(evento.solicitudId);
  if (!actual) {
    showToast({
      title: "No se puede deshacer",
      message: "La solicitud ya no existe o todavía no se ha sincronizado.",
      tone: "warning",
      icon: "information",
    });
    return;
  }

  const porEstado =
    typeof revert.estado === "string" && revert.estado.trim().length > 0;
  const campos = revert.campos ?? {};

  const valorLegible = (campo: string, valor: unknown): string => {
    if (valor === null || valor === undefined || valor === "") return "—";
    if (esCampoFecha(campo)) return formatearFechaCambio(valor);
    if (typeof valor === "object") return "modificado";
    const texto = String(valor).trim();
    if (!texto) return "—";
    return texto.length > 42 ? `${texto.slice(0, 42)}…` : texto;
  };

  const detalles = Object.keys(campos).map((campo) => {
    const antes = valorLegible(campo, campos[campo]);
    const despues = valorLegible(
      campo,
      (actual as Record<string, unknown>)[campo],
    );
    return `${etiquetaCampo(campo)} (${antes} → ${despues})`;
  });

  const cambiosFecha = cambiosFechaDeEvento(evento);

  // Las fechas editadas se muestran como filas con la fecha anterior y la nueva.
  const messageHtml =
    !porEstado && cambiosFecha.length
      ? `<span class="undo-fechas">${cambiosFecha
          .map(
            (cambio) =>
              `<span class="undo-fechas__fila"><span class="undo-fechas__campo">${escapeHtml(cambio.etiqueta)}</span><span class="undo-fechas__valores"><span class="undo-fechas__antes">${escapeHtml(cambio.antes)}</span><span class="undo-fechas__flecha" aria-hidden="true">›</span><span class="undo-fechas__despues">${escapeHtml(cambio.despues)}</span></span></span>`,
          )
          .join("")}</span>`
      : undefined;

  const volverACotizacion =
    porEstado &&
    (evento.tipo === "cotizacion" || evento.tipo === "ot") &&
    typeof revert.estado === "string" &&
    !OT_ESTADOS.includes(revert.estado);

  const confirmado = await showConfirmDialog({
    title: porEstado ? "¿Deshacer el cambio de estado?" : "¿Deshacer la edición?",
    messageHtml,
    message: porEstado
      ? `${evento.titulo} volverá a “${evento.antes ?? "su estado anterior"}”. ${
          volverACotizacion
            ? "La solicitud vuelve a Cotizaciones y el folio OT se conserva reservado."
            : "Si ya se generó una OT o un folio, se conserva."
        }`
      : `Se restaurarán los datos anteriores de ${evento.titulo}.${
          detalles.length ? ` Cambios: ${detalles.join("; ")}.` : ""
        }`,
    confirmText: "Deshacer",
    cancelText: "Cancelar",
    tone: "warning",
  });
  if (!confirmado) return;

  const resultado = porEstado
    ? await avanzarEstadoSolicitud(evento.solicitudId, revert.estado as string)
    : await actualizarCotizacionRemota(
        evento.solicitudId,
        campos as Parameters<typeof actualizarCotizacionRemota>[1],
      );

  if (!resultado.ok) {
    showToast({
      title: "No se pudo deshacer",
      message: resultado.error ?? "Inténtalo de nuevo.",
      tone: "error",
      icon: "close",
    });
    return;
  }

  // El evento original ya no se puede volver a deshacer: la tarjeta muestra el
  // cambio inverso recién registrado.
  eliminarEventoActividad(evento.clave);

  showToast({
    title: "Cambio deshecho",
    message: porEstado
      ? volverACotizacion
        ? `${evento.cliente} volvió a “${evento.antes ?? "su estado anterior"}” en Cotizaciones.`
        : `${evento.titulo} volvió a “${evento.antes ?? "su estado anterior"}”.`
      : `${evento.titulo} recuperó los datos anteriores.`,
    tone: "success",
    icon: "check",
  });
}

function renderDashboard(root: HTMLElement, state: SolicitudesState): void {
  if (state.cotizaciones.length === 0 && state.soporte.length === 0 && (state.error || state.loading || state.lastUpdatedAt === null)) {
    // Un cero aquí se leería como «no hay trabajo».
    chartDashboard?.destroy();
    chartDashboard = null;
    ultimaFirmaGrafico = "";
    root.innerHTML = state.error
      ? htmlErrorCarga("No se pudo cargar el resumen", state)
      : renderLoadingState("Cargando el resumen…");
    return;
  }

  const inicial = firstRender;
  const reducido =
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const cotizaciones = state.cotizaciones ?? [];
  const soporte = state.soporte ?? [];
  const cotizacionesActivas = cotizaciones.filter(
    (item) => !esOT(item) && !esMantencion(item) && esCotizacionActiva(item),
  );
  // Mismo criterio que la sección Cotizaciones y el número del menú lateral.
  const cotizacionesPendientes = cotizacionesActivas.filter(isSolicitudPendiente);
  const ot = cotizaciones.filter(esOT);
  const otPorIniciar = ot.filter((item) => estadoDe(item, "aprobada_ot") === "aprobada_ot");
  const otEnProduccion = ot.filter((item) => estadoDe(item) === "en_produccion");
  const otTerminadas = ot.filter((item) => estadoDe(item) === "terminada");
  const otEntregadas = ot.filter((item) => estadoDe(item) === "entregada");
  const mantenciones = cotizaciones.filter(
    (item) =>
      esMantencion(item) &&
      esCotizacionActiva(item) &&
      estadoDe(item) !== "aprobada",
  );
  const soporteAbierto = soporte.filter((item) =>
    ["abierta", "en_curso"].includes(estadoSoporte(item)),
  );
  const otAtencion = ot.filter((item) => item.necesitaModificacion === true);
  const otListasParaIniciar = otPorIniciar.filter(
    (item) => item.necesitaModificacion !== true,
  );
  const entregasVencidas = ot.filter((item) => {
    if (estadoDe(item) === "entregada") return false;
    const date = fechaEntrega(item);
    return Boolean(date && date.getTime() < Date.now() && !esHoy(date));
  });
  const entregasSemana = ot.filter((item) => {
    if (estadoDe(item) === "entregada") return false;
    return enEstaSemana(fechaEntrega(item));
  });
  const entregasSemanaPendientes = entregasSemana.filter(
    (item) => !entregasVencidas.includes(item),
  );
  const nuevasHoy = cotizacionesPendientes.filter((item) =>
    esHoy(getSolicitudDate(item)),
  ).length;
  const porCobrar = porCobrarPorMoneda(ot);

  const kpis = [
    kpiCard(
      "Cotizaciones pendientes",
      String(cotizacionesPendientes.length),
      "fileText",
      "accent",
      nuevasHoy > 0 ? `${nuevasHoy} ${nuevasHoy === 1 ? "nueva" : "nuevas"} hoy` : "Sin nuevas hoy",
      "cotizaciones",
    ),
    kpiCard("OT por iniciar", String(otPorIniciar.length), "clipboardList", "warning", "Listas para producción", "ot"),
    kpiCard("OT en producción", String(otEnProduccion.length), "play", "info", "En taller ahora", "ot"),
    kpiCard("Soporte abierto", String(soporteAbierto.length), "headphones", "muted", "Tickets sin cerrar", "soporte"),
    kpiCard("Entregas esta semana", String(entregasSemana.length), "history", "success", "OT con fecha próxima", "ot"),
    kpiCard(
      "Por cobrar",
      formatoMonto(porCobrar.CLP),
      "dollarSign",
      "muted",
      "Saldo pendiente en OT",
      "ot",
      porCobrar.USD > 0 ? formatMoney(porCobrar.USD, "USD") : "",
    ),
  ].join("");

  const etapas = [
    { label: "Cotizaciones pendientes", value: cotizacionesPendientes.length, goto: "cotizaciones" as ViewId },
    { label: "OT por iniciar", value: otPorIniciar.length, goto: "ot" as ViewId },
    { label: "En producción", value: otEnProduccion.length, goto: "ot" as ViewId },
    { label: "Terminadas", value: otTerminadas.length, goto: "ot" as ViewId },
    { label: "Entregadas", value: otEntregadas.length, goto: "ot" as ViewId },
  ];
  const maxEtapa = Math.max(1, ...etapas.map((etapa) => etapa.value));
  const embudo = etapas
    .map(
      (etapa) => `
      <button type="button" class="dash-funnel__row" data-goto="${etapa.goto}">
        <span class="dash-funnel__label">${escapeHtml(etapa.label)}</span>
        <span class="dash-funnel__track"><span class="dash-funnel__fill" style="width:${(etapa.value / maxEtapa) * 100}%"></span></span>
        <span class="dash-funnel__value">${etapa.value}</span>
      </button>`,
    )
    .join("");

  const alertas: string[] = [];
  const alerta = (label: string, value: number, hint: string, goto: ViewId, tone = "warning") =>
    `<button type="button" class="dash-alert dash-alert--${tone}" data-goto="${goto}">
      <span class="dash-alert__count">${value}</span>
      <span class="dash-alert__body"><span class="dash-alert__label">${escapeHtml(label)}</span><span class="dash-alert__hint">${escapeHtml(hint)}</span></span>
      <span class="dash-alert__arrow" aria-hidden="true">${renderIcon("angleRight", { size: 14 })}</span>
    </button>`;

  if (entregasVencidas.length > 0) alertas.push(alerta("Entregas vencidas", entregasVencidas.length, "Fecha de entrega pasada", "ot", "danger"));
  if (otAtencion.length > 0) alertas.push(alerta("OT con cambios pendientes", otAtencion.length, "Requieren revisión", "ot"));
  if (cotizacionesPendientes.length > 0) {
    const hint = nuevasHoy > 0
      ? `${nuevasHoy} nueva${nuevasHoy === 1 ? "" : "s"} hoy`
      : "Pendientes de aprobación";
    alertas.push(alerta("Cotizaciones por aprobar", cotizacionesPendientes.length, hint, "cotizaciones", "info"));
  }
  if (mantenciones.length > 0) alertas.push(alerta("Mantenciones por aprobar", mantenciones.length, "Creadas en la app", "soporte", "accent"));
  if (otListasParaIniciar.length > 0) alertas.push(alerta("OT por iniciar", otListasParaIniciar.length, "Listas para producción", "ot"));
  if (otTerminadas.length > 0) alertas.push(alerta("OT por entregar", otTerminadas.length, "Terminadas y sin entregar", "ot", "info"));
  if (soporteAbierto.length > 0) alertas.push(alerta("Soporte sin cerrar", soporteAbierto.length, "Tickets abiertos o en curso", "soporte", "info"));
  if (entregasSemanaPendientes.length > 0) alertas.push(alerta("Entregas esta semana", entregasSemanaPendientes.length, "OT con fecha próxima", "ot", "info"));

  const alertasHtml =
    alertas.length > 0
      ? alertas.join("")
      : `<div class="dash-empty"><span>Todo al día</span><small>Sin pendientes urgentes.</small></div>`;

  const actividadHtml = getActividadReciente(6).map(renderActividad).join("");

  const semanas = Array.from({ length: semanasVisibles }, (_, index) => {
    const start = inicioSemana(new Date());
    start.setDate(start.getDate() - (semanasVisibles - 1 - index) * 7);
    const end = new Date(start.getTime() + WEEK_MS);
    return { start, end, cotizaciones: 0, ot: 0 };
  });
  for (const item of cotizaciones) {
    const ms =
      parseTimestampMs(item.createdAt) ||
      getSolicitudDate(item)?.getTime() ||
      0;
    if (!ms) continue;
    const bucket = semanas.find((semana) => ms >= semana.start.getTime() && ms < semana.end.getTime());
    if (!bucket) continue;
    if (esOT(item)) bucket.ot += 1;
    else if (!esMantencion(item)) bucket.cotizaciones += 1;
  }

  // Datos para Chart.js: solo se incluyen las series visibles y el eje Y
  // se ajusta solo, con un poco de aire arriba.
  const totalCo = seriesVisibles.co
    ? semanas.reduce((acc, semana) => acc + semana.cotizaciones, 0)
    : 0;
  const totalOt = seriesVisibles.ot
    ? semanas.reduce((acc, semana) => acc + semana.ot, 0)
    : 0;
  const totalRango = totalCo + totalOt;
  const pasoEtiqueta = Math.max(1, Math.ceil(semanas.length / 8));
  const etiquetas = semanas.map((semana) =>
    semanasVisibles > 12 ? formatoDiaCorto(semana.start) : formatoDia(semana.start),
  );
  const titulosSemana = semanas.map(
    (semana) => `Semana del ${formatoDia(semana.start)}`,
  );
  const datosCo = semanas.map((semana) => semana.cotizaciones);
  const datosOt = semanas.map((semana) => semana.ot);
  const resumenAccesible =
    totalRango === 0
      ? `Sin movimientos en las últimas ${semanasVisibles} semanas`
      : `Últimas ${semanasVisibles} semanas: ${totalCo} cotizaciones y ${totalOt} OT`;

  const statsHtml: string[] = [];
  if (seriesVisibles.co) {
    statsHtml.push(
      `<span class="dash-chart__stat dash-chart__stat--co"><i class="dash-dot dash-dot--co"></i><strong>${totalCo}</strong> ${totalCo === 1 ? "cotización" : "cotizaciones"}</span>`,
    );
  }
  if (seriesVisibles.ot) {
    statsHtml.push(
      `<span class="dash-chart__stat dash-chart__stat--ot"><i class="dash-dot dash-dot--ot"></i><strong>${totalOt}</strong> OT</span>`,
    );
  }
  const lecturaInicial =
    totalRango === 0
      ? `<span class="dash-chart__hint">Sin movimientos en las últimas ${semanasVisibles} semanas</span>`
      : statsHtml.join('<span class="dash-chart__sep">·</span>');

  const seriesBotones = `
    <button
      type="button"
      class="dash-legend__toggle${seriesVisibles.co ? "" : " is-off"}"
      data-series="co"
      aria-pressed="${seriesVisibles.co}"
      title="${seriesVisibles.co ? "Ocultar cotizaciones" : "Mostrar cotizaciones"}"
    ><i class="dash-dot dash-dot--co"></i>Cotizaciones</button>
    <button
      type="button"
      class="dash-legend__toggle${seriesVisibles.ot ? "" : " is-off"}"
      data-series="ot"
      aria-pressed="${seriesVisibles.ot}"
      title="${seriesVisibles.ot ? "Ocultar OT" : "Mostrar OT"}"
    ><i class="dash-dot dash-dot--ot"></i>OT</button>`;

  const rangoBotones = WEEKS_OPTIONS.map(
    (value) => `
      <button
        type="button"
        class="dash-range__btn${value === semanasVisibles ? " is-active" : ""}"
        data-weeks="${value}"
        aria-pressed="${value === semanasVisibles}"
      >${value} sem</button>`,
  ).join("");

  root.innerHTML = `
    <div class="dashboard${inicial ? "" : " dashboard--settled"}">
      ${htmlDatosDesactualizados(state)}
      <div class="dash-kpis">${kpis}</div>

      <div class="dash-grid">
        <div class="dash-column">
          <section class="dash-card">
            <header class="dash-card__head dash-card__head--chart">
              <h2>Últimas ${semanasVisibles} semanas</h2>
              <div class="dash-chart__tools">
                <span class="dash-legend">${seriesBotones}</span>
                <div class="dash-range" role="group" aria-label="Rango de tiempo del gráfico">${rangoBotones}</div>
              </div>
            </header>
            <div class="dash-chart__readout" data-chart-readout>${lecturaInicial}</div>
            <div class="dash-chart">
              <canvas
                data-chart-canvas
                role="img"
                aria-label="${escapeHtml(resumenAccesible)}"
              ></canvas>
              ${totalRango === 0 ? `<div class="dash-chart__empty">Sin movimientos en este rango</div>` : ""}
            </div>
          </section>

          <section class="dash-card">
            <header class="dash-card__head">
              <h2>Flujo de trabajo</h2>
              <span>Cotizaciones y OT por etapa</span>
            </header>
            <div class="dash-funnel">${embudo}</div>
          </section>
        </div>

        <div class="dash-column dash-column--side">
          <section class="dash-card">
            <header class="dash-card__head">
              <h2>Requiere atención</h2>
            </header>
            <div class="dash-alerts">${alertasHtml}</div>
          </section>

          <section class="dash-card">
            <header class="dash-card__head">
              <h2>Actividad reciente</h2>
            </header>
            <div class="dash-activity">${actividadHtml || `<div class="dash-empty"><span>Sin actividad</span><small>Cuando cambie una solicitud aparecerá aquí.</small></div>`}</div>
          </section>
        </div>
      </div>
    </div>
  `;

  root.querySelectorAll<HTMLElement>("[data-goto]").forEach((element) => {
    element.addEventListener("click", () => {
      const view = element.dataset.goto as ViewId | undefined;
      if (!view) return;

      const solicitudId = element.dataset.solicitudId?.trim();
      if (!solicitudId) {
        navigateTo(view);
        return;
      }

      const destino = vistaDestino(solicitudId, view);
      if (VISTAS_CON_FOCO.has(destino)) {
        focusSolicitud(destino as VistaConFoco, solicitudId);
      } else {
        navigateTo(destino);
      }
    });
  });

  root.querySelectorAll<HTMLButtonElement>("[data-weeks]").forEach((button) => {
    button.addEventListener("click", () => {
      const value = Number(button.dataset.weeks);
      if (!Number.isFinite(value) || value === semanasVisibles) return;
      if (!(WEEKS_OPTIONS as readonly number[]).includes(value)) return;

      semanasVisibles = value;
      guardarSemanasVisibles(value);
      renderDashboard(root, state);
    });
  });

  root.querySelectorAll<HTMLButtonElement>("[data-series]").forEach((button) => {
    button.addEventListener("click", () => {
      const key: keyof SeriesVisibles = button.dataset.series === "ot" ? "ot" : "co";
      const otra: keyof SeriesVisibles = key === "co" ? "ot" : "co";

      // No permitir apagar la última serie visible.
      if (seriesVisibles[key] && !seriesVisibles[otra]) return;

      seriesVisibles = { ...seriesVisibles, [key]: !seriesVisibles[key] };
      guardarSeriesVisibles(seriesVisibles);
      renderDashboard(root, state);
    });
  });

  root
    .querySelectorAll<HTMLButtonElement>("[data-undo-activity]")
    .forEach((button) => {
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        void deshacerActividad(button.dataset.undoActivity ?? "");
      });
    });

  const firmaGrafico = `${semanasVisibles}|${seriesVisibles.co ? 1 : 0}${seriesVisibles.ot ? 1 : 0}|${semanas.map((semana) => `${semana.cotizaciones}:${semana.ot}`).join(",")}`;
  const animar = !reducido && firmaGrafico !== ultimaFirmaGrafico;
  ultimaFirmaGrafico = firmaGrafico;

  const canvas = root.querySelector<HTMLCanvasElement>("[data-chart-canvas]");
  if (canvas) {
    chartDashboard?.destroy();
    chartDashboard = crearGraficoDashboard(canvas, {
      etiquetas,
      titulos: titulosSemana,
      co: datosCo,
      ot: datosOt,
      visibleCo: seriesVisibles.co,
      visibleOt: seriesVisibles.ot,
      paso: pasoEtiqueta,
      animar,
    });
  }

  if (inicial) {
    firstRender = false;
    if (!reducido) {
      animate(
        root.querySelectorAll(".dash-kpi, .dash-card"),
        { opacity: [0, 1], y: [10, 0] },
        { duration: 0.35, ease: [0.16, 1, 0.3, 1], delay: stagger(0.035) },
      );
    }
  }
}

function scheduleRender(): void {
  if (frame) cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    frame = 0;
    const root = document.getElementById("dashboard-root");
    if (root && lastState) renderDashboard(root, lastState);
  });
}

export function initDashboardView(): void {
  subscribeSolicitudes((state) => {
    lastState = state;
    scheduleRender();
  });
  subscribeActividad(() => scheduleRender());
  void cargarActividad();

  const themeObserver = new MutationObserver(() => scheduleRender());
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });

  // Si el gráfico se creó con la vista oculta, al volver a Resumen se redimensiona.
  const dashboardView = document.querySelector<HTMLElement>(
    '.view[data-view="dashboard"]',
  );
  if (dashboardView) {
    const viewObserver = new MutationObserver(() => {
      if (dashboardView.classList.contains("view--active")) {
        chartDashboard?.resize();
      }
    });
    viewObserver.observe(dashboardView, {
      attributes: true,
      attributeFilter: ["class"],
    });
  }
}
