import { describe, expect, it } from "vitest";
import { construirCambios } from "../src/services/actividad";
import type { SolicitudRemota } from "../src/lib/web-api";

const base = (extra: Record<string, unknown>): SolicitudRemota =>
  ({
    id: "doc-1",
    folio: "CO 00100",
    clientName: "Café Central",
    estado: "pendiente",
    createdAt: "2026-05-01T10:00:00.000Z",
    ...extra,
  }) as unknown as SolicitudRemota;

describe("actividad reciente con deshacer", () => {
  it("guarda el estado anterior para poder revertir", () => {
    const eventos = construirCambios(
      [base({})],
      [base({ estado: "aprobada_ot", folioOt: "OT 0042" })],
      "cotizaciones",
      1000,
    );

    const cambio = eventos.find((evento) => evento.campo === "estado");
    expect(cambio).toBeTruthy();
    expect(cambio?.revert).toEqual({ estado: "pendiente" });
  });

  it("guarda solo los campos editados con su valor anterior", () => {
    const eventos = construirCambios(
      [base({ clientName: "Café Central", clientPhone: "+56911111111" })],
      [base({ clientName: "Café del Parque", clientPhone: "+56911111111" })],
      "cotizaciones",
      1000,
    );

    const cambio = eventos.find((evento) => evento.campo === "edicion");
    expect(cambio?.revert?.campos).toEqual({ clientName: "Café Central" });
  });

  it("no ofrece deshacer al crear una solicitud", () => {
    const eventos = construirCambios(
      [],
      [base({})],
      "cotizaciones",
      1000,
    );

    expect(eventos).toHaveLength(1);
    expect(eventos[0].revert).toBeUndefined();
  });

  it("ofrece deshacer el monto con los valores previos de la cotización", () => {
    const eventos = construirCambios(
      [base({ total: 100000, moneda: "CLP", products: [{ name: "A", quantity: 1, unitPrice: 100000 }] })],
      [base({ total: 150000, moneda: "CLP", products: [{ name: "A", quantity: 1, unitPrice: 150000 }] })],
      "cotizaciones",
      1000,
    );

    const cambio = eventos.find((evento) => evento.campo === "monto");
    expect(cambio?.revert?.campos?.products).toEqual([
      { name: "A", quantity: 1, unitPrice: 100000 },
    ]);
  });

  it("al revertir una aprobación la actividad vuelve a cotización", () => {
    const eventos = construirCambios(
      [base({ estado: "aprobada_ot", enOT: true, folioOt: "OT 0042" })],
      [base({ estado: "pendiente", enOT: false, folioOt: "OT 0042" })],
      "cotizaciones",
      1000,
    );

    const cambio = eventos.find((evento) => evento.campo === "estado");
    expect(cambio).toMatchObject({
      titulo: "Cotización CO 00100",
      goto: "cotizaciones",
      antes: "Aprobada (OT)",
      despues: "Pendiente",
      revert: { estado: "aprobada_ot" },
    });
  });
});
