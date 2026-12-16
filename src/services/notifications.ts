import { kvGet, kvSet } from "../lib/kv";
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { isSolicitudPendiente, subscribeSolicitudes } from "./solicitudes";
import { showToast } from "../ui/toast";

/**
 * Notificaciones nativas de escritorio para nuevas cotizaciones y solicitudes
 * de soporte. Usa el plugin oficial `@tauri-apps/plugin-notification`, que
 * muestra la notificación del sistema operativo (toast de Windows). Si el
 * plugin no está disponible, cae a un toast interno.
 *
 * La primera ejecución de la instalación establece una línea base (no notifica
 * lo ya existente). Las siguientes notifican lo nuevo desde la última vez que
 * se vio, incluso si llegó con la app cerrada.
 */

const SEEN_KEY = "notif-seen-solicitudes";

let seen = new Set<string>();
let firstRun = true;
let unsubscribe: (() => void) | null = null;

function itemsPending(items: Array<{ id: string; [k: string]: unknown }>): Array<{ id: string; [k: string]: unknown }> {
  return items.filter((item) => isSolicitudPendiente(item));
}

function nuevasPendientes(
  items: Array<{ id: string; [k: string]: unknown }>,
): Array<{ id: string; [k: string]: unknown }> {
  return itemsPending(items).filter((item) => !seen.has(item.id));
}

function extraerNombre(item: { [k: string]: unknown }): string {
  const value =
    typeof item.clientName === "string" && item.clientName.trim()
      ? item.clientName.trim()
      : typeof item.name === "string" && item.name.trim()
        ? item.name.trim()
        : "";
  return value;
}

function resumenProductos(item: { [k: string]: unknown }): string {
  if (!Array.isArray(item.products) || item.products.length === 0) {
    return "";
  }
  const nombres = item.products
    .map((product) =>
      product && typeof product === "object" && "name" in product
        ? String((product as { name?: unknown }).name ?? "")
        : "",
    )
    .filter((name) => name.trim());
  if (nombres.length === 0) return "";
  return nombres[0] + (nombres.length > 1 ? ` +${nombres.length - 1}` : "");
}

async function persistSeen(): Promise<void> {
  try {
    await kvSet(SEEN_KEY, JSON.stringify([...seen]));
  } catch {
    /* almacenamiento no disponible */
  }
}

let audioCtx: AudioContext | null = null;

/**
 * Reproduce un timbre corto de notificación con la Web Audio API (sin depender
 * de archivos de sonido). Suena una vez por lote de novedades recibidas.
 */
function playSound(): void {
  try {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;

    audioCtx ??= new Ctor();
    if (audioCtx.state === "suspended") {
      void audioCtx.resume();
    }

    const ctx = audioCtx;
    const now = ctx.currentTime;

    const tone = (freq: number, start: number, dur: number, peak: number): void => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(peak, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.05);
    };

    // Timbre de dos notas (A5 → D6), breve y agradable.
    tone(880, now, 0.25, 0.22);
    tone(1174.66, now + 0.18, 0.35, 0.22);
  } catch {
    /* sin soporte de audio */
  }
}

async function canNotify(): Promise<boolean> {
  try {
    if (await isPermissionGranted()) return true;
    const state = await requestPermission();
    return state === "granted";
  } catch {
    return false;
  }
}

function mostrarNotificacion(
  title: string,
  body: string,
  view: "cotizaciones" | "soporte",
): void {
  const fallback = (): void => {
    showToast({
      title,
      message: body,
      tone: "info",
      icon: view === "cotizaciones" ? "fileText" : "headphones",
      durationMs: 8000,
    });
  };

  void (async () => {
    try {
      if (!(await canNotify())) {
        fallback();
        return;
      }
      // Notificación nativa del SO (toast de Windows) con el icono de la app.
      await sendNotification({ title, body });
    } catch {
      fallback();
    }
  })();
}

/**
 * Inicializa las notificaciones nativas. Devuelve una función para cancelar la
 * suscripción al estado de solicitudes.
 */
export async function initNotifications(): Promise<() => void> {
  try {
    if (!(await isPermissionGranted())) {
      await requestPermission();
    }
  } catch {
    /* sin soporte de notificaciones */
  }

  try {
    const raw = await kvGet(SEEN_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        seen = new Set(parsed.filter((id): id is string => typeof id === "string"));
      }
    }
  } catch {
    /* primer uso */
  }

  firstRun = seen.size === 0;

  unsubscribe = subscribeSolicitudes((state) => {
    const cotizaciones = Array.isArray(state.cotizaciones)
      ? (state.cotizaciones as Array<{ id: string; [k: string]: unknown }>)
      : [];
    const soporte = Array.isArray(state.soporte)
      ? (state.soporte as Array<{ id: string; [k: string]: unknown }>)
      : [];

    const nuevasC = nuevasPendientes(cotizaciones);
    const nuevasS = nuevasPendientes(soporte);

    if (!firstRun) {
      const hayNovedades = nuevasC.length > 0 || nuevasS.length > 0;
      if (hayNovedades) playSound();

      for (const item of nuevasC) {
        const nombre = extraerNombre(item);
        const productos = resumenProductos(item);
        mostrarNotificacion(
          "Nueva cotización",
          nombre
            ? `${nombre}${productos ? ` — ${productos}` : ""}`
            : "Se recibió una nueva cotización.",
          "cotizaciones",
        );
      }
      for (const item of nuevasS) {
        mostrarNotificacion(
          "Soporte técnico",
          extraerNombre(item) || "Se recibió una nueva solicitud de soporte.",
          "soporte",
        );
      }
    } else if (cotizaciones.length > 0 || soporte.length > 0) {
      // Primera carga con datos reales: establecer línea base sin disparar alertas
      firstRun = false;
    }

    cotizaciones.forEach((item) => seen.add(item.id));
    soporte.forEach((item) => seen.add(item.id));

    void persistSeen();
  });

  return () => {
    unsubscribe?.();
    unsubscribe = null;
  };
}

export function stopNotifications(): void {
  unsubscribe?.();
  unsubscribe = null;
}
