import { describe, it, expect, beforeEach } from "vitest";
import { getOperadorSesion } from "../src/lib/operador";

class MemStorage {
  private store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.has(key) ? (this.store.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
  clear(): void {
    this.store.clear();
  }
}

(globalThis as unknown as { localStorage: MemStorage }).localStorage = new MemStorage();

describe("perfil de operador (appv2)", () => {
  beforeEach(() => localStorage.clear());

  it("null sin perfil", () => {
    expect(getOperadorSesion()).toBeNull();
  });

  it("devuelve el perfil guardado (no expira)", () => {
    localStorage.setItem(
      "fica:operador",
      JSON.stringify({ id: "a", nombre: "A", color: "#fff", token: "t", expiraAt: 0 }),
    );
    expect(getOperadorSesion()?.nombre).toBe("A");
  });
});
