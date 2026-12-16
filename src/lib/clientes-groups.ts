import { cleanRut, validateRut } from "./rut-format";

export interface ClienteIdentitySource {
  id: string;
  clientName?: unknown;
  clientPhone?: unknown;
  clientEmail?: unknown;
  clientRut?: unknown;
}

export interface ClienteGroup<T> {
  /** Clave estable del grupo (la identidad de mayor prioridad). */
  key: string;
  /** Todas las identidades que forman el grupo. */
  identities: string[];
  items: T[];
}

/** Normaliza un teléfono chileno a 56 + 9 dígitos cuando sea posible. */
export function normalizePhoneKey(value: unknown): string {
  let digits = String(value ?? "").replace(/\D/g, "");

  if (!digits) return "";
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0") && digits.length > 9) digits = digits.replace(/^0+/, "");

  const last9 = digits.slice(-9);

  if (digits.startsWith("56") || digits.length <= 9) {
    return `56${last9}`;
  }

  return digits;
}

export function normalizeEmailKey(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/^mailto:/, "");
}

export function normalizeNameKey(value: unknown): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeRutKey(value: unknown): string {
  const rut = cleanRut(value);
  return rut && validateRut(rut) ? rut : "";
}

/** Identidades de un documento: RUT, teléfono y correo; nombre solo sin contacto. */
export function identityKeys(item: ClienteIdentitySource): string[] {
  if (!item || typeof item !== "object") return [];

  const keys: string[] = [];
  const rut = normalizeRutKey(item.clientRut);
  const phone = normalizePhoneKey(item.clientPhone);
  const email = normalizeEmailKey(item.clientEmail);

  if (rut) keys.push(`rut:${rut}`);
  if (phone) keys.push(`tel:${phone}`);
  if (email) keys.push(`email:${email}`);

  if (keys.length === 0) {
    const name = normalizeNameKey(item.clientName);
    if (name) keys.push(`nom:${name}`);
  }

  return Array.from(new Set(keys));
}

function identityPriority(key: string): number {
  if (key.startsWith("rut:")) return 0;
  if (key.startsWith("tel:")) return 1;
  if (key.startsWith("email:")) return 2;
  return 3;
}

/**
 * Agrupa documentos en clientes. Dentro de un mismo documento se unen RUT,
 * teléfono y correo; entre documentos se unen por cualquier identidad compartida.
 * Un documento sin contacto se enlaza por nombre al cliente que sí tiene
 * contacto, para que sus tickets/historial no queden separados.
 */
export function buildClienteGroups<T extends ClienteIdentitySource>(
  items: T[],
): { groups: ClienteGroup<T>[]; keyById: Map<string, string> } {
  const parent = new Map<string, string>();

  const find = (key: string): string => {
    let root = parent.get(key) ?? key;
    if (!parent.has(key)) parent.set(key, key);
    if (root !== key) {
      root = find(root);
      parent.set(key, root);
    }
    return root;
  };

  const union = (a: string, b: string): void => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent.set(rootB, rootA);
  };

  const keysById = new Map<string, string[]>();
  const nameToContact = new Map<string, string>();
  const nameOnlyKeys = new Map<string, string>();

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const id = typeof item.id === "string" ? item.id : "";
    if (!id) continue;

    const keys = identityKeys(item);
    keysById.set(id, keys);
    if (keys.length === 0) continue;

    const name = normalizeNameKey(item.clientName);
    const onlyName = keys.length === 1 && keys[0].startsWith("nom:");

    if (name && onlyName) {
      nameOnlyKeys.set(name, keys[0]);
    } else if (name) {
      const contactKey = keys.find((key) => !key.startsWith("nom:"));
      if (contactKey && !nameToContact.has(name)) {
        nameToContact.set(name, contactKey);
      }
    }

    find(keys[0]);
    for (let index = 1; index < keys.length; index += 1) {
      union(keys[0], keys[index]);
    }
  }

  for (const [name, nameKey] of nameOnlyKeys) {
    const contactKey = nameToContact.get(name);
    if (contactKey) union(nameKey, contactKey);
  }

  const byRoot = new Map<
    string,
    { identities: Set<string>; items: T[] }
  >();

  for (const item of items) {
    const keys = keysById.get(item.id) ?? [];
    if (keys.length === 0) continue;

    const root = find(keys[0]);
    const group = byRoot.get(root) ?? { identities: new Set<string>(), items: [] };
    for (const key of keys) group.identities.add(key);
    group.items.push(item);
    byRoot.set(root, group);
  }

  const keyById = new Map<string, string>();
  const groups: ClienteGroup<T>[] = [];

  for (const group of byRoot.values()) {
    const identities = Array.from(group.identities).sort(
      (a, b) => identityPriority(a) - identityPriority(b) || a.localeCompare(b),
    );
    const key = identities[0];
    groups.push({ key, identities, items: group.items });
    for (const item of group.items) keyById.set(item.id, key);
  }

  return { groups, keyById };
}
