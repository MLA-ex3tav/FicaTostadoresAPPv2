import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
  vi.stubGlobal("window", { location: { origin: "http://localhost" } });
});
afterEach(() => vi.unstubAllGlobals());

describe("perfiles del backend DEV", () => {
  it("permite crear, recuperar y seleccionar un perfil local", async () => {
    const { handleDevRequest } = await import("../src/lib/dev-backend");
    const created = await handleDevRequest("/api/electron/operadores", {
      method: "POST", body: JSON.stringify({ nombre: "Ana Demo", color: "#10B981" }),
    });
    expect(created.status).toBe(201);
    const { operador } = await created.json();
    const list = await (await handleDevRequest("/api/electron/operadores")).json();
    expect(list.operadores).toContainEqual(operador);
    const session = await (await handleDevRequest("/api/electron/operadores/session", {
      method: "POST", body: JSON.stringify({ operadorId: operador.id }),
    })).json();
    expect(session).toMatchObject({ nombre: "Ana Demo", color: "#10B981" });
    expect(session.token).toMatch(/^dev-only:/);
  });

  it("migra perfiles sin reemplazar los datos de prueba existentes", async () => {
    localStorage.setItem("fica:dev:store", JSON.stringify({
      solicitudes: { propia: { id: "propia" } }, productos: {},
    }));
    const { getDevStoreStats } = await import("../src/lib/dev-backend");
    expect(getDevStoreStats()).toMatchObject({ operadores: 3, solicitudes: 1, productos: 0 });
  });

  it("rechaza perfiles inexistentes y nombres vacíos", async () => {
    const { handleDevRequest } = await import("../src/lib/dev-backend");
    expect((await handleDevRequest("/api/electron/operadores/session", {
      method: "POST", body: JSON.stringify({ operadorId: "inexistente" }),
    })).status).toBe(404);
    expect((await handleDevRequest("/api/electron/operadores", {
      method: "POST", body: JSON.stringify({ nombre: "  " }),
    })).status).toBe(400);
  });

  it("guardar el precio USD no borra el precio CLP", async () => {
    const { handleDevRequest, getDevProductos } = await import("../src/lib/dev-backend");
    await handleDevRequest("/api/electron/productos", {
      method: "POST",
      body: JSON.stringify({
        id: "USD-TEST",
        name: "Producto USD",
        listPrice: 18500000,
        price: 18500000,
        precio: 18500000,
      }),
    });

    await handleDevRequest("/api/electron/productos/USD-TEST/precio", {
      method: "PATCH",
      body: JSON.stringify({ priceUsd: 18500 }),
    });

    const product = getDevProductos().find((entry) => entry.id === "USD-TEST");
    expect(product?.listPrice).toBe(18500000);
    expect(product?.price).toBe(18500000);
    expect(product?.precio).toBe(18500000);
    expect(product?.priceUsd).toBe(18500);
  });

  it("repara productos dev que quedaron con CLP 0 y USD cargado", async () => {
    localStorage.setItem("fica:dev:store", JSON.stringify({
      productos: {
        "IND-120": {
          id: "IND-120",
          name: "Tostador industrial 120",
          listPrice: 0,
          price: 0,
          precio: 0,
          priceUsd: 18500,
        },
      },
    }));

    const { getDevProductos } = await import("../src/lib/dev-backend");
    const product = getDevProductos().find((entry) => entry.id === "IND-120");
    expect(product?.listPrice).toBe(18500000);
    expect(product?.priceUsd).toBe(18500);
  });

  it("mantiene separadas las sesiones real y simulada", async () => {
    const { setDevModeConfig } = await import("../src/lib/dev-mode");
    const { getOperadorSesion, cerrarSesionOperador } = await import("../src/lib/operador");
    localStorage.setItem("fica:operador", JSON.stringify({ id: "real", token: "real" }));
    localStorage.setItem("fica:dev:operador", JSON.stringify({ id: "demo", token: "demo" }));
    setDevModeConfig({ enabled: true });
    expect(getOperadorSesion()?.id).toBe("demo");
    cerrarSesionOperador();
    expect(getOperadorSesion()).toBeNull();
    setDevModeConfig({ enabled: false });
    expect(getOperadorSesion()?.id).toBe("real");
  });

  it("devuelve las solicitudes y productos nuevos arriba", async () => {
    const { handleDevRequest, getDevProductos } = await import("../src/lib/dev-backend");

    await handleDevRequest("/api/electron/solicitudes", {
      method: "POST",
      body: JSON.stringify({
        id: "COT-ANTIGUA",
        clientName: "Cliente Antiguo",
        createdAt: "2026-01-01T10:00:00.000Z",
        estado: "pendiente",
      }),
    });
    await handleDevRequest("/api/electron/solicitudes", {
      method: "POST",
      body: JSON.stringify({
        id: "COT-NUEVA",
        clientName: "Cliente Nuevo",
        createdAt: "2026-12-01T10:00:00.000Z",
        estado: "pendiente",
      }),
    });

    const res = await (await handleDevRequest("/api/electron/solicitudes?tipo=cotizaciones")).json();
    const ids = (res.solicitudes as { id: string }[]).map((s) => s.id);
    expect(ids.indexOf("COT-NUEVA")).toBeLessThan(ids.indexOf("COT-ANTIGUA"));

    await handleDevRequest("/api/electron/productos", {
      method: "POST",
      body: JSON.stringify({
        id: "PROD-VIEJO",
        name: "Producto Viejo",
        createdAt: "2026-01-01T10:00:00.000Z",
      }),
    });
    await handleDevRequest("/api/electron/productos", {
      method: "POST",
      body: JSON.stringify({
        id: "PROD-NUEVO",
        name: "Producto Nuevo",
        createdAt: "2026-12-01T10:00:00.000Z",
      }),
    });

    const prodIds = getDevProductos().map((p) => String(p.id));
    expect(prodIds.indexOf("PROD-NUEVO")).toBeLessThan(prodIds.indexOf("PROD-VIEJO"));
  });

  it("actualiza el folio CO y OT al editar por PATCH en modo dev", async () => {    const { handleDevRequest } = await import("../src/lib/dev-backend");

    await handleDevRequest("/api/electron/solicitudes", {
      method: "POST",
      body: JSON.stringify({
        id: "COT-A",
        numeroCotizacion: "03240",
        clientName: "Cliente A",
        estado: "pendiente",
      }),
    });
    await handleDevRequest("/api/electron/solicitudes", {
      method: "POST",
      body: JSON.stringify({
        id: "COT-B",
        numeroCotizacion: "03241",
        clientName: "Cliente B",
        estado: "pendiente",
      }),
    });

    const patchOcupado = await handleDevRequest("/api/electron/solicitudes/COT-A", {
      method: "PATCH",
      body: JSON.stringify({ numeroCotizacion: "03241" }),
    });
    expect(patchOcupado.status).toBe(409);
    expect((await patchOcupado.json()).error).toContain("Cliente B");

    const listOcupado = await (
      await handleDevRequest("/api/electron/solicitudes?tipo=cotizaciones")
    ).json();
    const foliosOcupado = new Map(
      (listOcupado.solicitudes as Array<{ id: string; folio?: string }>).map((s) => [s.id, s.folio]),
    );
    expect(foliosOcupado.get("COT-A")).toBe("CO 03240");
    expect(foliosOcupado.get("COT-B")).toBe("CO 03241");

    const patchLibre = await handleDevRequest("/api/electron/solicitudes/COT-A", {
      method: "PATCH",
      body: JSON.stringify({ numeroCotizacion: "03242" }),
    });
    expect(patchLibre.status).toBe(200);
    expect((await patchLibre.json()).folio).toBe("CO 03242");

    const listRes = await (
      await handleDevRequest("/api/electron/solicitudes?tipo=cotizaciones")
    ).json();
    const byId = new Map(
      (listRes.solicitudes as Array<{ id: string; folio?: string }>).map((s) => [s.id, s]),
    );
    expect(byId.get("COT-A")?.folio).toBe("CO 03242");
    expect(byId.get("COT-B")?.folio).toBe("CO 03241");

    const patchOtRes = await handleDevRequest("/api/electron/solicitudes/COT-A", {
      method: "PATCH",
      body: JSON.stringify({ numeroOtManual: "OT 1290" }),
    });
    expect(patchOtRes.status).toBe(200);
    const patchOtBody = await patchOtRes.json();
    expect(patchOtBody.folioOt).toBe("OT 1290");
  });

  it("una OT creada directamente no gasta número de cotización", async () => {
    const { handleDevRequest } = await import("../src/lib/dev-backend");
    const siguiente = async () =>
      (await (await handleDevRequest("/api/electron/folios")).json()).cotizacion.next;
    const antes = await siguiente();

    const ot = await (
      await handleDevRequest("/api/electron/solicitudes", {
        method: "POST",
        body: JSON.stringify({ id: "COT-OT", clientName: "Ana", estado: "aprobada_ot", enOT: true, sinCotizacion: true }),
      })
    ).json();

    expect(ot.folioOt).toMatch(/^OT /);
    expect(ot.folio).toBe(ot.folioOt);
    expect(await siguiente()).toBe(antes);
  });

  it("cubre los endpoints que usa la app en DEV (paridad con la API)", async () => {
    const { handleDevRequest } = await import("../src/lib/dev-backend");

    const ping = await handleDevRequest("/api/electron/ping");
    expect(ping.ok).toBe(true);

    const site = await (await handleDevRequest("/api/electron/site-mode")).json();
    expect(site.mode).toBe("live");

    const cambiar = await (
      await handleDevRequest("/api/electron/site-mode", {
        method: "PUT",
        body: JSON.stringify({ mode: "construction" }),
      })
    ).json();
    expect(cambiar.mode).toBe("construction");
    const volver = await (
      await handleDevRequest("/api/electron/site-mode", {
        method: "PUT",
        body: JSON.stringify({ mode: "live" }),
      })
    ).json();
    expect(volver.mode).toBe("live");

    const fcm = await (await handleDevRequest("/api/electron/fcm-devices")).json();
    expect(Array.isArray(fcm.devices)).toBe(true);

    const limpieza = await (
      await handleDevRequest("/api/electron/solicitudes/cleanup-duplicados?apply=false", {
        method: "POST",
      })
    ).json();
    expect(limpieza).toMatchObject({ ok: true, deletedCount: 0 });

    const alias = await (
      await handleDevRequest("/api/electron/devices/dev-pc-master/alias", {
        method: "PATCH",
        body: JSON.stringify({ alias: "PC Taller" }),
      })
    ).json();
    expect(alias.device.alias).toBe("PC Taller");

    const equipos = await (await handleDevRequest("/api/electron/devices")).json();
    const master = (equipos.devices as Array<{ instanceId: string; alias: string | null }>).find(
      (device) => device.instanceId === "dev-pc-master",
    );
    expect(master?.alias).toBe("PC Taller");
  });
});
