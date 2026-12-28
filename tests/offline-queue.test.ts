import { describe, it, expect, beforeEach, beforeAll } from "vitest";
import {
  enqueueOp,
  registerExecutor,
  flushQueue,
  pendingCount,
  listRejectedOps,
  clearRejectedOps,
} from "../src/lib/offline-queue";

class MemoryStorage implements Storage {
  private store = new Map<string, string>();

  get length(): number {
    return this.store.size;
  }

  clear(): void {
    this.store.clear();
  }

  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }
}

describe("Offline durable queue", () => {
  beforeAll(() => {
    if (!globalThis.localStorage) {
      globalThis.localStorage = new MemoryStorage();
    }
  });

  beforeEach(() => {
    globalThis.localStorage.clear();
  });

  const tick = (): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, 2));

  it("enqueues operations and increases pending count", async () => {
    const id = await enqueueOp("test_op", { foo: "bar" });
    expect(typeof id).toBe("string");

    const count = await pendingCount();
    expect(count).toBeGreaterThanOrEqual(1);
  });

  it("executes registered handlers and flushes operations when successful", async () => {
    let executedPayload: unknown = null;

    registerExecutor("sync_state", async (payload) => {
      executedPayload = payload;
      return true;
    });

    await enqueueOp("sync_state", { estado: "aprobada_ot" });
    const result = await flushQueue();

    expect(result.sent).toBeGreaterThanOrEqual(1);
    expect(executedPayload).toEqual({ estado: "aprobada_ot" });
  });

  it("reintenta un error transitorio sin perder la operación", async () => {
    let calls = 0;
    registerExecutor("falla_temporal", async () => {
      calls += 1;
      return { ok: false, retry: true, error: "503" };
    });

    await enqueueOp("falla_temporal", { a: 1 });

    const first = await flushQueue();
    expect(first.sent).toBe(0);
    expect(first.failed).toBe(1);
    expect(first.rejected).toBe(0);
    expect(await pendingCount()).toBe(1);

    await flushQueue();
    expect(calls).toBe(2);
    expect(await pendingCount()).toBe(1);
  });

  it("aparta una operación con error definitivo y sigue con las demás", async () => {
    const enviadas: string[] = [];
    await clearRejectedOps();

    registerExecutor("falla_definitivo", async () => ({
      ok: false,
      retry: false,
      error: "400 Datos inválidos",
    }));
    registerExecutor("sigue_ok", async (payload) => {
      enviadas.push((payload as { valor: string }).valor);
      return true;
    });

    await enqueueOp("falla_definitivo", {});
    await tick();
    await enqueueOp("sigue_ok", { valor: "b" });

    const result = await flushQueue();

    expect(result.rejected).toBe(1);
    expect(result.failed).toBe(0);
    expect(result.sent).toBe(1);
    expect(enviadas).toEqual(["b"]);
    expect(await pendingCount()).toBe(0);

    const rechazadas = await listRejectedOps();
    expect(rechazadas.some((op) => op.error.includes("Datos inválidos"))).toBe(true);
  });

  it("un fallo transitorio no bloquea las operaciones de otros documentos", async () => {
    registerExecutor("doc_op", async (payload) => {
      const { id } = payload as { id: string };
      if (id === "A") return { ok: false, retry: true, error: "503" };
      return true;
    });

    await enqueueOp("doc_op", { id: "A" });
    await tick();
    await enqueueOp("doc_op", { id: "A" });
    await tick();
    await enqueueOp("doc_op", { id: "B" });

    const result = await flushQueue();

    expect(result.failed).toBe(1);
    expect(result.sent).toBe(1);
    // Las dos operaciones de A siguen pendientes y en orden.
    expect(await pendingCount()).toBe(2);
  });

  it("aparta una operación de tipo desconocido para no bloquear la cola", async () => {
    await clearRejectedOps();
    await enqueueOp("tipo_inexistente", { x: 1 });

    const result = await flushQueue();

    expect(result.rejected).toBe(1);
    expect(await pendingCount()).toBe(0);
  });

  it("si falla la creación, los cambios de esa cotización esperan", async () => {
    const enviados: string[] = [];
    let servidorCaido = true;
    registerExecutor("registrar_ot", async () => {
      enviados.push("crear");
      return servidorCaido ? { ok: false, retry: true, error: "HTTP 500" } : { ok: true };
    });
    registerExecutor("delete_solicitud", async () => {
      enviados.push("borrar");
      return { ok: true };
    });

    await enqueueOp("registrar_ot", { payload: { id: "COT-A1B2C3D4E5" } });
    await tick();
    await enqueueOp("delete_solicitud", { id: "COT-A1B2C3D4E5" });

    await flushQueue();
    expect(enviados).toEqual(["crear"]);

    servidorCaido = false;
    await flushQueue();
    expect(enviados).toEqual(["crear", "crear", "borrar"]);
  });
});
