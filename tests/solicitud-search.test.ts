import { describe, expect, it } from "vitest";
import { coincideBusquedaSolicitud } from "../src/lib/solicitud-search";
import type { SolicitudRemota } from "../src/lib/web-api";

const base = {
  id: "abc",
  clientName: "María Pérez",
  clientPhone: "+56 9 1111 2222",
  clientEmail: "maria@correo.cl",
  clientRut: "12.345.678-9",
  folio: "CO 03240",
  folioOt: "OT 1286",
  message: "Requiere despacho",
  products: [{ name: "Tostador F-500", variacionName: "5 kg" }],
} as unknown as SolicitudRemota;

describe("coincideBusquedaSolicitud", () => {
  it("encuentra por nombre, folio, contacto y producto", () => {
    expect(coincideBusquedaSolicitud(base, "maría")).toBe(true);
    expect(coincideBusquedaSolicitud(base, "3240")).toBe(true);
    expect(coincideBusquedaSolicitud(base, "1111")).toBe(true);
    expect(coincideBusquedaSolicitud(base, "f-500")).toBe(true);
    expect(coincideBusquedaSolicitud(base, "1286")).toBe(true);
  });

  it("ignora tildes y mayúsculas", () => {
    expect(coincideBusquedaSolicitud(base, "MARIA")).toBe(true);
    expect(coincideBusquedaSolicitud(base, "despacho")).toBe(true);
  });

  it("devuelve true con término vacío y false sin coincidencias", () => {
    expect(coincideBusquedaSolicitud(base, "   ")).toBe(true);
    expect(coincideBusquedaSolicitud(base, "inexistente")).toBe(false);
  });
});
