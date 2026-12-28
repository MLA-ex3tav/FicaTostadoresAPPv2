import { kvList, kvRemove, kvSet } from "./kv";
import { getNetworkState } from "./network";

/**
 * Cola de operaciones offline durable.
 *
 * Cada mutación (cambiar estado, crear/editar/eliminar solicitud o producto…)
 * que no se puede enviar por falta de conexión se guarda en el store durable
 * (SQLite vía Rust / localStorage en dev). Al reconectar se reenvía en orden.
 *
 * Cada operación puede fallar de dos formas:
 *  - **Reintentable** (sin red, 429, 5xx): se conserva y se reintenta en el
 *    próximo flush, conservando el orden.
 *  - **Rechazada** (4xx): reintentarla no ayuda, así que se aparta en
 *    `queue-rejected:` y se avisa al usuario. Sin esto una operación inválida
 *    dejaba la cola bloqueada para siempre.
 */

export interface QueuedOp {
  id: string;
  type: string;
  payload: unknown;
  createdAt: number;
  attempts?: number;
  lastError?: string;
  lastAttemptAt?: number;
}

export interface QueueOutcome {
  ok: boolean;
  /** false = no reintentar (error definitivo). */
  retry?: boolean;
  error?: string;
}

export interface RejectedOp {
  id: string;
  type: string;
  payload: unknown;
  error: string;
}

export interface FlushResult {
  sent: number;
  failed: number;
  /** Operaciones descartadas por error definitivo. */
  rejected: number;
}

type Executor = (payload: unknown) => Promise<boolean | QueueOutcome>;
type RejectedListener = (op: RejectedOp) => void;

const QUEUE_PREFIX = "queue:";
const REJECTED_PREFIX = "queue-rejected:";
/** Tras estos intentos con error reintentable se aparta para no bloquear. */
const MAX_ATTEMPTS = 10;

const executors = new Map<string, Executor>();
const listeners = new Set<(count: number) => void>();
const rejectedListeners = new Set<RejectedListener>();

function opKey(id: string): string {
  return QUEUE_PREFIX + id;
}

export async function pendingCount(): Promise<number> {
  try {
    return (await kvList(QUEUE_PREFIX)).length;
  } catch {
    return 0;
  }
}

export async function enqueueOp(type: string, payload: unknown): Promise<string> {
  const id = crypto.randomUUID();
  const op: QueuedOp = { id, type, payload, createdAt: Date.now() };
  await kvSet(opKey(id), JSON.stringify(op));
  void emitCount();
  return id;
}

export function registerExecutor(type: string, fn: Executor): void {
  executors.set(type, fn);
}

function emitCount(): void {
  void pendingCount().then((count) => {
    listeners.forEach((listener) => listener(count));
  });
}

export function onQueueCount(listener: (count: number) => void): () => void {
  listeners.add(listener);
  void pendingCount().then(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Avisa cuando una operación no se pudo enviar y quedó descartada. */
export function onQueueRejected(listener: RejectedListener): () => void {
  rejectedListeners.add(listener);
  return () => {
    rejectedListeners.delete(listener);
  };
}

function normalizeOutcome(value: boolean | QueueOutcome): QueueOutcome {
  if (typeof value === "boolean") {
    // Compatibilidad: `false` se considera reintentable.
    return value ? { ok: true } : { ok: false, retry: true };
  }
  return value;
}

async function rejectOp(op: QueuedOp, error: string): Promise<void> {
  try {
    // Primero se guarda el registro, luego se saca de la cola: si el almacén
    // falla a mitad, la operación no se pierde en silencio.
    await kvSet(
      REJECTED_PREFIX + op.id,
      JSON.stringify({ ...op, rejectedAt: Date.now(), lastError: error }),
    );
    await kvRemove(opKey(op.id));
  } catch {
    /* si el almacén falla, la operación se reintenta en el próximo flush */
  }
  rejectedListeners.forEach((listener) =>
    listener({ id: op.id, type: op.type, payload: op.payload, error }),
  );
}

async function persistAttempt(op: QueuedOp, error: string): Promise<void> {
  const updated: QueuedOp = {
    ...op,
    attempts: (op.attempts ?? 0) + 1,
    lastError: error,
    lastAttemptAt: Date.now(),
  };
  try {
    await kvSet(opKey(op.id), JSON.stringify(updated));
  } catch {
    /* sin almacén: se reintenta igual en memoria */
  }
}

let flushing = false;

/**
 * Clave de orden por documento: dos operaciones sobre la misma solicitud o el
 * mismo producto nunca se adelantan entre sí, pero un documento bloqueado no
 * detiene a los demás.
 */
function groupKey(op: QueuedOp): string {
  // La creación (`registrar_ot`) lleva el id dentro de su propio `payload`: sin
  // leerlo, una edición o un borrado podían adelantarse a la creación.
  const payload = (op.payload ?? {}) as { id?: unknown; payload?: { id?: unknown } };
  const valor = payload.id ?? payload.payload?.id;
  const id = typeof valor === "string" ? valor : "";
  if (!id) return `op:${op.id}`;
  const producto = op.type.endsWith("_producto");
  return `${producto ? "producto" : "solicitud"}:${id}`;
}

/**
 * Reenvía la cola pendiente. Las operaciones se envían en orden por documento:
 * si una falla de forma reintentable, se conserva y se reintenta en el próximo
 * flush, y las de ese mismo documento esperan, pero el resto continúa. Las
 * operaciones con error definitivo se apartan para no bloquear nunca la cola.
 * No hace nada si la red está offline.
 */
export async function flushQueue(): Promise<FlushResult> {
  if (flushing || getNetworkState() === "offline") {
    return { sent: 0, failed: 0, rejected: 0 };
  }

  flushing = true;
  let sent = 0;
  let failed = 0;
  let rejected = 0;

  try {
    const items = await kvList(QUEUE_PREFIX);
    const ops: QueuedOp[] = [];

    for (const [, value] of items) {
      try {
        ops.push(JSON.parse(value) as QueuedOp);
      } catch {
        /* entrada corrupta: se ignora */
      }
    }
    ops.sort((a, b) => a.createdAt - b.createdAt);

    const bloqueados = new Set<string>();

    for (const op of ops) {
      const grupo = groupKey(op);
      if (bloqueados.has(grupo)) continue;

      const executor = executors.get(op.type);
      if (!executor) {
        // Tipo desconocido (versión anterior de la app): se aparta para no
        // bloquear el resto de la cola.
        await rejectOp(op, "Operación desconocida en esta versión.");
        rejected += 1;
        continue;
      }

      try {
        const outcome = normalizeOutcome(await executor(op.payload));

        if (outcome.ok) {
          await kvRemove(opKey(op.id));
          sent += 1;
          continue;
        }

        const error = outcome.error?.trim() || "Error desconocido";
        const retry = outcome.retry !== false;
        const attempts = (op.attempts ?? 0) + 1;

        if (!retry) {
          await rejectOp(op, error);
          rejected += 1;
          continue;
        }

        if (attempts >= MAX_ATTEMPTS) {
          await rejectOp(op, `${error} (${attempts} intentos)`);
          rejected += 1;
          continue;
        }

        await persistAttempt(op, error);
        failed += 1;
        bloqueados.add(grupo);
      } catch (error) {
        await persistAttempt(
          op,
          error instanceof Error ? error.message : String(error),
        );
        failed += 1;
        bloqueados.add(grupo);
      }
    }
  } finally {
    flushing = false;
    void emitCount();
  }

  return { sent, failed, rejected };
}

/** Operaciones apartadas por error definitivo (para diagnóstico). */
export async function listRejectedOps(): Promise<RejectedOp[]> {
  try {
    const items = await kvList(REJECTED_PREFIX);
    const out: RejectedOp[] = [];
    for (const [, value] of items) {
      try {
        const parsed = JSON.parse(value) as QueuedOp & { lastError?: string };
        out.push({
          id: parsed.id,
          type: parsed.type,
          payload: parsed.payload,
          error: parsed.lastError ?? "Error desconocido",
        });
      } catch {
        /* entrada corrupta: se ignora */
      }
    }
    return out;
  } catch {
    return [];
  }
}

/** Borra el registro de operaciones rechazadas. */
export async function clearRejectedOps(): Promise<number> {
  try {
    const items = await kvList(REJECTED_PREFIX);
    for (const [key] of items) {
      await kvRemove(key);
    }
    return items.length;
  } catch {
    return 0;
  }
}
