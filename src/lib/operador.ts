import { crearSesionOperador } from "./web-api";
import { getDevModeConfig, isMockActive } from "./dev-mode";

/**
 * Perfil del operador en APPv2 (modelo tipo "perfiles de Netflix").
 *
 * Se elige una vez y queda guardado en el dispositivo; no vuelve a pedirse. El
 * cambio de perfil se hace desde Ajustes. No hay PIN: el servidor firma un token
 * con el nombre del perfil (para atribuir la revisión) y valida que siga activo.
 */

const STORAGE_KEY = "fica:operador";
const sessionKey = (): string => isMockActive() ? (getDevModeConfig().source === "snapshot" ? "fica:dev:snapshot:operador" : "fica:dev:operador") : STORAGE_KEY;

export interface OperadorSesion {
  id: string;
  nombre: string;
  color: string;
  token: string;
  expiraAt: number;
}

type OperadorListener = (sesion: OperadorSesion | null) => void;

const listeners = new Set<OperadorListener>();

function emit(): void {
  const sesion = load();
  listeners.forEach((listener) => listener(sesion));
}

function load(): OperadorSesion | null {
  try {
    const raw = localStorage.getItem(sessionKey());

    if (!raw) {
      return null;
    }

    const parsed = JSON.parse(raw) as OperadorSesion;

    if (!parsed?.token || typeof parsed.id !== "string") {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

function persist(sesion: OperadorSesion | null): void {
  try {
    if (sesion) {
      localStorage.setItem(sessionKey(), JSON.stringify(sesion));
    } else {
      localStorage.removeItem(sessionKey());
    }
  } catch {
    // almacenamiento no disponible; se ignora
  }
}

export function getOperadorSesion(): OperadorSesion | null {
  return load();
}

export function subscribeOperador(listener: OperadorListener): () => void {
  listeners.add(listener);
  listener(load());

  return () => {
    listeners.delete(listener);
  };
}

export function cerrarSesionOperador(): void {
  persist(null);
  emit();
}

export async function seleccionarOperador(
  operadorId: string,
): Promise<{ ok: boolean; error: string | null }> {
  const result = await crearSesionOperador(operadorId);

  if (!result.ok || !result.data) {
    return { ok: false, error: result.error ?? "No se pudo seleccionar el perfil." };
  }

  persist({
    id: operadorId,
    nombre: result.data.nombre,
    color: result.data.color ?? "#E8873A",
    token: result.data.token,
    expiraAt: result.data.expiraAt,
  });
  emit();

  return { ok: true, error: null };
}
