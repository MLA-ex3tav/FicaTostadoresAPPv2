import { describe, expect, it } from "vitest";
import { porCobrarPorMoneda, totalOt } from "../src/lib/saldo-ot";

const usd = { moneda: "USD", products: [{ quantity: 1, unitPrice: 5000 }] };

describe("saldo por cobrar de las OT", () => {
  it("separa pesos y dólares", () => {
    expect(
      porCobrarPorMoneda([
        { total: 1_000_000, pagos: [{ monto: 400_000 }] },
        { total: 500_000 },
        { ...usd, pagos: [{ monto: 1000 }] },
      ]),
    ).toEqual({ CLP: 1_100_000, USD: 5050 });
  });

  it("corrige OT antiguas en dólares guardadas sin IVA", () => {
    const antigua = { ...usd, total: 5000, saldoPendiente: 4000, saldoAbonado: 1000 };
    expect(porCobrarPorMoneda([antigua]).USD).toBe(5050);
    expect(totalOt({ ...antigua, aplicaIva: false })).toBe(5000);
  });

  it("no confía en un saldo guardado vacío o en cero", () => {
    expect(porCobrarPorMoneda([{ total: 300, saldoPendiente: null }]).CLP).toBe(300);
    expect(porCobrarPorMoneda([{ total: 300, saldoPendiente: 0 }]).CLP).toBe(300);
  });

  it("un pago de más no descuenta el saldo de otras OT", () => {
    expect(
      porCobrarPorMoneda([{ total: 100, pagos: [{ monto: 500 }] }, { total: 300 }]).CLP,
    ).toBe(300);
  });
});
