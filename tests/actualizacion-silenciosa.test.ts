import { beforeEach, describe, expect, it, vi } from "vitest";

const almacen = new Map<string, string>();
const llamadas: string[] = [];
const eventos = new Map<string, () => void>();
let visible = true;

vi.mock("../src/lib/kv", () => ({
  kvGet: async (clave: string) => almacen.get(clave) ?? null,
  kvSet: async (clave: string, valor: string) => void almacen.set(clave, valor),
}));
vi.mock("../src/lib/runtime", () => ({
  invoke: async (comando: string) => void llamadas.push(comando),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ isVisible: async () => visible }),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (nombre: string, accion: () => void) => void eventos.set(nombre, accion),
}));

const DIA = 24 * 60 * 60 * 1000;
let modal = false;
const install = vi.fn(async (_opciones?: unknown) => {});
const update = { version: "1.0.9", download: vi.fn(async () => {}), install } as never;

async function cargar() {
  return import("../src/services/actualizacion-silenciosa");
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  almacen.clear();
  eventos.clear();
  llamadas.length = 0;
  install.mockReset();
  visible = true;
  modal = false;
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("HTMLInputElement", class {});
  vi.stubGlobal("HTMLTextAreaElement", class {});
  vi.stubGlobal("document", {
    activeElement: null,
    body: { classList: { contains: () => modal } },
    querySelector: () => null,
  });
});

describe("actualización silenciosa", () => {
  it("con la ventana abierta descarga y espera", async () => {
    await (await cargar()).descargarEnSilencio(update);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(install).not.toHaveBeenCalled();
  });

  it("instala y vuelve a la bandeja cuando se cierra la ventana", async () => {
    await (await cargar()).descargarEnSilencio(update);
    visible = false;
    eventos.get("window-hidden")!();
    await vi.advanceTimersByTimeAsync(14_000);
    expect(install).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(install).toHaveBeenCalledExactlyOnceWith({ restartAfterInstall: true });
    expect(llamadas).toEqual(["set_update_ready", "prepare_silent_install"]);
  });

  it("no instala si la ventana se volvió a abrir o hay un modal", async () => {
    await (await cargar()).descargarEnSilencio(update);
    eventos.get("window-hidden")!();
    await vi.advanceTimersByTimeAsync(20_000);
    visible = false;
    modal = true;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(install).not.toHaveBeenCalled();
    modal = false;
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(install).toHaveBeenCalledTimes(1);
  });

  it("al salir instala sin volver a abrir la app", async () => {
    await (await cargar()).descargarEnSilencio(update);
    eventos.get("quit-and-install")!();
    await vi.advanceTimersByTimeAsync(0);
    expect(install).toHaveBeenCalledExactlyOnceWith({ restartAfterInstall: false });
  });

  it("si falla lo deja como estaba y puede reintentar", async () => {
    install.mockRejectedValueOnce(new Error("x"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    visible = false;
    await (await cargar()).descargarEnSilencio(update);
    await vi.advanceTimersByTimeAsync(16_000);
    expect(llamadas).toContain("cancel_silent_install");
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(install).toHaveBeenCalledTimes(2);
  });

  it("recuerda la versión pendiente y avisa a los 3 días", async () => {
    const { anotarPendiente, hayInstalacionPendiente } = await cargar();
    expect(await hayInstalacionPendiente("1.0.8")).toBe(false);
    expect(await anotarPendiente("1.0.9", 0)).toBe(false);
    expect(await anotarPendiente("1.0.9", 2 * DIA)).toBe(false);
    expect(await anotarPendiente("1.0.9", 3 * DIA)).toBe(true);
    expect(await hayInstalacionPendiente("1.0.8")).toBe(true);
    expect(await hayInstalacionPendiente("1.0.9")).toBe(false);
    expect(await anotarPendiente("1.0.10", 3 * DIA)).toBe(false);
  });
});
