import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => new Map<string, string>());
vi.mock("../src/lib/kv", () => ({
  kvGet: async (key: string) => store.get(key) ?? null,
  kvSet: async (key: string, value: string) => {
    store.set(key, value);
  },
}));

import type { SolicitudRemota } from "../src/lib/web-api";

function cotizacion(extra: Record<string, unknown> = {}): SolicitudRemota {
  return {
    id: "CO 03240",
    clientName: "Juan Pérez",
    estado: "pendiente",
    folio: "CO 03240",
    createdAt: "2026-12-01T10:00:00.000Z",
    products: [
      { name: "Tostador T-200", quantity: 1 },
      { name: "Tamiz", quantity: 2 },
    ],
    ...extra,
  } as SolicitudRemota;
}

describe("actividad reciente: qué cambió (antes y después)", () => {
  beforeEach(() => {
    store.clear();
    vi.resetModules();
  });
  afterEach(() => vi.useRealTimers());

  it("describe la creación con su estado inicial", async () => {
    const { construirCambios } = await import("../src/services/actividad");
    const eventos = construirCambios([], [cotizacion()], "cotizaciones");

    expect(eventos).toHaveLength(1);
    const [evento] = eventos;
    expect(evento.campo).toBe("creacion");
    expect(evento.campoLabel).toBe("Estado");
    expect(evento.titulo).toBe("Cotización CO 03240");
    expect(evento.cliente).toBe("Juan Pérez");
    expect(evento.antes).toBeNull();
    expect(evento.despues).toBe("Pendiente");
    expect(evento.detalle).toBe("Productos: Tostador T-200 +1");
  });

  it("muestra el estado antes y después al aprobar y generar la OT", async () => {
    const { construirCambios } = await import("../src/services/actividad");
    const previo = cotizacion({ estado: "pendiente" });
    const actual = cotizacion({
      estado: "aprobada_ot",
      enOT: true,
      folioOt: "OT 0042",
      estadoActualizadoAt: "2026-12-05T12:00:00.000Z",
    });

    const [evento] = construirCambios([previo], [actual], "cotizaciones");

    expect(evento.campo).toBe("estado");
    expect(evento.titulo).toBe("OT 0042");
    expect(evento.antes).toBe("Pendiente");
    expect(evento.despues).toBe("Aprobada (OT)");
    expect(evento.detalle).toBe("Se generó la OT 0042");
    expect(evento.tono).toBe("success");
  });

  it("muestra la fecha de entrega anterior y la nueva", async () => {
    const { construirCambios } = await import("../src/services/actividad");
    const previo = cotizacion({ estado: "en_produccion", enOT: true, fechaEntrega: "2026-12-12" });
    const actual = cotizacion({ estado: "en_produccion", enOT: true, fechaEntrega: "2026-12-20" });

    const [evento] = construirCambios([previo], [actual], "cotizaciones");

    expect(evento.campo).toBe("entrega");
    expect(evento.antes).not.toBe("Sin fecha");
    expect(evento.despues).not.toBe("Sin fecha");
    expect(evento.antes).not.toBe(evento.despues);
    expect(evento.antes).toContain("12");
    expect(evento.despues).toContain("20");
  });

  it("resume qué campos se editaron cuando no hay antes/después simple", async () => {
    const { construirCambios } = await import("../src/services/actividad");
    const previo = cotizacion({ estado: "pendiente" });
    const actual = cotizacion({
      estado: "pendiente",
      products: [{ name: "Tostador T-500", quantity: 1 }],
    });

    const [evento] = construirCambios([previo], [actual], "cotizaciones");

    expect(evento.campo).toBe("edicion");
    expect(evento.despues).toBe("Datos actualizados");
    expect(evento.detalle).toBe("Cambió: productos");
  });

  it("distingue una solicitud de modificación de su resolución", async () => {
    const { construirCambios } = await import("../src/services/actividad");
    const previo = cotizacion({ estado: "en_produccion", enOT: true });
    const actual = cotizacion({
      estado: "en_produccion",
      enOT: true,
      necesitaModificacion: true,
      motivoModificacion: "Cambiar color",
    });

    const [evento] = construirCambios([previo], [actual], "cotizaciones");

    expect(evento.campo).toBe("modificacion");
    expect(evento.antes).toBe("Sin observaciones");
    expect(evento.despues).toBe("Requiere cambios");
    expect(evento.detalle).toBe("Cambiar color");
    expect(evento.tono).toBe("warning");
  });

  it("clasifica las mantenciones y los tickets de soporte", async () => {
    const { construirCambios } = await import("../src/services/actividad");
    const mantencion = cotizacion({
      id: "CO 00100",
      folio: "CO 00100",
      esMantenimiento: true,
      estado: "abierta",
    });

    const [evento] = construirCambios([], [mantencion], "cotizaciones");

    expect(evento.tipo).toBe("mantencion");
    expect(evento.titulo).toBe("Mantención CO 00100");
    expect(evento.goto).toBe("soporte");
  });

  it("registra el borrado explícito", async () => {
    const { construirEliminacion } = await import("../src/services/actividad");
    const evento = construirEliminacion(cotizacion({ estado: "rechazada" }), "cotizaciones");

    expect(evento.campo).toBe("eliminacion");
    expect(evento.antes).toBe("Rechazada");
    expect(evento.despues).toBe("Eliminada");
    expect(evento.tono).toBe("danger");
  });

  it("no genera eventos si no hubo cambios", async () => {
    const { construirCambios } = await import("../src/services/actividad");
    const previo = cotizacion();
    const actual = { ...previo };

    expect(construirCambios([previo], [actual], "cotizaciones")).toEqual([]);
  });

  it("colorea aprobada, pendiente y rechazada con tonos distintos", async () => {
    const { tonoEstadoPorEtiqueta } = await import("../src/services/actividad");

    expect(tonoEstadoPorEtiqueta("Aprobada (OT)")).toBe("success");
    expect(tonoEstadoPorEtiqueta("Aprobada")).toBe("success");
    expect(tonoEstadoPorEtiqueta("Pendiente")).toBe("warning");
    expect(tonoEstadoPorEtiqueta("Rechazada")).toBe("danger");
  });

  it("persiste el registro y lo recupera al recargar", async () => {
    vi.useFakeTimers();
    const modulo = await import("../src/services/actividad");
    modulo.registrarCambios([], [cotizacion()], { origen: "cotizaciones", ahora: 1000 });
    await vi.advanceTimersByTimeAsync(500);

    expect(store.has("actividad:cambios")).toBe(true);

    vi.resetModules();
    const recargado = await import("../src/services/actividad");
    await recargado.cargarActividad();

    const eventos = recargado.getActividadReciente();
    expect(eventos).toHaveLength(1);
    expect(eventos[0].campo).toBe("creacion");
  });

  it("no duplica el mismo cambio registrado dos veces", async () => {
    const modulo = await import("../src/services/actividad");
    const previo = cotizacion({ estado: "pendiente" });
    const actual = cotizacion({ estado: "aprobada_ot", enOT: true, folioOt: "OT 0042" });

    modulo.registrarCambios([previo], [actual], { origen: "cotizaciones", ahora: 5000 });
    modulo.registrarCambios([previo], [actual], { origen: "cotizaciones", ahora: 5000 });

    expect(modulo.getActividadReciente()).toHaveLength(1);
  });
});
