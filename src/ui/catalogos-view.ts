import { renderLoadingState } from "./loading-state";
import { loadCatalogConfig, saveCatalogConfig } from "../services/catalog-config";
import type { CatalogConfigData, CatalogDefinition, CategoryDefinition } from "../lib/web-api";
import {
  actualizarProductoCatalogo,
  getCatalogo,
  getPrecioLocal,
  subscribeCatalogo,
  type ProductoCatalogo,
} from "../services/catalog";
import {
  agruparCatalogos,
  catalogoDeProducto,
  categoriaDeProducto,
  productosDeCatalogo,
  productosDeCategoria,
  productosSinCategoria,
  ubicacionProducto,
  type GrupoCatalogo,
} from "../lib/catalogo-config";
import {
  contar,
  elegirProductos,
  escapeHtml,
  nombreProducto,
  pedirCatalogo,
  pedirCategoria,
  serieProducto,
} from "./catalogo-dialogos";
import { abrirVentana } from "./ventana";
import { mensajeErrorGuardado } from "../lib/error-texto";
import { renderIcon } from "./icons";
import { showConfirmDialog } from "./confirm-dialog";
import { avisarConDeshacer } from "./deshacer";
import { showToast } from "./toast";
import { openContextMenu, type ContextMenuItem } from "./context-menu";
import { pageSlice, renderPagination, resetPage } from "./pagination";
import { attachSelectableRow, setBulkActions } from "./multi-select";

const PANEL_ID = "catalogos-root";
const PAG_KEY = "catalogos";

/** Selecciones de la ventana de detalle que no son una categoría. */
const TODOS = "__todos__";
const SIN_CATEGORIA = "__sin_categoria__";

type SortKey = "nombre" | "productos";

let catalogConfig: CatalogConfigData | null = null;
/** Última versión confirmada por la web, para revertir guardados fallidos. */
let savedCatalogConfig: CatalogConfigData | null = null;
let catalogConfigVersion = 0;
let catalogSaveChain: Promise<void> = Promise.resolve();
let searchQuery = "";
let sortKey: SortKey | null = null;
let sortDir: "asc" | "desc" = "asc";
let wired = false;
/** Vuelve a pintar la ventana de detalle mientras está abierta. */
let repintarDetalle: (() => void) | null = null;

const buscarCatalogo = (id: string): CatalogDefinition | undefined =>
  catalogConfig?.catalogs.find((entry) => entry.id === id);

/** El id de una categoría puede repetirse en otro catálogo: se busca con los dos. */
const buscarCategoria = (id: string, catalogId: string): CategoryDefinition | undefined =>
  catalogConfig?.categories.find((entry) => entry.id === id && entry.catalogId === catalogId);

const deCatalogo = (catalogo: CatalogDefinition): ProductoCatalogo[] => productosDeCatalogo(getCatalogo(), catalogo);

const deCategoria = (categoria: CategoryDefinition): ProductoCatalogo[] =>
  catalogConfig ? productosDeCategoria(getCatalogo(), categoria, catalogConfig) : [];

/* ── Lista ── */

function gruposVisibles(): GrupoCatalogo[] {
  if (!catalogConfig) return [];
  const grupos = agruparCatalogos(catalogConfig, searchQuery);
  if (!sortKey) return grupos;

  const dir = sortDir === "asc" ? 1 : -1;
  const ordenar = <T>(items: T[], nombre: (item: T) => string, total: (item: T) => number): T[] =>
    [...items].sort((a, b) =>
      sortKey === "productos" ? (total(a) - total(b)) * dir : nombre(a).localeCompare(nombre(b), "es") * dir,
    );

  return ordenar(grupos, (g) => g.catalogo.label, (g) => deCatalogo(g.catalogo).length).map((grupo) => ({
    ...grupo,
    categorias: ordenar(grupo.categorias, (c) => c.label, (c) => deCategoria(c).length),
  }));
}

function grupoHtml({ catalogo, categorias }: GrupoCatalogo): string {
  const id = escapeHtml(catalogo.id);
  return `
    <tbody>
      <tr class="cat-fila cat-fila--catalogo" data-row data-id="${id}" data-tipo="catalogo">
        <td><strong>${escapeHtml(catalogo.label)}</strong></td>
        <td class="cat-fila__total">${deCatalogo(catalogo).length}</td>
        <td class="cat-fila__accion">
          <button type="button" class="cat-enlace" data-nueva-categoria="${id}" aria-label="Nueva categoría en ${escapeHtml(catalogo.label)}">
            ${renderIcon("add", { size: 14 })} Categoría
          </button>
        </td>
      </tr>
      ${categorias
        .map(
          (categoria) => `
      <tr class="cat-fila cat-fila--categoria" data-row data-id="${escapeHtml(categoria.id)}" data-catalogo="${id}" data-tipo="categoria">
        <td>
          <span class="cat-fila__nombre">${escapeHtml(categoria.label)}</span>
          ${categoria.description ? `<span class="cat-fila__descripcion">${escapeHtml(categoria.description)}</span>` : ""}
        </td>
        <td class="cat-fila__total">${deCategoria(categoria).length}</td>
        <td></td>
      </tr>`,
        )
        .join("")}
    </tbody>`;
}

function vacioHtml(titulo: string, texto: string): string {
  return `<div class="cat-vacio"><p class="cat-vacio__titulo">${titulo}</p><p class="cat-vacio__texto">${texto}</p></div>`;
}

function pintarFilas(panel: HTMLElement): void {
  const tabla = panel.querySelector<HTMLTableElement>("table");
  if (!tabla) return;

  const grupos = gruposVisibles();
  const query = searchQuery.trim();
  const html =
    grupos.length > 0
      ? pageSlice(PAG_KEY, grupos).map(grupoHtml).join("")
      : `<tbody><tr><td colspan="3">${
          query
            ? vacioHtml("Sin resultados", `Ningún catálogo ni categoría coincide con “${escapeHtml(query)}”.`)
            : vacioHtml("Aún no hay catálogos", "Crea el primero para empezar a ordenar tus productos.")
        }</td></tr></tbody>`;

  const pie = panel.querySelector<HTMLElement>("[data-catalogos-pager]");
  if (pie) renderPagination(pie, PAG_KEY, grupos.length, () => pintarFilas(panel));

  // Si nada cambió se dejan las filas: así no se pierde la selección múltiple.
  if (tabla.dataset.html === html) return;
  tabla.dataset.html = html;
  tabla.querySelectorAll("tbody").forEach((tbody) => tbody.remove());
  tabla.insertAdjacentHTML("beforeend", html);

  tabla.querySelectorAll<HTMLTableRowElement>("tr[data-row]").forEach((row) => {
    const { id = "", catalogo = "", tipo } = row.dataset;
    attachSelectableRow(row, () => {
      if (tipo === "catalogo") borrarCatalogo(id);
      else borrarCategoria(id, catalogo);
    });
  });
}

function pintarOrden(panel: HTMLElement): void {
  panel.querySelectorAll<HTMLButtonElement>("[data-sort]").forEach((btn) => {
    const activo = sortKey === btn.dataset.sort;
    btn.classList.toggle("is-active", activo);
    btn.closest("th")?.setAttribute("aria-sort", activo ? (sortDir === "asc" ? "ascending" : "descending") : "none");
    const icon = btn.querySelector<HTMLElement>(".data-table__sort-icon");
    if (icon) icon.textContent = activo ? (sortDir === "asc" ? "▲" : "▼") : "";
  });
}

function renderSection(panel: HTMLElement): void {
  if (!catalogConfig) {
    panel.innerHTML = renderLoadingState("Cargando catálogos y categorías…");
    return;
  }
  if (!panel.querySelector(".cat-tabla")) {
    const orden = (key: SortKey, label: string): string =>
      `<button type="button" class="data-table__sort" data-sort="${key}">${label}<span class="data-table__sort-icon" aria-hidden="true"></span></button>`;
    panel.innerHTML = `
      <div class="data-table-wrap">
        <table class="data-table cat-tabla">
          <thead><tr>
            <th>${orden("nombre", "Nombre")}</th>
            <th class="cat-fila__total">${orden("productos", "Productos")}</th>
            <th class="cat-fila__accion" aria-label="Acciones"></th>
          </tr></thead>
        </table>
      </div>
      <div class="pagination-anchor" data-catalogos-pager></div>`;
    setBulkActions("catalogos", []);
    pintarOrden(panel);
  }
  pintarFilas(panel);
}

/** Pone al día la lista y, si está abierta, la ventana de detalle. */
function pintar(): void {
  const panel = document.getElementById(PANEL_ID);
  if (panel) renderSection(panel);
  repintarDetalle?.();
}

function wirePanel(panel: HTMLElement): void {
  const filaDe = (event: Event) => (event.target as HTMLElement).closest<HTMLTableRowElement>("tr[data-row]");

  panel.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;

    const sort = target.closest<HTMLElement>("[data-sort]");
    if (sort) {
      const key = sort.dataset.sort as SortKey;
      sortDir = sortKey === key && sortDir === "asc" ? "desc" : "asc";
      sortKey = key;
      resetPage(PAG_KEY);
      pintarOrden(panel);
      pintarFilas(panel);
      return;
    }

    const nueva = target.closest<HTMLElement>("[data-nueva-categoria]");
    if (nueva) {
      void nuevaCategoria(nueva.dataset.nuevaCategoria!);
      return;
    }

    if (event.shiftKey || event.ctrlKey) return; // selección múltiple
    const fila = filaDe(event);
    if (!fila) return;
    if (fila.dataset.tipo === "catalogo") abrirDetalle(fila.dataset.id!);
    else abrirDetalle(fila.dataset.catalogo!, fila.dataset.id);
  });

  panel.addEventListener("contextmenu", (event) => {
    const fila = filaDe(event);
    if (fila) abrirMenu(event, fila);
  });
}

function abrirMenu(event: MouseEvent, fila: HTMLTableRowElement): void {
  event.preventDefault();
  event.stopPropagation();

  const { id = "", catalogo: catalogId = "" } = fila.dataset;
  const mostrar = (items: ContextMenuItem[], title: string, total: number): void =>
    openContextMenu({
      x: event.clientX,
      y: event.clientY,
      items,
      header: { title, detail: contar(total, "producto", "productos") },
      anchor: fila,
    });

  if (fila.dataset.tipo === "catalogo") {
    const catalogo = buscarCatalogo(id);
    if (!catalogo) return;
    mostrar(
      [
        { label: "Ver productos", icon: "box", onClick: () => abrirDetalle(id) },
        { label: "Nueva categoría", icon: "add", onClick: () => void nuevaCategoria(id) },
        { label: "Editar catálogo", icon: "pencil", onClick: () => void editarCatalogo(id) },
        { separator: true },
        { label: "Eliminar catálogo", icon: "trash", danger: true, onClick: () => void eliminarCatalogo(id) },
      ],
      catalogo.label,
      deCatalogo(catalogo).length,
    );
    return;
  }

  const categoria = buscarCategoria(id, catalogId);
  if (!categoria) return;
  mostrar(
    [
      { label: "Ver productos", icon: "box", onClick: () => abrirDetalle(catalogId, id) },
      { label: "Editar categoría", icon: "pencil", onClick: () => void editarCategoria(id, catalogId) },
      { separator: true },
      { label: "Eliminar categoría", icon: "trash", danger: true, onClick: () => void eliminarCategoria(id, catalogId) },
    ],
    categoria.label,
    deCategoria(categoria).length,
  );
}

/* ── Cambios ── */

function aplicar(config: CatalogConfigData): void {
  catalogConfig = config;
  pintar();
  void guardarCatalogConfig();
}

async function nuevoCatalogo(): Promise<void> {
  if (!catalogConfig) return;
  const nuevo = await pedirCatalogo(null, catalogConfig);
  if (!nuevo) return;
  aplicar({ ...catalogConfig, catalogs: [nuevo, ...catalogConfig.catalogs] });
}

async function editarCatalogo(id: string): Promise<void> {
  const catalogo = buscarCatalogo(id);
  if (!catalogConfig || !catalogo) return;
  const editado = await pedirCatalogo(catalogo, catalogConfig);
  if (!editado || editado.label === catalogo.label) return;
  aplicar({
    ...catalogConfig,
    catalogs: catalogConfig.catalogs.map((entry) => (entry.id === id ? { ...entry, label: editado.label } : entry)),
  });
}

/** Devuelve la categoría creada, o null si se canceló. */
async function nuevaCategoria(catalogId: string): Promise<CategoryDefinition | null> {
  const catalogo = buscarCatalogo(catalogId);
  if (!catalogConfig || !catalogo) return null;
  const nueva = await pedirCategoria(null, catalogo, catalogConfig);
  if (!nueva) return null;
  aplicar({ ...catalogConfig, categories: [nueva, ...catalogConfig.categories] });
  return nueva;
}

async function editarCategoria(id: string, catalogId: string): Promise<void> {
  const catalogo = buscarCatalogo(catalogId);
  const categoria = buscarCategoria(id, catalogId);
  if (!catalogConfig || !catalogo || !categoria) return;
  const editada = await pedirCategoria(categoria, catalogo, catalogConfig, deCategoria(categoria).length);
  if (!editada) return;
  aplicar({
    ...catalogConfig,
    categories: catalogConfig.categories.map((entry) =>
      entry.id === id && entry.catalogId === catalogId ? { ...entry, ...editada } : entry,
    ),
  });
}

async function eliminarCatalogo(id: string): Promise<void> {
  const catalogo = buscarCatalogo(id);
  if (!catalogConfig || !catalogo) return;
  if (avisarUltimoCatalogo()) return;

  const categorias = catalogConfig.categories.filter((c) => c.catalogId === id).length;
  const productos = deCatalogo(catalogo).length;
  const consecuencias = [
    categorias > 0 ? `Se ${categorias === 1 ? "elimina" : "eliminan"} también ${contar(categorias, "categoría", "categorías")}.` : "",
    productos > 0 ? `${contar(productos, "producto queda", "productos quedan")} sin catálogo.` : "",
    "El cambio también se verá en la web.",
  ];
  const confirmado = await showConfirmDialog({
    title: `¿Eliminar “${catalogo.label}”?`,
    message: consecuencias.filter(Boolean).join(" "),
    confirmText: "Eliminar catálogo",
    tone: "danger",
    icon: "trash",
  });
  if (confirmado) borrarCatalogo(id);
}

function avisarUltimoCatalogo(): boolean {
  if (!catalogConfig || catalogConfig.catalogs.length > 1) return false;
  showToast({ title: "Es el único catálogo", message: "Crea otro antes de eliminar este.", tone: "warning" });
  return true;
}

/** Borrado sin confirmación (también lo usa la selección múltiple). */
function borrarCatalogo(id: string): void {
  if (!catalogConfig || !buscarCatalogo(id) || avisarUltimoCatalogo()) return;
  aplicar({
    catalogs: catalogConfig.catalogs.filter((entry) => entry.id !== id),
    categories: catalogConfig.categories.filter((entry) => entry.catalogId !== id),
  });
}

async function eliminarCategoria(id: string, catalogId: string): Promise<void> {
  const categoria = buscarCategoria(id, catalogId);
  if (!categoria) return;
  const productos = deCategoria(categoria).length;
  const confirmado = await showConfirmDialog({
    title: `¿Eliminar “${categoria.label}”?`,
    message: `${productos > 0 ? `${contar(productos, "producto queda", "productos quedan")} sin categoría, dentro del mismo catálogo. ` : ""}El cambio también se verá en la web.`,
    confirmText: "Eliminar categoría",
    tone: "danger",
    icon: "trash",
  });
  if (confirmado) borrarCategoria(id, catalogId);
}

/** Borrado sin confirmación (también lo usa la selección múltiple). */
function borrarCategoria(id: string, catalogId: string): void {
  if (!catalogConfig || !buscarCategoria(id, catalogId)) return;
  aplicar({
    ...catalogConfig,
    categories: catalogConfig.categories.filter((entry) => !(entry.id === id && entry.catalogId === catalogId)),
  });
}

/* ── Ventana de detalle ── */

function formatPrecio(producto: ProductoCatalogo): string {
  const valor = getPrecioLocal(producto);
  if (!valor) return "Sin precio";
  return new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 }).format(valor);
}

/**
 * Un catálogo por dentro: a la izquierda sus categorías, a la derecha los
 * productos de lo que está elegido.
 */
function abrirDetalle(catalogId: string, categoriaInicial?: string): void {
  const inicial = buscarCatalogo(catalogId);
  if (!inicial) return;

  let seleccion = categoriaInicial ?? TODOS;

  const ventana = abrirVentana({
    titulo: inicial.label,
    tamano: "grande",
    alCerrar: () => {
      repintarDetalle = null;
    },
    accionesHtml: `
      <button type="button" class="ventana__icono" data-editar-catalogo aria-label="Editar catálogo" title="Editar catálogo">${renderIcon("pencil", { size: 16 })}</button>
      <button type="button" class="ventana__icono ventana__icono--peligro" data-eliminar-catalogo aria-label="Eliminar catálogo" title="Eliminar catálogo">${renderIcon("trash", { size: 16 })}</button>
      <span class="ventana__separador" aria-hidden="true"></span>`,
    cuerpoHtml: `
      <div class="cat-detalle">
        <nav class="cat-detalle__lateral" aria-label="Categorías">
          <div class="cat-detalle__lista" data-lateral></div>
          <button type="button" class="cat-enlace cat-detalle__nueva" data-nueva>${renderIcon("add", { size: 14 })} Nueva categoría</button>
        </nav>
        <section class="cat-detalle__contenido">
          <header class="cat-detalle__cabecera" data-cabecera></header>
          <div class="cat-detalle__productos" data-productos></div>
        </section>
      </div>`,
  });
  const { panel } = ventana;
  const zona = (nombre: string): HTMLElement => panel.querySelector<HTMLElement>(`[data-${nombre}]`)!;

  const contenido = (catalogo: CatalogDefinition) => {
    const categoria = buscarCategoria(seleccion, catalogId);
    if (categoria) {
      return { categoria, titulo: categoria.label, texto: categoria.description, productos: deCategoria(categoria) };
    }
    if (seleccion === SIN_CATEGORIA) {
      return {
        titulo: "Sin categoría",
        texto: "Van directo en el catálogo. La categoría es opcional.",
        productos: productosSinCategoria(getCatalogo(), catalogo, catalogConfig!),
      };
    }
    return { titulo: "Todos los productos", texto: "", productos: deCatalogo(catalogo) };
  };

  const pintarDetalle = (): void => {
    const catalogo = buscarCatalogo(catalogId);
    if (!catalogConfig || !catalogo) {
      ventana.cerrar();
      return;
    }
    const categorias = catalogConfig.categories.filter((c) => c.catalogId === catalogId);
    // Sin categorías en el catálogo, este grupo repetiría "Todos los productos".
    const sinCategoria =
      categorias.length > 0 ? productosSinCategoria(getCatalogo(), catalogo, catalogConfig).length : 0;
    const total = deCatalogo(catalogo).length;

    // Lo elegido pudo desaparecer: se eliminó la categoría o se vació el grupo.
    const existe =
      seleccion === SIN_CATEGORIA ? sinCategoria > 0 : categorias.some((c) => c.id === seleccion);
    if (!existe) seleccion = TODOS;

    ventana.setCabecera(
      catalogo.label,
      `${contar(categorias.length, "categoría", "categorías")} · ${contar(total, "producto", "productos")}`,
    );

    const opcion = (id: string, label: string, cantidad: number): string => `
      <button type="button" class="cat-opcion" data-elegir="${escapeHtml(id)}"${seleccion === id ? ' aria-current="true"' : ""}>
        <span class="cat-opcion__nombre">${escapeHtml(label)}</span>
        <span class="cat-opcion__total">${cantidad}</span>
      </button>`;

    const teniaFoco = document.activeElement?.closest("[data-lateral]");
    zona("lateral").innerHTML =
      opcion(TODOS, "Todos los productos", total) +
      categorias.map((c) => opcion(c.id, c.label, deCategoria(c).length)).join("") +
      (sinCategoria > 0 ? opcion(SIN_CATEGORIA, "Sin categoría", sinCategoria) : "");
    if (teniaFoco) panel.querySelector<HTMLElement>(".cat-opcion[aria-current]")?.focus({ preventScroll: true });

    const { categoria, titulo, texto, productos } = contenido(catalogo);
    zona("cabecera").innerHTML = `
      <div class="cat-detalle__textos">
        <h4 class="cat-detalle__titulo">${escapeHtml(titulo)}</h4>
        ${texto ? `<p class="cat-detalle__descripcion">${escapeHtml(texto)}</p>` : ""}
      </div>
      ${
        categoria
          ? `<button type="button" class="ventana__icono" data-editar-categoria aria-label="Editar categoría" title="Editar categoría">${renderIcon("pencil", { size: 16 })}</button>
             <button type="button" class="ventana__icono ventana__icono--peligro" data-eliminar-categoria aria-label="Eliminar categoría" title="Eliminar categoría">${renderIcon("trash", { size: 16 })}</button>`
          : ""
      }
      <button type="button" class="btn btn--primary" data-anadir>${renderIcon("add", { size: 15 })} Añadir productos</button>`;

    zona("productos").innerHTML =
      productos.length === 0
        ? vacioHtml("Sin productos todavía", `Añade los que quieras mostrar en ${escapeHtml(categoria?.label ?? catalogo.label)}.`)
        : `<ul class="cat-productos">${productos.map((producto) => productoHtml(producto, categoria)).join("")}</ul>`;
  };

  const productoHtml = (producto: ProductoCatalogo, categoria?: CategoryDefinition): string => {
    const nombre = nombreProducto(producto);
    // En la lista completa interesa la categoría; dentro de una, ya se sabe.
    const lugar = seleccion === TODOS ? ubicacionProducto(producto, catalogConfig!).split(" · ").slice(1).join(" · ") : "";
    const meta = [lugar, serieProducto(producto)].filter(Boolean).join(" · ");
    const accion = categoria ? "Quitar de la categoría" : "Quitar del catálogo";
    return `
      <li class="cat-producto">
        <span class="cat-producto__textos">
          <span class="cat-producto__nombre">${escapeHtml(nombre)}</span>
          ${meta ? `<span class="cat-producto__meta">${escapeHtml(meta)}</span>` : ""}
        </span>
        <span class="cat-producto__precio">${formatPrecio(producto)}</span>
        <button type="button" class="ventana__icono ventana__icono--peligro" data-quitar="${escapeHtml(producto.id)}" aria-label="${accion}: ${escapeHtml(nombre)}" title="${accion}">${renderIcon("x", { size: 16 })}</button>
      </li>`;
  };

  const elegir = (id: string): void => {
    if (seleccion === id) return;
    seleccion = id;
    pintarDetalle();
    zona("productos").scrollTop = 0;
  };

  const anadir = (): void => {
    const catalogo = buscarCatalogo(catalogId);
    if (!catalogConfig || !catalogo) return;
    const { categoria, productos } = contenido(catalogo);
    elegirProductos(
      {
        catalogId,
        categoryId: categoria?.id ?? "",
        nombre: categoria
          ? `${catalogo.label} · ${categoria.label}`
          : `${catalogo.label}${seleccion === SIN_CATEGORIA ? ", sin categoría" : ""}`,
      },
      new Set(productos.map((producto) => producto.id)),
      catalogConfig,
      pintar,
    );
  };

  const quitar = async (productId: string): Promise<void> => {
    const producto = getCatalogo().find((entry) => entry.id === productId);
    if (!producto) return;
    const categoria = buscarCategoria(seleccion, catalogId);
    const antes = { catalog: catalogoDeProducto(producto), category: categoriaDeProducto(producto) };
    const nombre = nombreProducto(producto);

    // De una categoría solo se quita la categoría; del catálogo, las dos cosas.
    const result = await actualizarProductoCatalogo(productId, categoria ? { category: "" } : { catalog: "", category: "" });
    pintar();
    if (!result.ok) {
      showToast({ title: "No se pudo quitar", message: result.error ?? "Inténtalo de nuevo.", tone: "error" });
      return;
    }
    avisarConDeshacer(
      { title: categoria ? `Quitado de ${categoria.label}` : "Quitado del catálogo", message: nombre, tone: "info" },
      () => {
        void actualizarProductoCatalogo(productId, antes).then((vuelta) => {
          pintar();
          if (!vuelta.ok) {
            showToast({ title: "No se pudo deshacer", message: vuelta.error ?? "Inténtalo de nuevo.", tone: "error" });
          }
        });
      },
    );
  };

  panel.addEventListener("click", (event) => {
    const boton = (event.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!boton) return;
    const { dataset } = boton;
    if (dataset.elegir !== undefined) elegir(dataset.elegir);
    else if (dataset.quitar !== undefined) void quitar(dataset.quitar);
    else if ("anadir" in dataset) anadir();
    else if ("editarCatalogo" in dataset) void editarCatalogo(catalogId);
    else if ("eliminarCatalogo" in dataset) void eliminarCatalogo(catalogId);
    else if ("editarCategoria" in dataset) void editarCategoria(seleccion, catalogId);
    else if ("eliminarCategoria" in dataset) void eliminarCategoria(seleccion, catalogId);
    else if ("nueva" in dataset) {
      void nuevaCategoria(catalogId).then((nueva) => {
        if (nueva) elegir(nueva.id);
      });
    }
  });

  repintarDetalle = pintarDetalle;
  pintarDetalle();
  panel.querySelector<HTMLElement>(".cat-opcion[aria-current]")?.focus({ preventScroll: true });
}

/* ── Guardado ── */

function clonarConfig(config: CatalogConfigData): CatalogConfigData {
  return {
    catalogs: config.catalogs.map((catalog) => ({ ...catalog })),
    categories: config.categories.map((category) => ({ ...category })),
  };
}

/**
 * Guarda la configuración en cola: si el usuario hace varios cambios seguidos,
 * cada versión se envía en orden. Si una falla y no hay cambios posteriores,
 * la UI vuelve a la última versión confirmada por la web.
 */
function guardarCatalogConfig(): Promise<void> {
  if (!catalogConfig) return Promise.resolve();

  const snapshot = clonarConfig(catalogConfig);
  const version = ++catalogConfigVersion;

  catalogSaveChain = catalogSaveChain
    .then(async () => {
      const result = await saveCatalogConfig(snapshot);

      if (result.ok && result.data) {
        savedCatalogConfig = clonarConfig(result.data);
        if (version === catalogConfigVersion) {
          catalogConfig = result.data;
          pintar();
        }
        return;
      }

      if (version === catalogConfigVersion) {
        catalogConfig = savedCatalogConfig ? clonarConfig(savedCatalogConfig) : catalogConfig;
        pintar();
      }
      showToast({
        title: "No se pudo guardar",
        message: `Se restauró lo último guardado. ${mensajeErrorGuardado(result.error)}`,
        tone: "error",
      });
    })
    .catch((error) => {
      console.error("[catalogos] Error guardando configuración", error);
    });

  return catalogSaveChain;
}

/* ── Vista ── */

function wireVista(panel: HTMLElement): void {
  if (wired) return;
  wired = true;

  wirePanel(panel);
  document
    .querySelector<HTMLButtonElement>('[data-action="catalogos-nuevo"]')
    ?.addEventListener("click", () => void nuevoCatalogo());

  const input = document.getElementById("catalogos-search") as HTMLInputElement | null;
  const limpiar = document.querySelector<HTMLButtonElement>('[data-clear="catalogos-search"]');
  input?.addEventListener("input", () => {
    searchQuery = input.value;
    limpiar?.classList.toggle("is-visible", input.value.length > 0);
    resetPage(PAG_KEY);
    pintarFilas(panel);
  });
  limpiar?.addEventListener("click", () => {
    if (!input) return;
    input.value = "";
    input.dispatchEvent(new Event("input"));
    input.focus();
  });

  // Los productos pueden llegar después que los catálogos: mantiene los totales.
  subscribeCatalogo(() => {
    if (catalogConfig) pintar();
  });
}

export async function runCatalogos(): Promise<void> {
  const panel = document.getElementById(PANEL_ID);
  if (!panel) return;

  resetPage(PAG_KEY);
  wireVista(panel);

  try {
    catalogConfig = await loadCatalogConfig();
  } catch {
    catalogConfig = null;
  }

  savedCatalogConfig = catalogConfig ? clonarConfig(catalogConfig) : null;
  catalogConfigVersion = 0;
  catalogSaveChain = Promise.resolve();

  renderSection(panel);
}
