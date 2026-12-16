import { describe, expect, it } from "vitest";
import { classifyApiFailure, isDeleteAlreadyGone } from "../src/lib/queue-policy";

describe("política de reintentos de la cola offline", () => {
  it("reintenta cuando no hubo respuesta del servidor", () => {
    const outcome = classifyApiFailure(null, null);
    expect(outcome.ok).toBe(false);
    expect(outcome.retry).toBe(true);
    expect(outcome.error).toContain("Sin respuesta");
  });

  it("reintenta 429 y 5xx", () => {
    expect(classifyApiFailure(429, null).retry).toBe(true);
    expect(classifyApiFailure(500, null).retry).toBe(true);
    expect(classifyApiFailure(503, "Mantenimiento").retry).toBe(true);
  });

  it("no reintenta errores 4xx", () => {
    expect(classifyApiFailure(400, "Datos inválidos").retry).toBe(false);
    expect(classifyApiFailure(403, null).retry).toBe(false);
    expect(classifyApiFailure(409, "Folio ocupado").retry).toBe(false);
  });

  it("conserva el mensaje del servidor", () => {
    expect(classifyApiFailure(409, "El folio CO 03240 ya está en uso.").error).toBe(
      "El folio CO 03240 ya está en uso.",
    );
    expect(classifyApiFailure(418, null).error).toBe("Error HTTP 418.");
  });

  it("un 404 al eliminar cuenta como éxito", () => {
    expect(isDeleteAlreadyGone(404)).toBe(true);
    expect(isDeleteAlreadyGone(200)).toBe(false);
    expect(isDeleteAlreadyGone(null)).toBe(false);
  });
});
