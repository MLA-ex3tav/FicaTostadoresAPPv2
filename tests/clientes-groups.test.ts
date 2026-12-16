import { describe, expect, it } from "vitest";
import {
  buildClienteGroups,
  identityKeys,
  normalizePhoneKey,
} from "../src/lib/clientes-groups";

interface Item {
  id: string;
  clientName?: string;
  clientPhone?: string;
  clientEmail?: string;
  clientRut?: string;
}

describe("agrupación de clientes", () => {
  it("normaliza teléfonos chilenos con y sin código país", () => {
    const canonico = "56912345678";
    expect(normalizePhoneKey("+56 9 1234 5678")).toBe(canonico);
    expect(normalizePhoneKey("9 1234 5678")).toBe(canonico);
    expect(normalizePhoneKey("56912345678")).toBe(canonico);
    expect(normalizePhoneKey("(56) 9 1234 5678")).toBe(canonico);
    expect(normalizePhoneKey("+56 2 2345 6789")).toBe("56223456789");
    expect(normalizePhoneKey("")).toBe("");
  });

  it("usa RUT, teléfono y correo; el nombre solo si no hay contacto", () => {
    expect(
      identityKeys({
        id: "1",
        clientName: "Café Uno",
        clientPhone: "9 1234 5678",
        clientEmail: "Ventas@Cafe.cl",
        clientRut: "76.683.592-9",
      }),
    ).toEqual(["rut:766835929", "tel:56912345678", "email:ventas@cafe.cl"]);

    expect(identityKeys({ id: "2", clientName: "José Pérez" })).toEqual([
      "nom:jose perez",
    ]);
  });

  it("une el mismo cliente aunque cambie el formato del teléfono", () => {
    const items: Item[] = [
      { id: "a", clientName: "Ana", clientPhone: "+56 9 1111 2222" },
      { id: "b", clientName: "Ana", clientPhone: "9 1111 2222" },
    ];
    const { groups, keyById } = buildClienteGroups(items);
    expect(groups).toHaveLength(1);
    expect(groups[0].items).toHaveLength(2);
    expect(keyById.get("a")).toBe(keyById.get("b"));
  });

  it("une teléfono y correo del mismo documento con otro documento solo correo", () => {
    const items: Item[] = [
      { id: "a", clientName: "Ana", clientPhone: "9 1111 2222", clientEmail: "ana@x.cl" },
      { id: "b", clientName: "Ana", clientEmail: "ANA@x.cl" },
    ];
    const { groups } = buildClienteGroups(items);
    expect(groups).toHaveLength(1);
    expect(groups[0].identities).toContain("tel:56911112222");
    expect(groups[0].identities).toContain("email:ana@x.cl");
  });

  it("une un ticket sin contacto con el cliente que sí tiene contacto", () => {
    const items: Item[] = [
      { id: "cot", clientName: "Juan Pérez", clientPhone: "9 1111 2222" },
      { id: "sop", clientName: "JUAN PEREZ" },
    ];
    const { groups } = buildClienteGroups(items);
    expect(groups).toHaveLength(1);
    expect(groups[0].items.map((item) => item.id).sort()).toEqual(["cot", "sop"]);
  });

  it("no mezcla homónimos con contactos distintos", () => {
    const items: Item[] = [
      { id: "a", clientName: "Juan Pérez", clientEmail: "juan1@x.cl" },
      { id: "b", clientName: "Juan Pérez", clientEmail: "juan2@x.cl" },
    ];
    expect(buildClienteGroups(items).groups).toHaveLength(2);
  });

  it("agrupa por nombre cuando ninguno tiene contacto", () => {
    const items: Item[] = [
      { id: "a", clientName: "José Pérez" },
      { id: "b", clientName: "JOSE PEREZ" },
    ];
    expect(buildClienteGroups(items).groups).toHaveLength(1);
  });

  it("usa el RUT para unir documentos con distinto contacto", () => {
    const items: Item[] = [
      { id: "a", clientName: "Empresa", clientRut: "76.683.592-9", clientPhone: "9 1111 2222" },
      { id: "b", clientName: "Empresa", clientRut: "766835929", clientEmail: "empresa@x.cl" },
    ];
    expect(buildClienteGroups(items).groups).toHaveLength(1);
  });
});
