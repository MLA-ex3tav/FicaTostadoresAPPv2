import { APP_VERSION } from "../lib/config";
import { invoke } from "../lib/runtime";
import { getStableInstanceId } from "../lib/secure-store";
import { getOperadorSesion } from "../lib/operador";
import {
  getNetworkState,
  onNetworkChange,
  reportFailure,
  reportSuccess,
} from "../lib/network";
import {
  sendHeartbeat,
  type ApiResult,
  type HeartbeatResponse,
} from "../lib/web-api";
import { getPcMaster } from "./pc-master";

/**
 * Latido de presencia. Cada 2 min es suficiente: la web considera conectado
 * un equipo durante 3 min desde su último latido. Menos frecuencia = menos
 * comandos a Upstash Redis y menos peticiones a la API.
 */
const HEARTBEAT_INTERVAL_MS = 120_000;

type HeartbeatListener = (result: ApiResult<HeartbeatResponse>) => void;

let timer: number | null = null;
let unsubscribeNetwork: (() => void) | null = null;
let lastResult: ApiResult<HeartbeatResponse> | null = null;
let cachedHostname: string | null = null;
const listeners = new Set<HeartbeatListener>();

async function resolveHostname(): Promise<string | undefined> {
  if (cachedHostname !== null) {
    return cachedHostname || undefined;
  }

  try {
    cachedHostname = (await invoke<string>("get_hostname")).trim();
  } catch {
    cachedHostname = "";
  }

  return cachedHostname || undefined;
}

async function tick(): Promise<void> {
  if (getNetworkState() === "offline") {
    const offlineResult: ApiResult<HeartbeatResponse> = {
      ok: false,
      status: null,
      latencyMs: 0,
      data: null,
      error: "Sin conexión",
    };
    lastResult = offlineResult;
    listeners.forEach((listener) => listener(offlineResult));
    return;
  }

  const [instanceId, hostname, pcMaster] = await Promise.all([
    getStableInstanceId(),
    resolveHostname(),
    getPcMaster(),
  ]);

  const result = await sendHeartbeat({
    appId: "appv2",
    platform: "windows",
    operatorName: getOperadorSesion()?.nombre ?? null,
    version: APP_VERSION,
    instanceId,
    hostname,
    pcMaster,
  });

  if (result.ok) {
    reportSuccess();
  } else {
    reportFailure();
  }

  lastResult = result;
  listeners.forEach((listener) => listener(result));
}

export function onHeartbeatResult(listener: HeartbeatListener): () => void {
  listeners.add(listener);

  if (lastResult) {
    listener(lastResult);
  }

  return () => {
    listeners.delete(listener);
  };
}

/**
 * Envía un heartbeat inmediato y luego cada 60 s. Cuando la red vuelve
 * (transición a online) se envía uno al instante para acelerar la reconexión.
 */
export function startHeartbeat(): void {
  stopHeartbeat();
  void tick();
  timer = window.setInterval(() => {
    if (document.visibilityState === "hidden") return;
    void tick();
  }, HEARTBEAT_INTERVAL_MS);
  unsubscribeNetwork = onNetworkChange((networkState) => {
    if (networkState === "online" && document.visibilityState !== "hidden") {
      void tick();
    }
  });
}

/** Publica el estado de este equipo al instante (p. ej. al cambiar PC Master). */
export async function publishHeartbeatNow(): Promise<void> {
  await tick();
}

export function stopHeartbeat(): void {
  if (timer !== null) {
    window.clearInterval(timer);
    timer = null;
  }
  if (unsubscribeNetwork) {
    unsubscribeNetwork();
    unsubscribeNetwork = null;
  }
}
