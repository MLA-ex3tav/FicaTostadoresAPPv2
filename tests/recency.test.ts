import { describe, expect, it } from "vitest";
import { parseTimestampMs, sortNewestFirst } from "../src/lib/recency";
import { getOtDate, getSolicitudDate } from "../src/services/solicitudes";

describe("parseTimestampMs", () => {
  it("parsea strings ISO, números epoch, Date y Timestamps de Firestore", () => {
    const iso = "2026-11-25T15:30:00.000Z";
    const expected = Date.parse(iso);

    expect(parseTimestampMs(iso)).toBe(expected);
    expect(parseTimestampMs(expected)).toBe(expected);
    expect(parseTimestampMs(new Date(expected))).toBe(expected);
    expect(parseTimestampMs({ toMillis: () => expected })).toBe(expected);
    expect(parseTimestampMs({ toDate: () => new Date(expected) })).toBe(expected);
    expect(
      parseTimestampMs({ seconds: Math.floor(expected / 1000), nanoseconds: 0 }),
    ).toBe(expected);
    expect(
      parseTimestampMs({ _seconds: Math.floor(expected / 1000), _nanoseconds: 0 }),
    ).toBe(expected);
    expect(parseTimestampMs(null)).toBe(0);
    expect(parseTimestampMs("")).toBe(0);
  });
});

describe("sortNewestFirst", () => {
  it("pone los elementos más nuevos arriba y preserva el orden relativo sin fecha", () => {
    const items = [
      { id: "sin-fecha-1", createdAt: undefined },
      { id: "vieja", createdAt: "2026-01-01T10:00:00.000Z" },
      { id: "nueva", createdAt: "2026-11-25T10:00:00.000Z" },
      { id: "sin-fecha-2", createdAt: undefined },
    ];

    const sorted = sortNewestFirst(items, (item) => parseTimestampMs(item.createdAt));
    expect(sorted.map((item) => item.id)).toEqual([
      "nueva",
      "vieja",
      "sin-fecha-1",
      "sin-fecha-2",
    ]);
  });
});

describe("getSolicitudDate y getOtDate", () => {
  it("usa aprobadaAt en OTs cuando existe y cae a createdAt", () => {
    const cotizacion = {
      id: "CO 0001",
      createdAt: "2026-10-01T10:00:00.000Z",
    };
    const otAprobada = {
      id: "CO 0002",
      createdAt: "2026-09-01T10:00:00.000Z",
      aprobadaAt: "2026-11-25T12:00:00.000Z",
    };

    expect(getSolicitudDate(cotizacion)?.toISOString()).toBe("2026-10-01T10:00:00.000Z");
    expect(getOtDate(cotizacion)?.toISOString()).toBe("2026-10-01T10:00:00.000Z");
    expect(getOtDate(otAprobada)?.toISOString()).toBe("2026-11-25T12:00:00.000Z");
  });
});
