import { renderLoadingState } from "./loading-state";
import "./catalogo-editor.css";
import {
  loadCatalogConfig,
  saveCatalogConfig,
} from "../services/catalog-config";
import type {
  CatalogConfigData,
  CatalogDefinition,
  CategoryDefinition,
} from "../lib/web-api";
import {
  actualizarProductoCatalogo,
  getCatalogo,
  getPrecioLocal,
  type ProductoCatalogo,
} from "../services/catalog";
import { normalizeText } from "../lib/normalize-text";
import { renderIcon } from "./icons";
import { showConfirmDialog } from "./confirm-dialog";
import { showToast } from "./toast";
import { createSelectField } from "./select-field";
import { openContextMenu, type ContextMenuItem } from "./context-menu";
import { animateModalIn, animateModalOut } from "./motion";
import { pageSlice, renderPagination, resetPage } from "./pagination";
import { attachSelectableRow, setBulkActions } from "./multi-select";

const PANEL_ID = "catalogos-root";

const CATALOGOS_PAG_KEY = "catalogos";

/** Bucket de productos del catálogo sin categoría asignada. */
const SIN_CATEGORIA = "__sin_categoria__";
const SIN_CATEGORIA_LABEL = "Sin categoría";

type CatalogosTab = "catalogo" | "categoria";
type SortKey = "nombre" | "id" | "categorias" | "productos" | "catalogo" | "descripcion";

let catalogConfig: CatalogConfigData | null = null;
/** Última versión confirmada por la web, para revertir guardados fallidos. */
let savedCatalogConfig: CatalogConfigData | null = null;
let catalogConfigVersion = 0;
let catalogSaveChain: Promise<void> = Promise.resolve();
let activeTab: CatalogosTab = "catalogo";
let searchQuery = "";
let sortKey: SortKey | null = null;
let sortDir: "asc" | "desc" = "asc";
let toolbarWired = false;

function escapeHtml(value: unknown): string {
  const entities: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };

  return String(value ?? "").replace(/[&<>"']/g, (char) => entities[char] ?? char);
}

function slugify(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

/** Ícono de información con tooltip que se muestra al pasar el cursor. */
function hintIcon(texto: string): string {
  return `
    <span
      class="hint-icon"
      role="tooltip"
      tabindex="0"
      data-tooltip="${escapeHtml(texto)}"
      aria-label="${escapeHtml(texto)}"
    >
      ${renderIcon("information", { size: 14 })}
    </span>`;
}

function sortHeader(key: SortKey, label: string): string {
  return `<th><button type="button" class="data-table__sort" data-sort="${key}">${label}<span class="data-table__sort-icon" aria-hidden="true"></span></button></th>`;
}

function catalogosThead(): string {
  return (
    sortHeader("nombre", "Catálogo") +
    sortHeader("id", "ID") +
    sortHeader("categorias", "Categorías") +
    sortHeader("productos", "Productos")
  );
}

function formatPrecio(valor: number): string {
  return new Intl.NumberFormat("es-CL", {
    style: "currency",
    currency: "CLP",
    maximumFractionDigits: 0,
  }).format(valor);
}

function getProductosDeCatalogo(catalog: CatalogDefinition): ProductoCatalogo[] {
  return getCatalogo().filter((product) => {
    const raw = product.catalog ?? product.catalogo ?? product.catalogue;
    return typeof raw === "string" && (raw === catalog.id || raw === catalog.label);
  });
}

function getProductosDeCategoria(category: CategoryDefinition): ProductoCatalogo[] {
  const catalog = catalogConfig?.catalogs.find((entry) => entry.id === category.catalogId);

  return getCatalogo().filter((product) => {
    const raw = product.category ?? product.categoria;
    if (typeof raw !== "string" || (raw !== category.id && raw !== category.label)) {
      return false;
    }

    // La categoría vive dentro de un catálogo: no contar productos de otra
    // línea que reutilicen el mismo id (p. ej. "industrial" o "cafe").
    const rawCatalog = product.catalog ?? product.catalogo ?? product.catalogue;
    if (typeof rawCatalog !== "string" || rawCatalog.length === 0) {
      return true;
    }

    return rawCatalog === category.catalogId || (catalog ? rawCatalog === catalog.label : false);
  });
}

/** Productos que pertenecen al catálogo indicado pero no tienen categoría. */
function getProductosSinCategoria(catalog: CatalogDefinition): ProductoCatalogo[] {
  return getCatalogo().filter((product) => {
    const rawCatalog = product.catalog ?? product.catalogo ?? product.catalogue;
    if (typeof rawCatalog !== "string") return false;
    if (rawCatalog !== catalog.id && rawCatalog !== catalog.label) return false;

    const rawCategory = product.category ?? product.categoria;
    return typeof rawCategory !== "string" || rawCategory.trim() === "";
  });
}

function productCatalogLabel(product: ProductoCatalogo): string {
  const raw = product.catalog ?? product.catalogo ?? product.catalogue;
  if (typeof raw !== "string") return "—";
  return catalogConfig?.catalogs.find((c) => c.id === raw || c.label === raw)?.label ?? raw;
}

function productCategoryLabel(product: ProductoCatalogo): string {
  const raw = product.category ?? product.categoria;
  if (typeof raw !== "string" || raw.trim() === "") return SIN_CATEGORIA_LABEL;
  return catalogConfig?.categories.find((c) => c.id === raw || c.label === raw)?.label ?? raw;
}

/** Fila minimalista de un producto (usada en el panel lateral y en el modal de vinculados). */
function productoRowHtml(
  product: ProductoCatalogo,
  opciones?: { desvincular?: boolean },
): string {
  const nombre = product.name ?? product.modelo ?? "Sin nombre";
  const meta = [productCatalogLabel(product), productCategoryLabel(product)].filter(
    (part) => part && part !== "—",
  );
  const serie =
    typeof product.serie === "string" && product.serie.trim() && product.serie !== "—"
      ? product.serie.trim()
      : "";

  return `
    <li class="vinculados-row">
      <div class="vinculados-row__main">
        <span class="vinculados-row__name">${escapeHtml(nombre)}</span>
        ${meta.length > 0 ? `<span class="vinculados-row__meta">${escapeHtml(meta.join(" · "))}</span>` : ""}
        ${serie ? `<span class="vinculados-row__serie">Serie ${escapeHtml(serie)}</span>` : ""}
      </div>
      <span class="vinculados-row__price">${formatPrecio(getPrecioLocal(product))}</span>
      ${
        opciones?.desvincular
          ? `<button type="button" class="catalogo-modal__icon-btn catalogo-modal__icon-btn--danger" data-desvincular="${escapeHtml(product.id)}" aria-label="Desvincular ${escapeHtml(nombre)}" title="Desvincular">${renderIcon("close", { size: 15 })}</button>`
          : ""
      }
    </li>`;
}

function compareValues(a: string | number, b: string | number, dir: 1 | -1): number {
  if (typeof a === "number" && typeof b === "number") {
    return (a - b) * dir;
  }
  return String(a).localeCompare(String(b), "es") * dir;
}

function getCatalogosOrdenados(): CatalogDefinition[] {
  if (!catalogConfig) return [];
  const { catalogs, categories } = catalogConfig;
  const query = normalizeText(searchQuery.trim());

  let items = catalogs;
  if (query) {
    items = items.filter((catalog) =>
      normalizeText([catalog.label, catalog.id].join(" ")).includes(query),
    );
  }

  if (!sortKey) {
    return items;
  }

  const dir = sortDir === "asc" ? 1 : -1;
  items = [...items].sort((a, b) => {
    if (sortKey === "id") {
      return compareValues(a.id, b.id, dir);
    }
    if (sortKey === "categorias") {
      const countA = categories.filter((cat) => cat.catalogId === a.id).length;
      const countB = categories.filter((cat) => cat.catalogId === b.id).length;
      return compareValues(countA, countB, dir);
    }
    if (sortKey === "productos") {
      return compareValues(getProductosDeCatalogo(a).length, getProductosDeCatalogo(b).length, dir);
    }
    return compareValues(a.label, b.label, dir);
  });

  return items;
}

function catalogoRowsHtml(items: CatalogDefinition[]): string {
  if (items.length === 0) {
    return `<tr><td colspan="4" class="cell-muted">No hay catálogos que coincidan con “${escapeHtml(searchQuery)}”.</td></tr>`;
  }

  const categories = catalogConfig?.categories ?? [];

  return items
    .map((catalog) => {
      const count = categories.filter((cat) => cat.catalogId === catalog.id).length;
      const productosCount = getProductosDeCatalogo(catalog).length;
      return `
      <tr data-id="${escapeHtml(catalog.id)}" data-row>
        <td><strong>${escapeHtml(catalog.label)}</strong></td>
        <td><span class="cell-muted">${escapeHtml(catalog.id)}</span></td>
        <td><span class="cell-muted">${count} categoría${count === 1 ? "" : "s"}</span></td>
        <td><span class="cell-muted">${productosCount} producto${productosCount === 1 ? "" : "s"}</span></td>
      </tr>`;
    })
    .join("");
}

function getCategoriasOrdenadas(): CategoryDefinition[] {
  if (!catalogConfig) return [];
  const { catalogs, categories } = catalogConfig;
  const query = normalizeText(searchQuery.trim());

  let items = categories;
  if (query) {
    items = items.filter((category) => {
      const catalogLabel =
        catalogs.find((cat) => cat.id === category.catalogId)?.label ?? "";
      return normalizeText(
        [category.label, category.description, category.id, catalogLabel].join(" "),
      ).includes(query);
    });
  }

  if (!sortKey) {
    return items;
  }

  const dir = sortDir === "asc" ? 1 : -1;
  const catalogLabel = (id: string): string =>
    catalogs.find((cat) => cat.id === id)?.label ?? id;

  items = [...items].sort((a, b) => {
    if (sortKey === "id") {
      return compareValues(a.id, b.id, dir);
    }
    if (sortKey === "catalogo") {
      return compareValues(catalogLabel(a.catalogId), catalogLabel(b.catalogId), dir);
    }
    if (sortKey === "descripcion") {
      return compareValues(a.description, b.description, dir);
    }
    if (sortKey === "productos") {
      return compareValues(getProductosDeCategoria(a).length, getProductosDeCategoria(b).length, dir);
    }
    return compareValues(a.label, b.label, dir);
  });

  return items;
}

function categoriaRowsHtml(items: CategoryDefinition[]): string {
  if (items.length === 0) {
    return `<tr><td colspan="5" class="cell-muted">No hay categorías que coincidan con “${escapeHtml(searchQuery)}”.</td></tr>`;
  }

  const catalogs = catalogConfig?.catalogs ?? [];

  return items
    .map((category) => {
      const catalog = catalogs.find((cat) => cat.id === category.catalogId);
      const productosCount = getProductosDeCategoria(category).length;
      return `
      <tr data-id="${escapeHtml(category.id)}" data-row>
        <td><strong>${escapeHtml(category.label)}</strong></td>
        <td class="catalogos-table__desc">${escapeHtml(category.description || "—")}</td>
        <td><span class="cell-muted">${escapeHtml(catalog?.label ?? category.catalogId)}</span></td>
        <td><span class="cell-muted">${escapeHtml(category.id)}</span></td>
        <td><span class="cell-muted">${productosCount} producto${productosCount === 1 ? "" : "s"}</span></td>
      </tr>`;
    })
    .join("");
}

function updateRows(panel: HTMLElement): void {
  const tbody = panel.querySelector<HTMLTableSectionElement>("tbody");
  if (!tbody) return;

  const allItems = activeTab === "catalogo" ? getCatalogosOrdenados() : getCategoriasOrdenadas();
  const pageItems = pageSlice(CATALOGOS_PAG_KEY, allItems);

  tbody.innerHTML = activeTab === "catalogo" ? catalogoRowsHtml(pageItems as CatalogDefinition[]) : categoriaRowsHtml(pageItems as CategoryDefinition[]);

  const pagerEl = panel.querySelector<HTMLElement>("[data-catalogos-pager]");
  if (pagerEl) {
    renderPagination(pagerEl, CATALOGOS_PAG_KEY, allItems.length, () => {
      const pageAll = activeTab === "catalogo" ? getCatalogosOrdenados() : getCategoriasOrdenadas();
      const pageRows = pageSlice(CATALOGOS_PAG_KEY, pageAll);
      tbody.innerHTML = activeTab === "catalogo" ? catalogoRowsHtml(pageRows as CatalogDefinition[]) : categoriaRowsHtml(pageRows as CategoryDefinition[]);
      wireRows(tbody);
    });
  }

  wireRows(tbody);
}

function wireRows(tbody: HTMLTableSectionElement): void {
  tbody.querySelectorAll<HTMLTableRowElement>("tr[data-row]").forEach((row) => {
    row.addEventListener("click", (event) => {
      if (event.shiftKey || event.ctrlKey) return; // selección múltiple
      const id = row.dataset.id;
      if (!id) return;

      if (activeTab === "catalogo") {
        const catalog = catalogConfig?.catalogs.find((entry) => entry.id === id);
        if (catalog) openCatalogoModal(catalog);
      } else {
        const category = catalogConfig?.categories.find((entry) => entry.id === id);
        if (category) void editarCategoria(category);
      }
    });

    row.addEventListener("contextmenu", (event) => {
      const id = row.dataset.id;
      if (!id) return;
      abrirMenuContextual(event, id);
    });

    // Selección múltiple (marquesina, Ctrl+clic, Shift+clic, barra de acciones).
    attachSelectableRow(row, () => {
      const id = row.dataset.id;
      if (!id) return;
      if (activeTab === "catalogo") {
        ejecutarBorradoCatalogo(id);
      } else {
        ejecutarBorradoCategoria(id);
      }
    });
  });
}

function abrirMenuContextual(event: MouseEvent, id: string): void {
  event.preventDefault();
  event.stopPropagation();

  if (!catalogConfig) return;

  if (activeTab === "catalogo") {
    const catalog = catalogConfig.catalogs.find((entry) => entry.id === id);
    if (!catalog) return;
    const productosCount = getProductosDeCatalogo(catalog).length;

    const items: ContextMenuItem[] = [
      {
        label: "Editar catálogo",
        icon: "gear",
        onClick: () => void editarCatalogo(catalog),
      },
      {
        label: `Ver productos vinculados (${productosCount})`,
        icon: "box",
        onClick: () => abrirProductosVinculados(catalog.id, "catalogo"),
      },
      { separator: true },
      {
        label: "Eliminar catálogo",
        icon: "close",
        danger: true,
        onClick: () => void eliminarCatalogo(catalog.id),
      },
    ];

    openContextMenu({ x: event.clientX, y: event.clientY, items });
    return;
  }

  const category = catalogConfig.categories.find((entry) => entry.id === id);
  if (!category) return;
  const productosCount = getProductosDeCategoria(category).length;

  const items: ContextMenuItem[] = [
    {
      label: "Editar categoría",
      icon: "gear",
      onClick: () => void editarCategoria(category),
    },
    {
      label: `Ver productos vinculados (${productosCount})`,
      icon: "box",
      onClick: () => abrirProductosVinculados(category.id, "categoria"),
    },
    { separator: true },
    {
      label: "Eliminar categoría",
      icon: "close",
      danger: true,
      onClick: () => void eliminarCategoria(category.id),
    },
  ];

  openContextMenu({ x: event.clientX, y: event.clientY, items });
}

function abrirProductosVinculados(id: string, tipo: "catalogo" | "categoria"): void {
  if (!catalogConfig) return;

  const titulo =
    tipo === "catalogo"
      ? (catalogConfig.catalogs.find((c) => c.id === id)?.label ?? id)
      : (catalogConfig.categories.find((c) => c.id === id)?.label ?? id);

  const categoria =
    tipo === "categoria"
      ? catalogConfig.categories.find((c) => c.id === id)
      : undefined;

  const productos =
    tipo === "catalogo"
      ? getCatalogo().filter((p) => {
          const raw = p.catalog ?? p.catalogo ?? p.catalogue;
          return typeof raw === "string" && (raw === id || raw === titulo);
        })
      : categoria
        ? getProductosDeCategoria(categoria)
        : [];

  const itemsHtml =
    productos.length > 0
      ? `<ul class="vinculados-list">${productos.map((product) => productoRowHtml(product)).join("")}</ul>`
      : `<div class="vinculados-modal__empty">
          <span class="vinculados-modal__empty-title">Sin productos vinculados</span>
          <span class="vinculados-modal__empty-text">Aún no hay productos asignados a “${escapeHtml(titulo)}”. Puedes asignarlos desde la sección Productos.</span>
        </div>`;

  const overlay = document.createElement("div");
  overlay.className = "precio-dialog catalogo-editor";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", `Productos vinculados a ${titulo}`);

  overlay.innerHTML = `
    <div class="precio-dialog__panel precio-dialog__panel--vinculados">
      <header class="precio-dialog__header vinculados-modal__header">
        <div class="precio-dialog__head">
          <h3 class="precio-dialog__title">Productos vinculados</h3>
          <p class="precio-dialog__product" title="${escapeHtml(id)}">${escapeHtml(titulo)} · ${productos.length} producto${productos.length === 1 ? "" : "s"}</p>
        </div>
        <button type="button" class="app-close-btn precio-dialog__close" data-close aria-label="Cerrar" title="Cerrar">
          ${renderIcon("x", { size: 18 })}
        </button>
      </header>

      <div class="precio-dialog__body precio-dialog__body--vinculados">
        ${itemsHtml}
      </div>

      <footer class="vinculados-modal__footer">
        Los precios y datos se editan desde la sección Productos.
      </footer>
    </div>
  `;

  const close = (): void => {
    void animateModalOut(overlay, ".precio-dialog__panel").then(() => overlay.remove());
    document.removeEventListener("keydown", handleKey);
  };
  const handleKey = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  };

  overlay.querySelector("[data-close]")?.addEventListener("click", close);
  let pressOnBackdrop = false;
  overlay.addEventListener("pointerdown", (event) => {
    pressOnBackdrop = event.target === overlay;
  });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay && pressOnBackdrop) close();
  });
  document.addEventListener("keydown", handleKey);

  document.body.appendChild(overlay);
  animateModalIn(overlay, ".precio-dialog__panel");
}

function updateSortHeaders(panel: HTMLElement): void {
  panel.querySelectorAll<HTMLButtonElement>("[data-sort]").forEach((btn) => {
    const key = btn.dataset.sort as SortKey;
    const active = sortKey === key;
    btn.classList.toggle("is-active", active);
    btn.setAttribute(
      "aria-sort",
      active ? (sortDir === "asc" ? "ascending" : "descending") : "none",
    );
    const icon = btn.querySelector<HTMLElement>(".data-table__sort-icon");
    if (icon) {
      icon.textContent = active ? (sortDir === "asc" ? "▲" : "▼") : "";
    }
  });
}


function wireSort(panel: HTMLElement): void {
  panel.querySelectorAll<HTMLButtonElement>("[data-sort]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.sort as SortKey;
      if (sortKey === key) {
        sortDir = sortDir === "asc" ? "desc" : "asc";
      } else {
        sortKey = key;
        sortDir = "asc";
      }
      resetPage(CATALOGOS_PAG_KEY);
      updateSortHeaders(panel);
      updateRows(panel);
    });
  });
  updateSortHeaders(panel);
}

function renderSection(panel: HTMLElement): void {
  if (!catalogConfig) {
    panel.innerHTML = `
      ${renderLoadingState("Cargando catálogos y categorías…")}`;
    return;
  }

  panel.innerHTML = `
    <div class="catalogos">
      <div class="catalogos-table-wrap">
        <div class="data-table-wrap">
          <table class="data-table">
            <thead><tr>${catalogosThead()}</tr></thead>
            <tbody></tbody>
          </table>
        </div>
      </div>
      <div class="pagination-anchor" data-catalogos-pager></div>
    </div>`;

  setBulkActions("catalogos", []);

  wireSort(panel);
  updateRows(panel);
}

function buildSearch(): void {
  const input = document.getElementById("catalogos-search") as HTMLInputElement | null;
  if (!input || input.dataset.wired) return;
  input.dataset.wired = "true";

  const panel = document.getElementById(PANEL_ID);

  const actualizarClear = (): void => {
    const clearBtn = document.querySelector<HTMLButtonElement>('[data-clear="catalogos-search"]');
    if (!clearBtn) return;
    clearBtn.classList.toggle("is-visible", Boolean(input.value.length));
  };

  input.value = searchQuery;
  input.addEventListener("input", () => {
    searchQuery = input.value;
    resetPage(CATALOGOS_PAG_KEY);
    if (panel) updateRows(panel);
    actualizarClear();
  });

  document
    .querySelector<HTMLButtonElement>('[data-clear="catalogos-search"]')
    ?.addEventListener("click", () => {
      input.value = "";
      searchQuery = "";
      resetPage(CATALOGOS_PAG_KEY);
      if (panel) updateRows(panel);
      actualizarClear();
      input.focus();
    });

  actualizarClear();
}

function wireToolbar(): void {
  if (!toolbarWired) {
    toolbarWired = true;
    document
      .querySelector<HTMLButtonElement>('[data-action="catalogos-nuevo"]')
      ?.addEventListener("click", () => void nuevoItem());
  }
}

function actualizarNuevoBtn(): void {
  const label = document.querySelector<HTMLElement>("[data-catalogos-nuevo-label]");
  if (label) {
    label.textContent = "Nuevo catálogo";
  }
}

function promptCatalogo(
  catalogo: CatalogDefinition | null,
): Promise<{ id: string; label: string } | null> {
  const esNuevo = !catalogo;
  const nombreInicial = catalogo?.label ?? "";

  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "precio-dialog catalogo-editor";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", esNuevo ? "Nuevo catálogo" : "Editar catálogo");

    overlay.innerHTML = `
      <div class="precio-dialog__panel">
        <header class="precio-dialog__header">
          <div class="precio-dialog__icon" aria-hidden="true">${renderIcon("box", { size: 20 })}</div>
          <div class="precio-dialog__head">
            <h3 class="precio-dialog__title">${esNuevo ? "Nuevo catálogo" : "Editar catálogo"}</h3>
            <p class="precio-dialog__product" title="${escapeHtml(catalogo?.id ?? "")}">${esNuevo ? "Agrupa tus productos en un nuevo catálogo." : "Actualiza el nombre de este catálogo."}</p>
          </div>
          <button type="button" class="app-close-btn precio-dialog__close" data-cancel aria-label="Cerrar" title="Cerrar">
            ${renderIcon("x", { size: 18 })}
          </button>
        </header>

        <div class="precio-dialog__body">
          <div class="precio-dialog__field">
            <div class="precio-dialog__label-row">
              <label class="precio-dialog__label" for="catalogo-nombre-input">Nombre del catálogo</label>
              ${hintIcon('El ID se genera automáticamente desde el nombre (ej. "tostadores-de-cafe").')}
            </div>
            <input
              id="catalogo-nombre-input"
              class="editar-producto__input"
              type="text"
              value="${escapeHtml(nombreInicial)}"
              placeholder="Ej. Tostadores de café"
              maxlength="120"
              autocomplete="off"
            />
          </div>
        </div>

        <footer class="precio-dialog__footer">
          <button type="button" class="btn btn--secondary" data-cancel>Cancelar</button>
          <button type="button" class="btn btn--primary" data-ok>
            ${renderIcon("check", { size: 16 })} ${esNuevo ? "Crear" : "Guardar"}
          </button>
        </footer>
      </div>
    `;

    const input = overlay.querySelector<HTMLInputElement>("#catalogo-nombre-input")!;
    const okBtn = overlay.querySelector<HTMLButtonElement>("[data-ok]")!;

    let resolved = false;
    const cerrar = (value: { id: string; label: string } | null): void => {
      if (resolved) return;
      resolved = true;
      void animateModalOut(overlay, ".precio-dialog__panel").then(() => overlay.remove());
      document.removeEventListener("keydown", onKey);
      resolve(value);
    };

    const guardar = (): void => {
      const label = input.value.trim();
      if (!label) {
        showToast({
          title: "Falta el nombre",
          message: "Escribe el nombre del catálogo (ej. Tostadores de café).",
          tone: "warning",
        });
        return;
      }

      const id = slugify(label);
      if (!id) {
        showToast({
          title: "Nombre inválido",
          message: "Usa letras o números para el nombre del catálogo.",
          tone: "warning",
        });
        return;
      }

      if (esNuevo && catalogConfig?.catalogs.some((entry) => entry.id === id)) {
        showToast({
          title: "Catálogo duplicado",
          message: `Ya existe un catálogo con el ID "${id}".`,
          tone: "warning",
        });
        return;
      }

      // En edición se conserva el ID original para no romper las referencias
      // de los productos ni de las categorías.
      cerrar({ id: esNuevo ? id : catalogo!.id, label });
    };

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        cerrar(null);
      } else if (event.key === "Enter") {
        event.preventDefault();
        guardar();
      }
    };

    okBtn.addEventListener("click", guardar);
    overlay.querySelectorAll<HTMLButtonElement>("[data-cancel]").forEach((btn) =>
      btn.addEventListener("click", () => cerrar(null)),
    );
    let pressOnBackdrop = false;
    overlay.addEventListener("pointerdown", (event) => {
      pressOnBackdrop = event.target === overlay;
    });
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay && pressOnBackdrop) cerrar(null);
    });
    document.addEventListener("keydown", onKey);

    document.body.appendChild(overlay);
    animateModalIn(overlay, ".precio-dialog__panel");
    input.focus();
    input.select();
  });
}

function promptCategoria(
  categoria: CategoryDefinition | null,
  catalogs: CatalogDefinition[],
): Promise<{ id: string; catalogId: string; label: string; description: string } | null> {
  const esNuevo = !categoria;
  const nombreInicial = categoria?.label ?? "";
  const descripcionInicial = categoria?.description ?? "";
  const catalogIdInicial = categoria?.catalogId ?? catalogs[0]?.id ?? "";

  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "precio-dialog catalogo-editor";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", esNuevo ? "Nueva categoría" : "Editar categoría");

    overlay.innerHTML = `
      <div class="precio-dialog__panel">
        <header class="precio-dialog__header">
          <div class="precio-dialog__icon" aria-hidden="true">${renderIcon("clipboardList", { size: 20 })}</div>
          <div class="precio-dialog__head">
            <h3 class="precio-dialog__title">${esNuevo ? "Nueva categoría" : "Editar categoría"}</h3>
            <p class="precio-dialog__product" title="${escapeHtml(categoria?.id ?? "")}">${esNuevo ? "Organiza los productos dentro de un catálogo." : "Actualiza la información y el catálogo de esta categoría."}</p>
          </div>
          <button type="button" class="app-close-btn precio-dialog__close" data-cancel aria-label="Cerrar" title="Cerrar">
            ${renderIcon("x", { size: 18 })}
          </button>
        </header>

        <div class="precio-dialog__body">
          <div class="precio-dialog__field">
            <div class="precio-dialog__label-row">
              <label class="precio-dialog__label" for="categoria-nombre-input">Nombre de la categoría</label>
              ${hintIcon("El ID se genera automáticamente desde el nombre.")}
            </div>
            <input
              id="categoria-nombre-input"
              class="editar-producto__input"
              type="text"
              value="${escapeHtml(nombreInicial)}"
              placeholder="Ej. Línea TLC"
              maxlength="120"
              autocomplete="off"
            />
          </div>
          <div class="precio-dialog__field">
            <label class="precio-dialog__label" for="categoria-desc-input">Descripción (opcional)</label>
            <input
              id="categoria-desc-input"
              class="editar-producto__input"
              type="text"
              value="${escapeHtml(descripcionInicial)}"
              placeholder="Breve descripción"
              maxlength="300"
              autocomplete="off"
            />
          </div>
          <div class="precio-dialog__field">
            <label class="precio-dialog__label">Catálogo</label>
            <div data-categoria-catalogo-wrap></div>
          </div>
        </div>

        <footer class="precio-dialog__footer">
          <button type="button" class="btn btn--secondary" data-cancel>Cancelar</button>
          <button type="button" class="btn btn--primary" data-ok>
            ${renderIcon("check", { size: 16 })} ${esNuevo ? "Crear" : "Guardar"}
          </button>
        </footer>
      </div>
    `;

    const catalogoField = createSelectField({
      options: catalogs.map((c) => ({ value: c.id, label: c.label })),
      value: catalogIdInicial,
      ariaLabel: "Catálogo",
      onChange: () => {},
    });
    overlay
      .querySelector<HTMLElement>("[data-categoria-catalogo-wrap]")
      ?.appendChild(catalogoField.root);

    const nameInput = overlay.querySelector<HTMLInputElement>("#categoria-nombre-input")!;
    const descInput = overlay.querySelector<HTMLInputElement>("#categoria-desc-input")!;
    const okBtn = overlay.querySelector<HTMLButtonElement>("[data-ok]")!;

    let resolved = false;
    const cerrar = (
      value: { id: string; catalogId: string; label: string; description: string } | null,
    ): void => {
      if (resolved) return;
      resolved = true;
      catalogoField.destroy();
      void animateModalOut(overlay, ".precio-dialog__panel").then(() => overlay.remove());
      document.removeEventListener("keydown", onKey);
      resolve(value);
    };

    const guardar = (): void => {
      const label = nameInput.value.trim();
      if (!label) {
        showToast({
          title: "Falta el nombre",
          message: "Escribe el nombre de la categoría.",
          tone: "warning",
        });
        return;
      }

      const id = slugify(label);
      if (!id) {
        showToast({
          title: "Nombre inválido",
          message: "Usa letras o números para el nombre de la categoría.",
          tone: "warning",
        });
        return;
      }

      const catalogId = catalogoField.getValue();
      if (!catalogs.some((c) => c.id === catalogId)) {
        showToast({
          title: "Elige un catálogo",
          message: "Selecciona el catálogo al que pertenece la categoría.",
          tone: "warning",
        });
        return;
      }

      if (esNuevo && catalogConfig?.categories.some((entry) => entry.id === id)) {
        showToast({
          title: "Categoría duplicada",
          message: `Ya existe una categoría con el ID "${id}".`,
          tone: "warning",
        });
        return;
      }

      // En edición se conserva el ID original para no romper las referencias
      // de los productos asignados a esta categoría.
      cerrar({
        id: esNuevo ? id : categoria!.id,
        catalogId,
        label,
        description: descInput.value.trim(),
      });
    };

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        cerrar(null);
      }
    };

    okBtn.addEventListener("click", guardar);
    overlay.querySelectorAll<HTMLButtonElement>("[data-cancel]").forEach((btn) =>
      btn.addEventListener("click", () => cerrar(null)),
    );
    let pressOnBackdrop = false;
    overlay.addEventListener("pointerdown", (event) => {
      pressOnBackdrop = event.target === overlay;
    });
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay && pressOnBackdrop) cerrar(null);
    });
    document.addEventListener("keydown", onKey);
    nameInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        guardar();
      }
    });
    descInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        guardar();
      }
    });

    document.body.appendChild(overlay);
    animateModalIn(overlay, ".precio-dialog__panel");
    nameInput.focus();
    nameInput.select();
  });
}

async function nuevoItem(): Promise<void> {
  if (!catalogConfig) return;

  const nuevo = await promptCatalogo(null);
  if (!nuevo) return;
  agregarCatalogo(nuevo.label);
}

function agregarCatalogo(label: string): void {
  if (!catalogConfig) return;
  const id = slugify(label);
  if (catalogConfig.catalogs.some((entry) => entry.id === id)) {
    showToast({
      title: "Catálogo duplicado",
      message: `Ya existe un catálogo con el ID "${id}".`,
      tone: "warning",
    });
    return;
  }

  catalogConfig = {
    ...catalogConfig,
    catalogs: [{ id, label }, ...catalogConfig.catalogs],
  };
  const panel = document.getElementById(PANEL_ID);
  if (panel) renderSection(panel);
  void guardarCatalogConfig();
}

async function editarCatalogo(catalogo: CatalogDefinition): Promise<void> {
  if (!catalogConfig) return;
  const result = await promptCatalogo(catalogo);
  if (!result) return;

  catalogConfig = {
    ...catalogConfig,
    catalogs: catalogConfig.catalogs.map((entry) =>
      entry.id === result.id ? { ...entry, label: result.label } : entry,
    ),
  };
  const panel = document.getElementById(PANEL_ID);
  if (panel) renderSection(panel);
  void guardarCatalogConfig();
}

async function eliminarCatalogo(id: string): Promise<void> {
  if (!catalogConfig) return;
  const catalogo = catalogConfig.catalogs.find((entry) => entry.id === id);
  if (!catalogo) return;

  const categoriasAfectadas = catalogConfig.categories.filter(
    (category) => category.catalogId === id,
  ).length;
  const productosAfectados = getProductosDeCatalogo(catalogo).length;

  const confirmed = await showConfirmDialog({
    title: "Eliminar catálogo",
    message: `¿Eliminar "${catalogo.label}"?${
      categoriasAfectadas > 0
        ? ` También se eliminarán sus ${categoriasAfectadas} categoría(s).`
        : ""
    }${
      productosAfectados > 0
        ? ` ${productosAfectados} producto(s) quedarán sin un catálogo válido.`
        : ""
    } Esta acción se aplica en la web y otras instalaciones.`,
    confirmText: "Sí, eliminar",
    tone: "danger",
  });
  if (!confirmed) return;

  ejecutarBorradoCatalogo(id);
}

/** Borrado sin confirmación (usado por la selección múltiple). */
function ejecutarBorradoCatalogo(id: string): void {
  if (!catalogConfig) return;
  const catalogo = catalogConfig.catalogs.find((entry) => entry.id === id);
  if (!catalogo) return;

  if (catalogConfig.catalogs.length <= 1) {
    showToast({
      title: "Sin catálogos",
      message: "Debe existir al menos un catálogo.",
      tone: "warning",
    });
    return;
  }

  catalogConfig = {
    catalogs: catalogConfig.catalogs.filter((entry) => entry.id !== id),
    categories: catalogConfig.categories.filter(
      (category) => category.catalogId !== id,
    ),
  };
  const panel = document.getElementById(PANEL_ID);
  if (panel) renderSection(panel);
  void guardarCatalogConfig();
}

function agregarCategoria(label: string, description: string, catalogId: string): void {
  if (!catalogConfig) return;
  const id = slugify(label);
  if (catalogConfig.categories.some((entry) => entry.id === id)) {
    showToast({
      title: "Categoría duplicada",
      message: `Ya existe una categoría con el ID "${id}".`,
      tone: "warning",
    });
    return;
  }

  catalogConfig = {
    ...catalogConfig,
    categories: [{ id, catalogId, label, description }, ...catalogConfig.categories],
  };
  const panel = document.getElementById(PANEL_ID);
  if (panel) renderSection(panel);
  void guardarCatalogConfig();
}

async function editarCategoria(categoria: CategoryDefinition): Promise<void> {
  if (!catalogConfig) return;
  const result = await promptCategoria(categoria, catalogConfig.catalogs);
  if (!result) return;

  catalogConfig = {
    ...catalogConfig,
    categories: catalogConfig.categories.map((entry) =>
      entry.id === result.id
        ? { ...entry, label: result.label, description: result.description, catalogId: result.catalogId }
        : entry,
    ),
  };
  const panel = document.getElementById(PANEL_ID);
  if (panel) renderSection(panel);
  void guardarCatalogConfig();
}

async function eliminarCategoria(id: string): Promise<void> {
  if (!catalogConfig) return;
  const category = catalogConfig.categories.find((entry) => entry.id === id);
  if (!category) return;
  const productosAfectados = getProductosDeCategoria(category).length;

  const confirmed = await showConfirmDialog({
    title: "Eliminar categoría",
    message: `¿Eliminar la categoría "${category.label}"?${
      productosAfectados > 0
        ? ` ${productosAfectados} producto(s) quedarán sin una categoría válida.`
        : ""
    } Esta acción se aplica en la web y otras instalaciones.`,
    confirmText: "Sí, eliminar",
    tone: "danger",
  });
  if (!confirmed) return;

  ejecutarBorradoCategoria(id);
}

/** Borrado sin confirmación (usado por la selección múltiple). */
function ejecutarBorradoCategoria(id: string): void {
  if (!catalogConfig) return;
  const category = catalogConfig.categories.find((entry) => entry.id === id);
  if (!category) return;

  catalogConfig = {
    ...catalogConfig,
    categories: catalogConfig.categories.filter((entry) => entry.id !== id),
  };
  const panel = document.getElementById(PANEL_ID);
  if (panel) renderSection(panel);
  void guardarCatalogConfig();
}

/**
 * Selector de productos para vincularlos a un catálogo/categoría.
 * Los productos ya vinculados aparecen marcados y deshabilitados.
 */
function abrirSelectorProductos(
  catalogId: string,
  categoryId: string,
  destName: string,
  vinculados: Set<string>,
  onDone: () => void,
): void {
  const overlay = document.createElement("div");
  overlay.className = "precio-dialog catalogo-editor";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", `Añadir productos a ${destName}`);

  const seleccionados = new Set<string>();

  const close = (): void => {
    void animateModalOut(overlay, ".precio-dialog__panel").then(() => overlay.remove());
    document.removeEventListener("keydown", onKey, true);
  };
  // En captura + stopPropagation para que Esc no cierre también el modal de catálogo.
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };

  const actualizarBotonOk = (): void => {
    const okBtn = overlay.querySelector<HTMLButtonElement>("[data-picker-ok]");
    if (!okBtn) return;
    okBtn.disabled = seleccionados.size === 0;
    okBtn.innerHTML = `${renderIcon("add", { size: 14 })} Vincular${seleccionados.size > 0 ? ` (${seleccionados.size})` : ""}`;
  };

  const renderLista = (filtro = ""): void => {
    const q = normalizeText(filtro.trim());
    const productos = getCatalogo().filter((product) => {
      if (!q) return true;
      return [product.name, product.modelo, product.serie].some(
        (value) => typeof value === "string" && normalizeText(value).includes(q),
      );
    });

    const lista = overlay.querySelector<HTMLElement>("[data-picker-list]");
    if (lista) {
      lista.innerHTML =
        productos.length === 0
          ? `<p class="picker-empty">Sin resultados.</p>`
          : productos
              .map((product) => {
                const enDestino = vinculados.has(product.id);
                const checked = seleccionados.has(product.id);
                const metaParts = [
                  productCatalogLabel(product),
                  productCategoryLabel(product),
                ].filter((part) => part && part !== "—");
                const serie =
                  typeof product.serie === "string" &&
                  product.serie.trim() &&
                  product.serie !== "—"
                    ? product.serie.trim()
                    : "";

                // Ya en el destino actual, o vinculado a otra categoría.
                const rawCategoria = String(product.category ?? product.categoria ?? "").trim();
                const badge = enDestino
                  ? "Vinculado"
                  : rawCategoria
                    ? `Vinculado · ${productCategoryLabel(product)}`
                    : "";

                return `
              <label class="picker-row${enDestino ? " is-linked" : ""}">
                <input type="checkbox" data-picker-id="${escapeHtml(product.id)}"${checked ? " checked" : ""}${enDestino ? " disabled" : ""} />
                <span class="picker-row__main">
                  <span class="picker-row__name">${escapeHtml(product.name ?? product.modelo ?? "Sin nombre")}</span>
                  ${metaParts.length > 0 ? `<span class="picker-row__meta">${escapeHtml(metaParts.join(" · "))}</span>` : ""}
                  ${serie ? `<span class="picker-row__serie">Serie ${escapeHtml(serie)}</span>` : ""}
                </span>
                ${badge ? `<span class="picker-row__badge">${escapeHtml(badge)}</span>` : ""}
              </label>`;
              })
              .join("");
    }

    actualizarBotonOk();
  };

  overlay.innerHTML = `
    <div class="precio-dialog__panel picker-panel">
      <header class="precio-dialog__header picker-panel__header">
        <div class="precio-dialog__head">
          <h3 class="precio-dialog__title">Añadir productos</h3>
          <p class="precio-dialog__product" title="${escapeHtml(destName)}">${escapeHtml(destName)}</p>
        </div>
        <button type="button" class="app-close-btn precio-dialog__close" data-close aria-label="Cerrar" title="Cerrar">
          ${renderIcon("x", { size: 18 })}
        </button>
      </header>

      <div class="picker-panel__search">
        <div class="search-field">
          <span class="search-field__icon" aria-hidden="true">${renderIcon("search", { size: 16 })}</span>
          <input type="search" class="search-input" placeholder="Buscar producto…" aria-label="Buscar productos para vincular" data-picker-search autocomplete="off" />
          <button type="button" class="search-field__clear" data-picker-clear aria-label="Limpiar búsqueda" title="Limpiar búsqueda">${renderIcon("x", { size: 16 })}</button>
        </div>
      </div>

      <div class="picker-panel__list" data-picker-list></div>

      <footer class="picker-panel__footer">
        <span class="picker-panel__hint">Los productos vinculados se moverán a este destino.</span>
        <div class="picker-panel__actions">
          <button type="button" class="btn btn--secondary btn--sm" data-close>Cancelar</button>
          <button type="button" class="btn btn--primary btn--sm" data-picker-ok disabled>
            ${renderIcon("add", { size: 14 })} Vincular
          </button>
        </div>
      </footer>
    </div>
  `;

  overlay.querySelector("[data-picker-clear]")?.addEventListener("click", () => {
    const input = overlay.querySelector<HTMLInputElement>("[data-picker-search]")!;
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
  });
  overlay.querySelector<HTMLInputElement>("[data-picker-search]")?.addEventListener("input", (event) => {
    renderLista((event.target as HTMLInputElement).value);
  });

  overlay.querySelector<HTMLElement>("[data-picker-list]")?.addEventListener("change", (event) => {
    const input = (event.target as HTMLElement).closest<HTMLInputElement>("input[data-picker-id]");
    if (!input?.dataset.pickerId) return;
    if (input.checked) {
      seleccionados.add(input.dataset.pickerId);
    } else {
      seleccionados.delete(input.dataset.pickerId);
    }
    actualizarBotonOk();
  });

  overlay.querySelectorAll("[data-close]").forEach((btn) =>
    btn.addEventListener("click", () => close()),
  );

  overlay.querySelector<HTMLButtonElement>("[data-picker-ok]")?.addEventListener("click", () => {
    void (async () => {
      const okBtn = overlay.querySelector<HTMLButtonElement>("[data-picker-ok]");
      if (okBtn) okBtn.disabled = true;

      const ids = [...seleccionados];
      let fallidos = 0;

      for (const id of ids) {
        const result = await actualizarProductoCatalogo(id, {
          catalog: catalogId,
          category: categoryId,
        });
        if (!result.ok) fallidos += 1;
      }

      if (fallidos > 0) {
        showToast({
          title: "Algunos productos no se vincularon",
          message: `${fallidos} de ${ids.length} producto(s) no se pudieron actualizar.`,
          tone: "error",
          icon: "close",
        });
      }

      close();
      onDone();
    })();
  });

  let pressOnBackdrop = false;
  overlay.addEventListener("pointerdown", (event) => {
    pressOnBackdrop = event.target === overlay;
  });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay && pressOnBackdrop) close();
  });
  document.addEventListener("keydown", onKey, true);

  renderLista();
  document.body.appendChild(overlay);
  animateModalIn(overlay, ".precio-dialog__panel");
  overlay.querySelector<HTMLInputElement>("[data-picker-search]")?.focus();
}

/**
 * Modal de configuración de un catálogo: muestra sus categorías y permite
 * gestionarlas (crear/editar/eliminar), además de editar o eliminar el
 * propio catálogo y ver sus productos vinculados.
 */
function openCatalogoModal(catalog: CatalogDefinition): void {
  if (!catalogConfig) return;

  const overlay = document.createElement("div");
  overlay.className = "precio-dialog catalogo-editor";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", `Configuración de ${catalog.label}`);

  const panel = document.createElement("div");
  panel.className = "precio-dialog__panel precio-dialog__panel--catalogo-config";
  overlay.appendChild(panel);

  let catalogoActual = catalog;

  // Panel lateral de productos: null (nada), "__catalogo__" (todo el catálogo),
  // SIN_CATEGORIA (bucket sin categoría) o el id de la categoría seleccionada.
  let seleccion: string | null =
    catalogConfig.categories.find((c) => c.catalogId === catalogoActual.id)?.id ??
    (getProductosSinCategoria(catalogoActual).length > 0 ? SIN_CATEGORIA : null);

  const refreshPanel = (): void => {
    const root = document.getElementById(PANEL_ID);
    if (root) renderSection(root);
  };

  const categoriaSeleccionada = (): CategoryDefinition | undefined =>
    seleccion && seleccion !== "__catalogo__" && seleccion !== SIN_CATEGORIA
      ? catalogConfig?.categories.find(
          (c) => c.id === seleccion && c.catalogId === catalogoActual.id,
        )
      : undefined;

  const productosDelPanel = (): { titulo: string; productos: ProductoCatalogo[] } => {
    if (seleccion === "__catalogo__") {
      return {
        titulo: catalogoActual.label,
        productos: getProductosDeCatalogo(catalogoActual),
      };
    }

    if (seleccion === SIN_CATEGORIA) {
      return {
        titulo: SIN_CATEGORIA_LABEL,
        productos: getProductosSinCategoria(catalogoActual),
      };
    }

    const categoria = categoriaSeleccionada();
    return categoria
      ? { titulo: categoria.label, productos: getProductosDeCategoria(categoria) }
      : { titulo: "", productos: [] };
  };

  const panelProductosHtml = (): string => {
    if (!seleccion) {
      return `<div class="catalogo-modal__panel-empty">
          <span class="catalogo-modal__panel-empty-text">Selecciona una categoría para ver los productos vinculados.</span>
        </div>`;
    }

    const { titulo, productos } = productosDelPanel();
    const head = `<div class="catalogo-modal__productos-head">
        <p class="catalogo-modal__eyebrow" title="${escapeHtml(titulo)}">${escapeHtml(titulo)} · ${productos.length} producto${productos.length === 1 ? "" : "s"}</p>
        <button type="button" class="catalogo-modal__add-btn" data-agregar-productos title="Añadir productos a este destino">
          ${renderIcon("add", { size: 14 })} Añadir
        </button>
      </div>`;

    if (productos.length === 0) {
      return (
        head +
        `<div class="catalogo-modal__panel-empty">
          <span class="catalogo-modal__panel-empty-text">Sin productos vinculados.</span>
        </div>`
      );
    }

    return (
      head +
      `<div class="catalogo-modal__productos-body">
        <ul class="vinculados-list">${productos
          .map((product) => productoRowHtml(product, { desvincular: true }))
          .join("")}</ul>
      </div>`
    );
  };

  const actualizarSeleccion = (): void => {
    panel.querySelectorAll<HTMLElement>("[data-categoria-row]").forEach((row) => {
      row.classList.toggle("is-selected", row.dataset.categoriaRow === seleccion);
    });

    panel
      .querySelector<HTMLElement>("[data-productos-catalogo]")
      ?.classList.toggle("is-selected", seleccion === "__catalogo__");

    const slot = panel.querySelector<HTMLElement>("[data-productos-panel]");
    if (slot) slot.innerHTML = panelProductosHtml();
  };

  const abrirSelectorProductosPanel = (): void => {
    if (!seleccion) return;

    const categoria = categoriaSeleccionada();
    const destName =
      seleccion === SIN_CATEGORIA
        ? `${catalogoActual.label} · ${SIN_CATEGORIA_LABEL}`
        : categoria
          ? `${catalogoActual.label} · ${categoria.label}`
          : catalogoActual.label;
    const vinculados = new Set(productosDelPanel().productos.map((product) => product.id));

    abrirSelectorProductos(
      catalogoActual.id,
      categoria?.id ?? "",
      destName,
      vinculados,
      () => {
        refreshPanel();
        renderBody();
      },
    );
  };

  const desvincularProducto = async (productId: string): Promise<void> => {
    // En una categoría solo se quita la categoría; en el catálogo se quita todo.
    const campos =
      seleccion === "__catalogo__"
        ? { catalog: "", category: "" }
        : { category: "" };

    const result = await actualizarProductoCatalogo(productId, campos);

    if (!result.ok) {
      showToast({
        title: "No se pudo desvincular",
        message: result.error ?? "Intenta de nuevo.",
        tone: "error",
        icon: "close",
      });
      return;
    }

    refreshPanel();
    renderBody();
  };

  // Delegado: "Añadir" y "Desvincular" se regeneran dentro del panel.
  panel.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;

    if (target?.closest("[data-agregar-productos]")) {
      abrirSelectorProductosPanel();
      return;
    }

    const removeBtn = target?.closest<HTMLElement>("[data-desvincular]");
    if (removeBtn?.dataset.desvincular) {
      void desvincularProducto(removeBtn.dataset.desvincular);
    }
  });

  const renderBody = (): void => {
    if (!catalogConfig) return;

    const categorias = catalogConfig.categories.filter(
      (c) => c.catalogId === catalogoActual.id,
    );
    const productosCount = getProductosDeCatalogo(catalogoActual).length;
    const sinCategoriaCount = getProductosSinCategoria(catalogoActual).length;

    panel.innerHTML = `
      <header class="precio-dialog__header catalogo-modal__header">
        <div class="precio-dialog__head">
          <h3 class="precio-dialog__title">${escapeHtml(catalogoActual.label)}</h3>
          <p class="precio-dialog__product" title="${escapeHtml(catalogoActual.id)}">
            ${productosCount} producto${productosCount === 1 ? "" : "s"} · ${categorias.length} categoría${categorias.length === 1 ? "" : "s"}
          </p>
        </div>
        <button type="button" class="app-close-btn precio-dialog__close" data-close aria-label="Cerrar" title="Cerrar">
          ${renderIcon("x", { size: 18 })}
        </button>
      </header>

      <div class="precio-dialog__body precio-dialog__body--catalogo-config catalogo-modal__body">
        <div class="catalogo-modal__toolbar">
          <button type="button" class="catalogo-modal__tab${seleccion === "__catalogo__" ? " is-selected" : ""}" data-productos-catalogo>
            ${renderIcon("box", { size: 15 })} Productos vinculados
            <span class="catalogo-modal__tab-count">${productosCount}</span>
          </button>
          <div class="catalogo-modal__toolbar-actions">
            <button type="button" class="catalogo-modal__action" data-editar-catalogo>
              ${renderIcon("gear", { size: 15 })} Editar catálogo
            </button>
            <button type="button" class="catalogo-modal__action catalogo-modal__action--danger" data-eliminar-catalogo>
              ${renderIcon("close", { size: 15 })} Eliminar catálogo
            </button>
          </div>
        </div>

        <section class="catalogo-modal__main">
          <div class="catalogo-modal__main-head">
            <p class="catalogo-modal__eyebrow">Categorías · ${categorias.length}</p>
            <button type="button" class="btn btn--secondary btn--sm" data-nueva-categoria>
              ${renderIcon("add", { size: 14 })} Nueva categoría
            </button>
          </div>
          ${
            categorias.length === 0 && sinCategoriaCount === 0
              ? `<div class="catalogo-modal__empty">
                   <span class="catalogo-modal__empty-title">Sin categorías</span>
                   <span class="catalogo-modal__empty-text">Crea la primera categoría para organizar los productos de este catálogo.</span>
                 </div>`
              : `<ul class="catalogo-modal__list">
                  ${categorias
                    .map((cat) => {
                      const catProductos = getProductosDeCategoria(cat).length;
                      return `
                    <li class="catalogo-modal__row${seleccion === cat.id ? " is-selected" : ""}" data-categoria-row="${escapeHtml(cat.id)}">
                      <button type="button" class="catalogo-modal__row-main" data-seleccionar-categoria="${escapeHtml(cat.id)}" title="Ver productos vinculados">
                        <span class="catalogo-modal__row-title">${escapeHtml(cat.label)}</span>
                        <span class="catalogo-modal__row-desc">${escapeHtml(cat.description || "Sin descripción")}</span>
                      </button>
                      <span class="catalogo-modal__row-count">${catProductos} producto${catProductos === 1 ? "" : "s"}</span>
                      <div class="catalogo-modal__row-actions">
                        <button type="button" class="catalogo-modal__icon-btn" data-editar-categoria="${escapeHtml(cat.id)}" aria-label="Editar ${escapeHtml(cat.label)}" title="Editar">
                          ${renderIcon("gear", { size: 15 })}
                        </button>
                        <button type="button" class="catalogo-modal__icon-btn catalogo-modal__icon-btn--danger" data-eliminar-categoria="${escapeHtml(cat.id)}" aria-label="Eliminar ${escapeHtml(cat.label)}" title="Eliminar">
                          ${renderIcon("close", { size: 15 })}
                        </button>
                      </div>
                    </li>`;
                    })
                    .join("")}
                  ${sinCategoriaCount > 0
                    ? `<li class="catalogo-modal__row${seleccion === SIN_CATEGORIA ? " is-selected" : ""}" data-categoria-row="${SIN_CATEGORIA}">
                      <button type="button" class="catalogo-modal__row-main" data-seleccionar-sin-categoria title="Ver productos sin categoría">
                        <span class="catalogo-modal__row-title">${SIN_CATEGORIA_LABEL}</span>
                        <span class="catalogo-modal__row-desc">Productos del catálogo sin categoría asignada.</span>
                      </button>
                      <span class="catalogo-modal__row-count">${sinCategoriaCount} producto${sinCategoriaCount === 1 ? "" : "s"}</span>
                    </li>`
                    : ""}
                </ul>`
          }
        </section>

        <section class="catalogo-modal__productos">
          <div class="catalogo-modal__productos-inner" data-productos-panel>
            ${panelProductosHtml()}
          </div>
        </section>
      </div>
    `;

    panel.querySelector("[data-close]")?.addEventListener("click", close);
    panel
      .querySelector<HTMLButtonElement>("[data-editar-catalogo]")
      ?.addEventListener("click", () => void editarCatalogoYRefrescar());
    panel
      .querySelector<HTMLButtonElement>("[data-productos-catalogo]")
      ?.addEventListener("click", () => {
        seleccion = "__catalogo__";
        actualizarSeleccion();
      });
    panel
      .querySelector<HTMLButtonElement>("[data-eliminar-catalogo]")
      ?.addEventListener("click", () => void eliminarCatalogoYRefrescar());
    panel
      .querySelector<HTMLButtonElement>("[data-nueva-categoria]")
      ?.addEventListener("click", () => void nuevaCategoria());
    panel.querySelectorAll<HTMLButtonElement>("[data-seleccionar-categoria]").forEach((btn) =>
      btn.addEventListener("click", () => {
        const categoryId = btn.dataset.seleccionarCategoria;
        if (categoryId) {
          seleccion = categoryId;
          actualizarSeleccion();
        }
      }),
    );
    panel
      .querySelector<HTMLButtonElement>("[data-seleccionar-sin-categoria]")
      ?.addEventListener("click", () => {
        seleccion = SIN_CATEGORIA;
        actualizarSeleccion();
      });
    panel.querySelectorAll<HTMLButtonElement>("[data-editar-categoria]").forEach((btn) =>
      btn.addEventListener("click", () => void editarCategoriaModal(btn.dataset.editarCategoria!)),
    );
    panel.querySelectorAll<HTMLButtonElement>("[data-eliminar-categoria]").forEach((btn) =>
      btn.addEventListener("click", () => void eliminarCategoriaModal(btn.dataset.eliminarCategoria!)),
    );
  };

  const editarCatalogoYRefrescar = async (): Promise<void> => {
    const result = await promptCatalogo(catalogoActual);
    if (!result || !catalogConfig) return;

    catalogConfig = {
      ...catalogConfig,
      catalogs: catalogConfig.catalogs.map((entry) =>
        entry.id === result.id ? { ...entry, label: result.label } : entry,
      ),
    };
    catalogoActual = { ...catalogoActual, label: result.label };
    refreshPanel();
    renderBody();
    void guardarCatalogConfig();
  };

  const eliminarCatalogoYRefrescar = async (): Promise<void> => {
    await eliminarCatalogo(catalogoActual.id);
    close();
  };

  const nuevaCategoria = async (): Promise<void> => {
    if (!catalogConfig) return;
    const nueva = await promptCategoria(null, [catalogoActual]);
    if (!nueva) return;
    seleccion = nueva.id;
    agregarCategoria(nueva.label, nueva.description, nueva.catalogId);
    refreshPanel();
    renderBody();
  };

  const editarCategoriaModal = async (id: string): Promise<void> => {
    const category = catalogConfig?.categories.find((c) => c.id === id);
    if (!category) return;
    await editarCategoria(category);
    refreshPanel();
    renderBody();
  };

  const eliminarCategoriaModal = async (id: string): Promise<void> => {
    await eliminarCategoria(id);

    if (seleccion === id) {
      const primera = catalogConfig?.categories.find(
        (c) => c.catalogId === catalogoActual.id,
      );
      seleccion = primera?.id ?? null;
    }

    refreshPanel();
    renderBody();
  };

  const close = (): void => {
    void animateModalOut(overlay, ".precio-dialog__panel").then(() => overlay.remove());
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  };

  document.addEventListener("keydown", onKey);
  renderBody();
  document.body.appendChild(overlay);
  animateModalIn(overlay, ".precio-dialog__panel");

  // Cerrar al hacer clic fuera del panel (en el fondo oscuro).
  let pressOnBackdrop = false;
  overlay.addEventListener("pointerdown", (event) => {
    pressOnBackdrop = event.target === overlay;
  });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay && pressOnBackdrop) {
      close();
    }
  });
}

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

  catalogSaveChain = catalogSaveChain.then(async () => {
    const result = await saveCatalogConfig(snapshot);
    const panel = document.getElementById(PANEL_ID);

    if (result.ok && result.data) {
      savedCatalogConfig = clonarConfig(result.data);

      if (version === catalogConfigVersion) {
        catalogConfig = result.data;
        if (panel) renderSection(panel);
      }
      return;
    }

    if (version === catalogConfigVersion) {
      catalogConfig = savedCatalogConfig
        ? clonarConfig(savedCatalogConfig)
        : catalogConfig;
      if (panel) renderSection(panel);
    }

    showToast({
      title: "No se pudo guardar",
      message: result.error ?? "Sin respuesta de la web. Se restauró la última versión guardada.",
      tone: "error",
      icon: "close",
    });
  }).catch((error) => {
    console.error("[catalogos] Error guardando configuración", error);
  });

  return catalogSaveChain;
}

export async function runCatalogos(): Promise<void> {
  const panel = document.getElementById(PANEL_ID);
  if (!panel) return;

  resetPage(CATALOGOS_PAG_KEY);
  buildSearch();
  wireToolbar();
  actualizarNuevoBtn();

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