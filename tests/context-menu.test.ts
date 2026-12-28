import { describe, expect, it, vi } from "vitest";

vi.mock("motion", () => ({ animate: vi.fn() }));

import { agruparMenu } from "../src/ui/context-menu";
import { documentContactItems } from "../src/ui/document-contact";

describe("agruparMenu", () => {
  it("separa solo los grupos con opciones", () => {
    const items = agruparMenu([], [{ label: "Ver" }], [], [{ label: "Eliminar" }], []);
    expect(items.map((item) => (item.separator ? "—" : item.label))).toEqual([
      "Ver",
      "—",
      "Eliminar",
    ]);
  });
});

describe("documentContactItems", () => {
  it("reúne los canales y sus envíos en un solo submenú", () => {
    const [contactar, ...resto] = documentContactItems(
      { id: "1", clientPhone: "+56 9 1111 2222", clientEmail: "a@b.cl" },
      "Asunto",
      { email: { label: "Enviar la OT por correo" } },
    );
    expect(resto).toEqual([]);
    expect(contactar.children?.map((item) => item.label)).toEqual([
      "Escribir por WhatsApp",
      "Escribir un correo",
      "Enviar la OT por correo",
    ]);
  });

  it("sin datos de contacto queda deshabilitado y dice por qué", () => {
    const [contactar] = documentContactItems({ id: "1" }, "Asunto");
    expect(contactar).toMatchObject({ disabled: true, detail: "Sin teléfono ni correo" });
    expect(contactar.children).toBeUndefined();
  });
});
