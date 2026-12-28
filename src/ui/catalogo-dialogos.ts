import "./catalogos.css";
import type { CatalogConfigData, CatalogDefinition, CategoryDefinition } from "../lib/web-api";
import {
  catalogoDeProducto,
  idLibre,
  slugify,
  ubicacionProducto,
} from "../lib/catalogo-config";
import { actualizarProductoCatalogo, getCatalogo, type ProductoCatalogo } from "../services/catalog";
import { normalizeText } from "../lib/normalize-text";
import { renderIcon } from "./icons";
import { createSelectField, type SelectField } from "./select-field";
import { showToast } from "./toast";
import { abrirVentana, marcarError } from "./ventana";

export const escapeHtml = (value: unknown): string =>
  String(value ?? "").replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!,
  );

export const contar = (n: number, uno: string, varios: string): string => `${n} ${n === 1 ? uno : varios}`;

export const nombreProducto = (producto: ProductoCatalogo): string =>
  String(producto.name ?? producto.modelo ?? "Sin nombre");

export function serieProducto(producto: ProductoCatalogo): string {
  const serie = typeof producto.serie === "string" ? producto.serie.trim() : "";
  return serie && serie !== "—" ? `Serie ${serie}` : "";
}

/** `destroy` quita el campo del DOM: se espera a que la ventana termine de cerrarse. */
const soltarSelector = (campo: SelectField | null): void => {
  if (campo) window.setTimeout(campo.destroy, 400);
};

const pie = (guardar: string, extra = ""): string => `
  <footer class="ventana__pie">
    ${extra}
    <button type="button" class="btn btn--secondary" data-cerrar>Cancelar</button>
    <button type="submit" class="btn btn--primary" data-ok>${guardar}</button>
  </footer>`;

/** Error del nombre, o null si sirve. `hermanos` son los nombres ya usados al lado. */
function errorNombre(nombre: string, hermanos: string[], repetido: string): string | null {
  if (!nombre) return "Escribe un nombre.";
  const clave = slugify(nombre);
  if (!clave) return "El nombre necesita letras o números.";
  return hermanos.some((otro) => slugify(otro) === clave) ? repetido : null;
}

/** Crear o renombrar un catálogo. Al renombrar se conserva el id original. */
export function pedirCatalogo(
  catalogo: CatalogDefinition | null,
  config: CatalogConfigData,
): Promise<CatalogDefinition | null> {
  return new Promise((resolve) => {
    let resultado: CatalogDefinition | null = null;
    const ventana = abrirVentana({
      titulo: catalogo ? "Editar catálogo" : "Nuevo catálogo",
      detalle: catalogo ? undefined : "Agrupa tus productos y se muestra en la web.",
      alCerrar: () => resolve(resultado),
      cuerpoHtml: `
        <form novalidate>
          <div class="ventana__cuerpo">
            <div class="ventana__campo" data-campo-nombre>
              <label class="ventana__etiqueta" for="catalogo-nombre">Nombre</label>
              <input id="catalogo-nombre" type="text" value="${escapeHtml(catalogo?.label ?? "")}" placeholder="Ej. Tostadores de café" maxlength="120" autocomplete="off" />
              <p class="ventana__error" role="alert" hidden></p>
            </div>
          </div>
          ${pie(catalogo ? "Guardar" : "Crear catálogo")}
        </form>`,
    });

    const campo = ventana.panel.querySelector<HTMLElement>("[data-campo-nombre]")!;
    const input = campo.querySelector("input")!;
    input.addEventListener("input", () => marcarError(campo, null));
    ventana.panel.querySelector("form")!.addEventListener("submit", (event) => {
      event.preventDefault();
      const label = input.value.trim();
      const otros = config.catalogs.filter((c) => c.id !== catalogo?.id).map((c) => c.label);
      const error = errorNombre(label, otros, "Ya existe un catálogo con ese nombre.");
      if (error) return marcarError(campo, error);
      resultado = { id: catalogo?.id ?? idLibre(slugify(label), config.catalogs.map((c) => c.id)), label };
      ventana.cerrar();
    });
    input.focus();
    input.select();
  });
}

/**
 * Crear o editar una categoría. Al crear, el catálogo ya viene elegido; al
 * editar se puede cambiar y se avisa qué pasa con sus productos.
 */
export function pedirCategoria(
  categoria: CategoryDefinition | null,
  catalogo: CatalogDefinition,
  config: CatalogConfigData,
  productosActuales = 0,
): Promise<CategoryDefinition | null> {
  return new Promise((resolve) => {
    let resultado: CategoryDefinition | null = null;
    const ventana = abrirVentana({
      titulo: categoria ? "Editar categoría" : "Nueva categoría",
      detalle: `En ${catalogo.label}`,
      alCerrar: () => {
        soltarSelector(selector);
        resolve(resultado);
      },
      cuerpoHtml: `
        <form novalidate>
          <div class="ventana__cuerpo">
            <div class="ventana__campo" data-campo-nombre>
              <label class="ventana__etiqueta" for="categoria-nombre">Nombre</label>
              <input id="categoria-nombre" type="text" value="${escapeHtml(categoria?.label ?? "")}" placeholder="Ej. Línea TLC" maxlength="120" autocomplete="off" />
              <p class="ventana__error" role="alert" hidden></p>
            </div>
            <div class="ventana__campo">
              <label class="ventana__etiqueta" for="categoria-descripcion">Descripción <small>(opcional)</small></label>
              <textarea id="categoria-descripcion" rows="2" placeholder="Qué equipos incluye" maxlength="300">${escapeHtml(categoria?.description ?? "")}</textarea>
            </div>
            ${
              categoria
                ? `<div class="ventana__campo">
                    <span class="ventana__etiqueta">Catálogo</span>
                    <div data-catalogo></div>
                    <p class="ventana__pista" role="status" data-aviso-mover hidden></p>
                  </div>`
                : ""
            }
          </div>
          ${pie(categoria ? "Guardar" : "Crear categoría")}
        </form>`,
    });

    const { panel } = ventana;
    const avisoMover = panel.querySelector<HTMLElement>("[data-aviso-mover]");
    const selector = categoria
      ? createSelectField({
          options: config.catalogs.map((c) => ({ value: c.id, label: c.label })),
          value: categoria.catalogId,
          ariaLabel: "Catálogo",
          onChange: (id) => {
            if (!avisoMover) return;
            avisoMover.hidden = id === categoria.catalogId || productosActuales === 0;
            avisoMover.textContent =
              productosActuales === 1
                ? `Su producto se queda en ${catalogo.label}, sin categoría.`
                : `Sus ${productosActuales} productos se quedan en ${catalogo.label}, sin categoría.`;
          },
        })
      : null;
    if (selector) panel.querySelector("[data-catalogo]")?.append(selector.root);

    const form = panel.querySelector("form")!;
    const campo = panel.querySelector<HTMLElement>("[data-campo-nombre]")!;
    const input = campo.querySelector("input")!;
    const descripcion = panel.querySelector("textarea")!;
    input.addEventListener("input", () => marcarError(campo, null));
    descripcion.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.shiftKey) return;
      event.preventDefault();
      form.requestSubmit();
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const label = input.value.trim();
      const catalogId = selector?.getValue() ?? catalogo.id;
      const otras = config.categories
        .filter((c) => c.catalogId === catalogId && !(c.id === categoria?.id && c.catalogId === categoria?.catalogId))
        .map((c) => c.label);
      const error = errorNombre(label, otras, "Ese catálogo ya tiene una categoría con ese nombre.");
      if (error) return marcarError(campo, error);
      resultado = {
        id: categoria?.id ?? idLibre(slugify(label), config.categories.map((c) => c.id)),
        catalogId,
        label,
        description: descripcion.value.trim(),
      };
      ventana.cerrar();
    });
    input.focus();
    input.select();
  });
}

/** Elige productos y los lleva a un catálogo o categoría. */
export function elegirProductos(
  destino: { catalogId: string; categoryId: string; nombre: string },
  yaEstan: Set<string>,
  config: CatalogConfigData,
  alTerminar: () => void,
): void {
  const elegidos = new Set<string>();
  // Primero los que no están en ningún catálogo: suelen ser los que se buscan.
  const peso = (p: ProductoCatalogo): number => (catalogoDeProducto(p) ? 1 : 0);
  const disponibles = getCatalogo()
    .filter((producto) => !yaEstan.has(producto.id))
    .sort((a, b) => peso(a) - peso(b) || nombreProducto(a).localeCompare(nombreProducto(b), "es"));

  const ventana = abrirVentana({
    titulo: "Añadir productos",
    detalle: `En ${destino.nombre}`,
    tamano: "media",
    cuerpoHtml: `
      <div class="cat-elegir__buscar">
        <div class="search-field">
          <span class="search-field__icon" aria-hidden="true">${renderIcon("search", { size: 16 })}</span>
          <input type="search" class="search-input" placeholder="Buscar por nombre o serie…" aria-label="Buscar productos" autocomplete="off" data-buscar />
          <button type="button" class="search-field__clear" data-limpiar aria-label="Limpiar búsqueda" title="Limpiar">${renderIcon("x", { size: 16 })}</button>
        </div>
      </div>
      <div class="cat-elegir__lista" data-lista></div>
      <footer class="ventana__pie ventana__pie--linea">
        <span class="ventana__pie-nota">Un producto está en un solo lugar: al añadirlo sale de donde estaba.</span>
        <button type="button" class="btn btn--secondary" data-cerrar>Cancelar</button>
        <button type="button" class="btn btn--primary" data-ok disabled>Añadir</button>
      </footer>`,
  });

  const { panel } = ventana;
  const buscar = panel.querySelector<HTMLInputElement>("[data-buscar]")!;
  const lista = panel.querySelector<HTMLElement>("[data-lista]")!;
  const ok = panel.querySelector<HTMLButtonElement>("[data-ok]")!;

  const pintarBoton = (): void => {
    ok.disabled = elegidos.size === 0;
    ok.textContent = elegidos.size === 0 ? "Añadir" : `Añadir ${contar(elegidos.size, "producto", "productos")}`;
  };

  const pintarLista = (): void => {
    const query = normalizeText(buscar.value.trim());
    const visibles = disponibles.filter(
      (p) => !query || normalizeText(`${nombreProducto(p)} ${p.modelo ?? ""} ${serieProducto(p)}`).includes(query),
    );
    lista.scrollTop = 0;
    lista.innerHTML =
      visibles.length === 0
        ? `<div class="cat-vacio">
            <p class="cat-vacio__titulo">${disponibles.length === 0 ? "No quedan productos por añadir" : "Sin resultados"}</p>
            <p class="cat-vacio__texto">${disponibles.length === 0 ? "Todos los productos ya están aquí." : `Ningún producto coincide con “${escapeHtml(buscar.value.trim())}”.`}</p>
          </div>`
        : visibles
            .map(
              (producto) => `
          <label class="cat-elegir__fila">
            <input type="checkbox" value="${escapeHtml(producto.id)}"${elegidos.has(producto.id) ? " checked" : ""} />
            <span class="cat-producto__textos">
              <span class="cat-producto__nombre">${escapeHtml(nombreProducto(producto))}</span>
              <span class="cat-producto__meta">${escapeHtml([ubicacionProducto(producto, config), serieProducto(producto)].filter(Boolean).join(" · "))}</span>
            </span>
          </label>`,
            )
            .join("");
  };

  buscar.addEventListener("input", pintarLista);
  panel.querySelector("[data-limpiar]")?.addEventListener("click", () => {
    buscar.value = "";
    pintarLista();
    buscar.focus();
  });
  lista.addEventListener("change", (event) => {
    const input = event.target as HTMLInputElement;
    if (input.checked) elegidos.add(input.value);
    else elegidos.delete(input.value);
    pintarBoton();
  });

  ok.addEventListener("click", () => {
    void (async () => {
      const ids = [...elegidos];
      ok.disabled = true;
      ok.textContent = "Añadiendo…";
      let fallidos = 0;
      for (const id of ids) {
        const result = await actualizarProductoCatalogo(id, {
          catalog: destino.catalogId,
          category: destino.categoryId,
        });
        if (!result.ok) fallidos += 1;
      }
      ventana.cerrar();
      alTerminar();
      if (fallidos > 0) {
        showToast({
          title: fallidos === ids.length ? "No se pudieron añadir" : "Algunos productos no se añadieron",
          message: `${fallidos} de ${contar(ids.length, "producto", "productos")} siguen donde estaban. Inténtalo de nuevo.`,
          tone: "error",
        });
      }
    })();
  });

  pintarLista();
  buscar.focus();
}

/** Destino para uno o varios productos elegidos en la sección Productos. */
export function pedirUbicacion(
  config: CatalogConfigData,
  detalle: string,
  inicial?: { catalogId: string; categoryId: string },
): Promise<{ catalogId: string; categoryId: string } | null> {
  return new Promise((resolve) => {
    let resultado: { catalogId: string; categoryId: string } | null = null;
    const opciones = (catalogId: string) => [
      { value: "", label: "Sin categoría" },
      ...config.categories.filter((c) => c.catalogId === catalogId).map((c) => ({ value: c.id, label: c.label })),
    ];
    const catalogId = inicial?.catalogId || config.catalogs[0]?.id || "";
    const categoria = createSelectField({
      options: opciones(catalogId),
      value: inicial?.categoryId ?? "",
      ariaLabel: "Categoría",
      onChange: () => {},
    });
    const catalogo = createSelectField({
      options: config.catalogs.map((c) => ({ value: c.id, label: c.label })),
      value: catalogId,
      ariaLabel: "Catálogo",
      onChange: (id) => {
        categoria.setOptions(opciones(id));
        categoria.setValue("", true);
      },
    });

    const ventana = abrirVentana({
      titulo: "Catálogo y categoría",
      detalle,
      alCerrar: () => {
        soltarSelector(catalogo);
        soltarSelector(categoria);
        resolve(resultado);
      },
      cuerpoHtml: `
        <form novalidate>
          <div class="ventana__cuerpo">
            <div class="ventana__campo"><span class="ventana__etiqueta">Catálogo</span><div data-catalogo></div></div>
            <div class="ventana__campo"><span class="ventana__etiqueta">Categoría <small>(opcional)</small></span><div data-categoria></div></div>
          </div>
          ${pie("Guardar")}
        </form>`,
    });
    ventana.panel.querySelector("[data-catalogo]")?.append(catalogo.root);
    ventana.panel.querySelector("[data-categoria]")?.append(categoria.root);
    ventana.panel.querySelector("form")!.addEventListener("submit", (event) => {
      event.preventDefault();
      resultado = { catalogId: catalogo.getValue(), categoryId: categoria.getValue() };
      ventana.cerrar();
    });
    catalogo.root.querySelector<HTMLButtonElement>(".custom-select__trigger")?.focus();
  });
}
