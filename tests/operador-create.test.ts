import { afterEach, describe, expect, it, vi } from "vitest";
import { crearOperador } from "../src/lib/web-api";

vi.mock("../src/lib/config", () => ({ getConfig: () => ({ webUrl: "https://profiles.test" }) }));
vi.mock("../src/lib/secret", () => ({ getEffectiveSecret: () => "test-only-secret" }));

afterEach(() => vi.unstubAllGlobals());

describe("creación de perfiles desde APPv2", () => {
  it("usa la autenticación de la app y devuelve el perfil creado", async () => {
    const operador = { id: "nuevo", nombre: "María José", color: "#10B981" };
    const request = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, operador }), { status: 201 }));
    vi.stubGlobal("fetch", request);
    const result = await crearOperador({ nombre: operador.nombre, color: operador.color });
    expect(result.ok).toBe(true);
    expect(result.data?.operador).toEqual(operador);
    expect(request).toHaveBeenCalledWith("https://profiles.test/api/electron/operadores", expect.objectContaining({
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer test-only-secret" },
      body: JSON.stringify({ nombre: operador.nombre, color: operador.color }),
      signal: expect.any(AbortSignal),
    }));
  });

  it("conserva el error del servidor para que el formulario permita corregirlo", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "El nombre es requerido (máx. 80 caracteres)." }), { status: 400 })));
    const result = await crearOperador({ nombre: "" });
    expect(result).toMatchObject({ ok: false, status: 400, data: null, error: "El nombre es requerido (máx. 80 caracteres)." });
  });

  it("devuelve un error recuperable si no hay conexión", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const result = await crearOperador({ nombre: "Camila" });
    expect(result).toMatchObject({ ok: false, status: null, data: null });
    expect(result.error).toContain("Sin respuesta");
  });
});
