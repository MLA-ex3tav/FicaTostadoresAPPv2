import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  toast: vi.fn((_o: any) => vi.fn()),
  enviar: vi.fn(async (_i: any) => {}),
  moneda: vi.fn(async (_i: any): Promise<string | null> => "CLP"),
  pdf: vi.fn(async (item: any, _moneda: string) => ({ pdf: { fileName: `${item.folio}.pdf`, blob: null } })),
  rechazar: vi.fn(async (_id: string) => ({ ok: true, error: null as string | null })),
  avanzar: vi.fn(async (_id: string, _estado: string) => ({ ok: true, error: null, queued: false })),
}));
vi.mock("../src/ui/toast", () => ({ showToast: m.toast }));
vi.mock("../src/lib/email", () => ({ enviarCorreo: m.enviar, getGmailEmail: async () => "fica@correo.cl" }));
vi.mock("../src/ui/pdf-currency", () => ({ choosePdfMoneda: m.moneda, documentoAdmiteUsd: async () => true }));
vi.mock("../src/services/cotizacion-pdf", () => ({ obtenerCotizacionPdf: m.pdf }));
vi.mock("../src/ui/nueva-cotizacion", () => ({ openNuevaCotizacion: vi.fn() }));
vi.mock("../src/ui/pdf-viewer", () => ({ openPdfViewer: vi.fn() }));
vi.mock("../src/services/solicitudes", () => ({ rechazarCotizacion: m.rechazar, avanzarEstadoSolicitud: m.avanzar }));

import { enviarCorreoAprobacion, enviarCorreosAprobacion } from "../src/ui/correo-aprobacion";
import { rechazarConDeshacer } from "../src/ui/deshacer";
import { mensajeErrorCarga, mensajeErrorCorreo } from "../src/lib/error-texto";
import { formatIsoDate, toIsoDate } from "../src/lib/document-date";

const item = (id: string, extra = {}): any => ({ id, folio: `CO ${id}`, clientName: `Cliente ${id}`, clientEmail: `${id}@correo.cl`, estado: "pendiente", ...extra });
const ultimo = () => m.toast.mock.calls.at(-1)![0];
const pulsar = (label: string) => ultimo().actions.find((a: any) => a.label === label).onClick();

beforeEach(() => vi.clearAllMocks());

describe("correo al aprobar", () => {
  it("nombra el documento sin .pdf en asunto y texto", async () => {
    await enviarCorreoAprobacion(item("1"));
    const correo = m.enviar.mock.calls[0][0];
    expect(correo.to).toBe("1@correo.cl");
    expect(correo.subject).toBe("Cotización aprobada CO 1 · Empresas Fica");
    expect(correo.body).not.toContain(".pdf");
    expect(ultimo().tone).toBe("success");
  });

  it("si falla queda fijo y «Reintentar» no vuelve a preguntar la moneda", async () => {
    m.enviar.mockRejectedValueOnce("Connection error: timed out");
    await enviarCorreoAprobacion(item("1"));
    expect(ultimo().durationMs).toBe(0);
    pulsar("Reintentar");
    await vi.waitFor(() => expect(m.enviar).toHaveBeenCalledTimes(2));
    expect(m.moneda).toHaveBeenCalledTimes(1);
  });

  it("no intenta enviar sin un correo válido", async () => {
    await enviarCorreoAprobacion(item("1", { clientEmail: "" }));
    expect(m.enviar).not.toHaveBeenCalled();
    expect(ultimo().title).toBe("Aprobada, sin enviar correo");
  });

  it("en grupo usa la moneda de cada una y reintenta solo las fallidas", async () => {
    m.enviar.mockResolvedValueOnce().mockRejectedValueOnce(new Error("x"));
    await enviarCorreosAprobacion([item("1", { moneda: "USD" }), item("2"), item("3", { clientEmail: "malo" })]);
    expect(m.pdf.mock.calls.map((c) => c[1])).toEqual(["USD", "CLP"]);
    expect(ultimo().title).toBe("1 de 2 correos no enviados");
    pulsar("Reintentar");
    await vi.waitFor(() => expect(m.enviar).toHaveBeenCalledTimes(3));
    expect(m.enviar.mock.calls[2][0].to).toBe("2@correo.cl");
  });
});

describe("rechazar con deshacer", () => {
  it("devuelve cada una a su estado y omite las que no se rechazaron", async () => {
    m.rechazar.mockResolvedValueOnce({ ok: true, error: null }).mockResolvedValueOnce({ ok: false, error: "No" });
    await rechazarConDeshacer([item("1", { estado: "en_revision" }), item("2")]);
    pulsar("Deshacer");
    expect(m.avanzar.mock.calls).toEqual([["1", "en_revision"]]);
  });
});

describe("textos y fechas", () => {
  it("traduce errores técnicos y conserva los que ya se entienden", () => {
    expect(mensajeErrorCarga("14 UNAVAILABLE: The service is currently unavailable.")).toContain("La web no está respondiendo");
    expect(mensajeErrorCarga("Sin conexión. Los datos se recargarán al reconectar.")).toContain("Sin conexión");
    expect(mensajeErrorCorreo("permanent error (535): Username and Password not accepted")).toContain("contraseña");
    expect(mensajeErrorCorreo("Correo remitente no configurado.")).toBe("Correo remitente no configurado.");
  });

  it("lee la fecha visible y la vuelve a mostrar igual", () => {
    expect(toIsoDate("05-12-2026")).toBe("2026-12-05");
    expect(formatIsoDate(toIsoDate("05-12-2026"))).toBe("05-12-2026");
    expect(toIsoDate("45-13-2026")).toBe("");
  });
});
