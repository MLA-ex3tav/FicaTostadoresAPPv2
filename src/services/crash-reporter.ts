import { APP_VERSION, getConfig } from "../lib/config";
import { isMockActive } from "../lib/dev-mode";
import { getEffectiveSecret } from "../lib/secret";

const MAX_REPORTS_PER_SESSION = 8;
const DEDUPE_WINDOW_MS = 60_000;

let sentCount = 0;
const recentKeys = new Map<string, number>();

export interface ReportErrorInput {
  source: string;
  error: unknown;
  fatal?: boolean;
}

export function extractErrorDetails(error: unknown): {
  name: string;
  message: string;
  stack: string | null;
} {
  if (error instanceof Error) {
    return {
      name: error.name || "Error",
      message: error.message || "Error sin mensaje",
      stack: error.stack ? error.stack.slice(0, 1800) : null,
    };
  }
  const text = typeof error === "string" ? error : String(error ?? "Error desconocido");
  return {
    name: "Error",
    message: text.slice(0, 500),
    stack: null,
  };
}

export function resetCrashReporterForTests(): void {
  sentCount = 0;
  recentKeys.clear();
}

/**
 * Envía un reporte liviano de fallo a la web (/api/electron/client-errors).
 * Deduplica por sesión y nunca lanza excepciones.
 */
export function reportClientError(input: ReportErrorInput): void {
  try {
    if (isMockActive()) return;
    if (sentCount >= MAX_REPORTS_PER_SESSION) return;

    const { webUrl } = getConfig();
    const appSecret = getEffectiveSecret();
    if (!webUrl || !appSecret) return;

    const { name, message, stack } = extractErrorDetails(input.error);
    if (!message.trim()) return;

    const now = Date.now();
    const dedupeKey = `${input.source}|${name}|${message.slice(0, 160)}`;
    const prev = recentKeys.get(dedupeKey);
    if (prev && now - prev < DEDUPE_WINDOW_MS) return;

    recentKeys.set(dedupeKey, now);
    sentCount += 1;

    const route =
      typeof window !== "undefined"
        ? `${window.location.pathname}${window.location.hash}`.slice(0, 160)
        : null;

    void fetch(`${webUrl.replace(/\/$/, "")}/api/electron/client-errors`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${appSecret}`,
      },
      body: JSON.stringify({
        app: "appv2",
        version: APP_VERSION,
        platform: typeof navigator !== "undefined" ? navigator.platform || "windows" : "windows",
        route,
        source: input.source,
        name,
        message,
        stack,
        fatal: Boolean(input.fatal),
      }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Nunca romper el manejador de errores.
  }
}
