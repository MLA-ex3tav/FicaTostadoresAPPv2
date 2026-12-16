import { describe, expect, it } from "vitest";
import { nombreArchivoCotizacion, nombreArchivoOt } from "../src/lib/pdf-naming";

describe("nombres de archivo de los PDF", () => {
  it("usa el folio de la cotización en mayúsculas", () => {
    expect(nombreArchivoCotizacion("CO 03240", "doc-1")).toBe("CO 03240.pdf");
  });

  it("cae al id cuando no hay folio", () => {
    expect(nombreArchivoCotizacion(null, "cot-123")).toBe("COT-123.pdf");
    expect(nombreArchivoCotizacion("", "")).toBe("SIN-NUMERO.pdf");
  });

  it("agrega el sufijo USD para no sobrescribir el PDF en CLP", () => {
    expect(nombreArchivoCotizacion("CO 03240", "doc-1", "USD")).toBe(
      "CO 03240-USD.pdf",
    );
  });

  it("arma el nombre de la OT desde el folio de OT", () => {
    expect(nombreArchivoOt("OT 01286", "CO 03240", "doc-1")).toBe("OT-01286.pdf");
    expect(nombreArchivoOt("OT-01286", "CO 03240", "doc-1")).toBe("OT-01286.pdf");
    expect(nombreArchivoOt(null, "CO 03240", "doc-1")).toBe("OT-CO03240.pdf");
  });

  it("agrega el sufijo USD a la OT", () => {
    expect(nombreArchivoOt("OT 01286", null, null, "USD")).toBe("OT-01286-USD.pdf");
  });
});
