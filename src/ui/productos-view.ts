import { renderLoadingState } from "./loading-state";
import { createTabSlider } from "./tab-slider";
import "./precio-editor.css";
import {
  actualizarProductoCatalogo,
  crearProductoCatalogo,
  eliminarProductoCatalogo,
  getCatalogo,
  getPrecioLocal,
  getPrecioUsdLocal,
  getPrecioUsdVariacion,
  getPrecioVariacion,
  getProductDateMs,
  getVariaciones,
  loadCatalogo,
  setPrecioLocal,
  setPrecioUsdLocal,
  startCatalogoLive,
  subscribeCatalogo,
  syncAllPreciosToServer,
  type ProductoCatalogo,
  type ProductoUpdateLocal,
  type ProductoVariacion,
  type PriceSyncResult,
} from "../services/catalog";
import { eliminarImagenesProducto } from "../lib/web-api";
import {
  exportarExcel,
  exportarJson,
  exportarPdf,
  importarExcel,
  importarJson,
} from "./productos-io";
import { renderIcon } from "./icons";
import { showToast } from "./toast";
import { openContextMenu, type ContextMenuItem } from "./context-menu";
import { attachMiddleDelete } from "./middle-delete";
import { attachSelectableRow, setBulkActions, toastResumenBulk, getSelectedRows, borrarSeleccionados } from "./multi-select";
import { showConfirmDialog } from "./confirm-dialog";
import { trapFocus } from "./focus-trap";
import { PRODUCT_COLORS } from "../lib/product-colors";
import { loadCatalogConfig } from "../services/catalog-config";
import { prepararImagenLocal, subirImagenPreparada } from "./image-editor";
import { abrirHistorialProducto } from "./productos-history";
import { editarPreciosVariaciones } from "./productos-precios";
import {
  capitalizeFirst,
  catalogoLabel,
  escapeHtml,
  formatPrecio,
  formatPrecioUsd,
  formatUsdInput,
  formatVisualLabel,
  matchesQuery,
  parseUsdInput,
  productCatalog,
  productCategory,
  productCategoryRaw,
  productName,
  SIN_CATEGORIA_LABEL,
} from "./productos-format";
import {
  createSelectField,
  type SelectField,
  type SelectFieldOption,
} from "./select-field";
import { conLoader } from "./loader";
import { renderRowsChunked, scrollActualContenido } from "./chunk-render";
import { animateModalIn, animateModalOut } from "./motion";
import { sortNewestFirst } from "../lib/recency";

type SortKey = "serie" | "nombre" | "catalogo" | "categoria" | "precio";

function sortValue(p: ProductoCatalogo, key: SortKey): string | number {
  switch (key) {
    case "serie":
      return String(p.serie ?? "");
    case "catalogo":
      return productCatalog(p);
    case "categoria":
      return productCategory(p);
    case "precio":
      return getPrecioLocal(p);
    case "nombre":
    default:
      return productName(p);
  }
}

function sortProducts(
  productos: ProductoCatalogo[],
  key: SortKey | null,
  dir: "asc" | "desc",
): ProductoCatalogo[] {
  if (!key) return sortNewestFirst(productos, getProductDateMs);
  const direction = dir === "asc" ? 1 : -1;
  return [...productos].sort((a, b) => {
    const va = sortValue(a, key);
    const vb = sortValue(b, key);
    if (typeof va === "number" && typeof vb === "number") {
      return (va - vb) * direction;
    }
    const cmp = String(va).localeCompare(String(vb), "es");
    return cmp * direction;
  });
}

async function loadCategoriaOptions(): Promise<
  { id: string; label: string; catalogId: string }[]
> {
  try {
    const config = await loadCatalogConfig();
    return config.categories.map((c) => ({
      id: c.id,
      label: c.label,
      catalogId: c.catalogId,
    }));
  } catch {
    return [];
  }
}

async function loadCatalogoOptions(): Promise<
  { id: string; label: string }[]
> {
  try {
    const config = await loadCatalogConfig();
    return config.catalogs.map((c) => ({
      id: c.id,
      label: c.label,
    }));
  } catch {
    return [];
  }
}

let hasLoaded = false;
let syncing = false;
let searchQuery = "";
let catalogoFiltro = "";
let categoriaFiltro = "";
let sortKey: "serie" | "nombre" | "catalogo" | "categoria" | "precio" | null = null;
let sortDir: "asc" | "desc" = "asc";

/** Bucket de productos sin categoría en los filtros. */
const SIN_CATEGORIA_FILTER = "__sin_categoria__";
/** Categorías de la config, cacheadas para resolver id↔label al filtrar. */
let categoriasCache: { id: string; label: string; catalogId: string }[] = [];

function productRow(p: ProductoCatalogo): string {
  const nombre = escapeHtml(capitalizeFirst(p.name ?? p.modelo ?? "Sin nombre"));
  const serie = escapeHtml(p.serie ?? "");
  const catalogo = escapeHtml(formatVisualLabel(catalogoLabel(p)));
  const categoria = escapeHtml(formatVisualLabel(productCategory(p)));
  const precio = getPrecioLocal(p);
  const precioUsd = getPrecioUsdLocal(p);
  const variaciones = getVariaciones(p);

  const precioHtml =
    variaciones.length > 0
      ? `
      <span class="producto-precios">
        ${variaciones
          .map((variacion, idx) => {
            const vPrice = getPrecioVariacion(p, variacion.id);
            const vPriceUsd = getPrecioUsdVariacion(p, variacion.id);
            return `
              <span class="producto-precios__item" data-variacion-id="${escapeHtml(variacion.id)}" data-variacion-name="${escapeHtml(variacion.name)}" data-variacion-idx="${idx}">
                <span class="producto-precios__label">${escapeHtml(variacion.name)}</span>
                <span class="producto-precios__prices${vPriceUsd > 0 ? "" : " producto-precios__prices--usd-missing"}">
                  <span class="producto-precios__value producto-precios__value--usd">${vPriceUsd > 0 ? formatPrecioUsd(vPriceUsd) : '<span class="precio-usd-vacio">No configurado</span>'}</span>
                  <span class="producto-precios__value">${formatPrecio(vPrice)}</span>
                </span>
              </span>`;
          })
          .join("")}
      </span>`
      : `<span class="product-price-stack${precioUsd > 0 ? "" : " product-price-stack--usd-missing"}">
          <span class="product-price product-price--usd">${precioUsd > 0 ? formatPrecioUsd(precioUsd) : '<span class="precio-usd-vacio">No configurado</span>'}</span>
          <span class="product-price">${formatPrecio(precio)}</span>
        </span>`;

  return `<tr data-id="${escapeHtml(p.id)}">
        <td><span class="cell-muted">${escapeHtml(serie || "—")}</span></td>
        <td><span class="cell-muted">${catalogo}</span></td>
        <td title="${categoria}"><span class="cell-muted">${categoria}</span></td>
        <td>
          <strong title="${nombre}">${nombre}</strong>
        </td>
        <td class="product-price-cell">
          ${precioHtml}
        </td>
      </tr>`;
}

async function updateRows(panel: HTMLElement, productos: ProductoCatalogo[]): Promise<void> {
  const tbody = panel.querySelector<HTMLTableSectionElement>("tbody");
  if (!tbody) return;
  const scrollTop = scrollActualContenido();

  const query = searchQuery.trim().toLowerCase();
  let filtered = productos.filter((product) => matchesQuery(product, query));

  if (catalogoFiltro) {
    filtered = filtered.filter(
      (product) => productCatalog(product) === catalogoFiltro,
    );
  }

  if (categoriaFiltro) {
    filtered = filtered.filter((product) => {
      const raw = productCategoryRaw(product);
      if (categoriaFiltro === SIN_CATEGORIA_FILTER) return raw === "";
      const def = categoriasCache.find((c) => c.id === categoriaFiltro);
      return raw === categoriaFiltro || (def ? raw === def.label : false);
    });
  }

  filtered = sortProducts(filtered, sortKey, sortDir);

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" class="cell-muted">No hay productos que coincidan con “${escapeHtml(searchQuery)}”.</td></tr>`;
    return;
  }

  const rows = filtered.map(productRow);
  const completado = await renderRowsChunked(tbody, rows, 50, scrollTop);
  if (!completado) return;

  tbody.querySelectorAll<HTMLTableRowElement>("tr[data-id]").forEach((row) => {
    row.addEventListener("click", (event) => {
      if (event.shiftKey || event.ctrlKey) return; // selección múltiple
      const id = row.dataset.id;
      if (!id) return;

      const product = productos.find((entry) => entry.id === id);
      if (!product) return;

      event.preventDefault();
      void editarPreciosVariaciones(product);
    });

    attachMiddleDelete(row, () => {
      const id = row.dataset.id;
      if (!id) return;
      const product = productos.find((entry) => entry.id === id);
      if (product) void borrarProducto(product);
    });

    attachSelectableRow(row, () => {
      const id = row.dataset.id;
      if (!id) return;
      const product = productos.find((entry) => entry.id === id);
      if (product) void ejecutarBorradoProducto(product);
    });

    row.addEventListener("contextmenu", (event) => {
      const id = row.dataset.id;
      if (!id) return;

      const product = productos.find((entry) => entry.id === id);
      if (!product) return;

      event.preventDefault();
      event.stopPropagation();

      // Si hay varios productos seleccionados, el menú muestra las mismas
      // opciones masivas que la barra inferior.
      const seleccionados = getSelectedRows();
      if (seleccionados.length > 1) {
        const seleccionadosIds = seleccionados
          .map((row) => row.dataset.id)
          .filter((id): id is string => Boolean(id));
        const seleccionadosProductos = productos.filter((entry) =>
          seleccionadosIds.includes(entry.id),
        );

        openContextMenu({
          x: event.clientX,
          y: event.clientY,
          items: [
            {
              label: `Asignar catálogo/categoría (${seleccionados.length})`,
              icon: "box",
              onClick: () => void asignarCatalogoCategoriaMasivo(seleccionados),
            },
            {
              label: `Agregar variación (${seleccionados.length})`,
              icon: "box",
              onClick: () => void agregarVariaciones(seleccionadosProductos),
            },
            { separator: true },
            {
              label: `Borrar (${seleccionados.length})`,
              icon: "close",
              danger: true,
              onClick: () => void borrarSeleccionados(),
            },
          ],
        });
        return;
      }

      const menuItems: ContextMenuItem[] = [
        {
          label: "Editar producto",
          icon: "gear",
          onClick: () => void editarProducto(product),
        },
        {
          label: "Editar precio",
          icon: "dollarSign",
          onClick: () => void editarPreciosVariaciones(product),
        },
        {
          label: "Historial del producto",
          icon: "history",
          onClick: () => void abrirHistorialProducto(product),
        },
        { separator: true },
        {
          label: "Asignar catálogo/categoría",
          icon: "box",
          onClick: () => void asignarCatalogoCategoriaMasivo([row]),
        },
        {
          label: "Agregar variación",
          icon: "box",
          onClick: () => void agregarVariaciones([product]),
        },
        { separator: true },
        {
          label: "Borrar producto",
          icon: "close",
          danger: true,
          onClick: () => void borrarProducto(product),
        },
      ];

      openContextMenu({ x: event.clientX, y: event.clientY, items: menuItems });
    });
  });

  // Acción masiva de la barra de selección (y del menú contextual múltiple).
  setBulkActions("productos", [
    {
      label: "Asignar catálogo/categoría",
      primary: true,
      onClick: (rows) => void asignarCatalogoCategoriaMasivo(rows),
    },
    {
      label: "Agregar variación",
      onClick: (rows) => {
        const ids = rows.map((row) => row.dataset.id).filter((id): id is string => Boolean(id));
        const targets = getCatalogo().filter((entry) => ids.includes(entry.id));
        void agregarVariaciones(targets);
      },
    },
  ]);
}

function promptCatalogoCategoria(
  catalogs: { id: string; label: string }[],
  categories: { id: string; label: string; catalogId: string }[],
  count: number,
): Promise<{ catalogId: string; categoryId: string } | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "precio-dialog";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Asignar catálogo y categoría");


    overlay.innerHTML = `
      <div class="precio-dialog__panel">
        <header class="precio-dialog__header">
          <div class="precio-dialog__icon" aria-hidden="true">${renderIcon("box", { size: 20 })}</div>
          <div class="precio-dialog__head">
            <h3 class="precio-dialog__title">Asignar catálogo y categoría</h3>
            <p class="precio-dialog__product">${count} producto${count === 1 ? "" : "s"} seleccionado${count === 1 ? "" : "s"}</p>
          </div>
          <button type="button" class="app-close-btn precio-dialog__close" data-bulk-cancel aria-label="Cerrar" title="Cerrar">
            ${renderIcon("x", { size: 18 })}
          </button>
        </header>

        <div class="precio-dialog__body">
          <div class="precio-dialog__field">
            <label class="precio-dialog__label">Catálogo</label>
            <div data-bulk-catalogo-wrap></div>
          </div>
          <div class="precio-dialog__field">
            <label class="precio-dialog__label">Categoría</label>
            <div data-bulk-categoria-wrap></div>
          </div>
        </div>

        <footer class="precio-dialog__footer">
          <button type="button" class="btn btn--secondary" data-bulk-cancel>Cancelar</button>
          <button type="button" class="btn btn--primary" data-bulk-ok>Aplicar</button>
        </footer>
      </div>
    `;

    const getCatOptions = (catId: string) => [
      { value: "", label: SIN_CATEGORIA_LABEL },
      ...categories
        .filter((c) => c.catalogId === catId)
        .map((c) => ({ value: c.id, label: c.label })),
    ];

    const initialCatalogId = catalogs[0]?.id ?? "";
    const initialCategoryOptions = getCatOptions(initialCatalogId);

    const catalogoField = createSelectField({
      options: catalogs.map((c) => ({ value: c.id, label: c.label })),
      value: initialCatalogId,
      ariaLabel: "Catálogo",
      onChange: (catId) => {
        const newCatOpts = getCatOptions(catId);
        categoriaField.setOptions(newCatOpts);
        categoriaField.setValue(newCatOpts[0]?.value ?? "", true);
      },
    });

    const categoriaField = createSelectField({
      options: initialCategoryOptions,
      value: initialCategoryOptions[0]?.value ?? "",
      ariaLabel: "Categoría",
      onChange: () => {},
    });

    overlay.querySelector("[data-bulk-catalogo-wrap]")?.appendChild(catalogoField.root);
    overlay.querySelector("[data-bulk-categoria-wrap]")?.appendChild(categoriaField.root);

    const close = (result: { catalogId: string; categoryId: string } | null): void => {
      catalogoField.destroy();
      categoriaField.destroy();
      void animateModalOut(overlay, ".precio-dialog__panel").then(() => overlay.remove());
      document.removeEventListener("keydown", onKey);
      resolve(result);
    };

    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") close(null);
    };
    document.addEventListener("keydown", onKey);

    overlay
      .querySelectorAll<HTMLButtonElement>("[data-bulk-cancel]")
      .forEach((btn) => btn.addEventListener("click", () => close(null)));
    overlay
      .querySelector<HTMLButtonElement>("[data-bulk-ok]")
      ?.addEventListener("click", () =>
        close({
          catalogId: catalogoField.getValue(),
          categoryId: categoriaField.getValue(),
        }),
      );

    document.body.appendChild(overlay);
    animateModalIn(overlay, ".precio-dialog__panel");
  });
}

/** Asigna catálogo y categoría a los productos seleccionados (selección múltiple). */
async function asignarCatalogoCategoriaMasivo(rows: HTMLElement[]): Promise<void> {
  const ids = rows.map((row) => row.dataset.id).filter((id): id is string => Boolean(id));
  if (ids.length === 0) return;

  const [catalogs, categories] = await Promise.all([
    loadCatalogoOptions(),
    loadCategoriaOptions(),
  ]);

  const seleccion = await promptCatalogoCategoria(catalogs, categories, ids.length);
  if (!seleccion) return;

  const results = await Promise.all(
    ids.map(async (id) => {
      const res = await actualizarProductoCatalogo(id, {
        catalog: seleccion.catalogId,
        category: seleccion.categoryId,
      });
      return res.ok;
    }),
  );

  toastResumenBulk("producto", "productos", "actualizado", "actualizados", results);
}

async function borrarProducto(product: ProductoCatalogo): Promise<void> {
  const nombre = product.name ?? product.modelo ?? "Producto";

  const confirmado = await showConfirmDialog({
    title: "¿Borrar producto?",
    message: `Se eliminará del catálogo “${nombre}” y dejará de estar disponible en la web y la app móvil. Esta acción no se puede deshacer.`,
    confirmText: "Sí, eliminar",
    cancelText: "Cancelar",
    tone: "danger",
  });
  if (!confirmado) return;

  await ejecutarBorradoProducto(product);
}

/** Extrae las URLs de imagen de un producto para limpiar el Blob al borrarlo. */
function urlsDeImagenes(product: ProductoCatalogo): string[] {
  const urls = new Set<string>();
  const images = Array.isArray(product.images) ? product.images : [];

  for (const image of images) {
    if (typeof image === "string") {
      if (image.trim()) urls.add(image.trim());
      continue;
    }
    if (!image || typeof image !== "object") continue;

    const record = image as Record<string, unknown>;
    for (const key of ["carousel", "product"]) {
      const entry = record[key];
      const src =
        typeof entry === "string"
          ? entry
          : entry && typeof entry === "object"
            ? (entry as Record<string, unknown>).src
            : null;
      if (typeof src === "string" && src.trim()) urls.add(src.trim());
    }
  }

  return [...urls];
}

/** Borrado sin confirmación (usado por el borrado múltiple). */
async function ejecutarBorradoProducto(product: ProductoCatalogo): Promise<void> {
  const result = await conLoader(
    eliminarProductoCatalogo(product.id),
    "Eliminando producto…",
  );
  if (!result.ok) {
    showToast({
      title: "Error al borrar",
      message: result.error ?? "No se pudo eliminar el producto.",
      tone: "error",
    });
    return;
  }

  const urls = urlsDeImagenes(product);
  if (urls.length > 0) {
    void eliminarImagenesProducto(urls).catch(() => {
      /* la limpieza de imágenes no debe bloquear el borrado */
    });
  }
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => asString(item)) : [];
}

function asBoolean(value: unknown): boolean {
  return Boolean(value);
}

async function promptEditarProducto(
  product: ProductoCatalogo,
  esNuevo = false,
): Promise<ProductoUpdateLocal | null> {
  const nombre = asString(product.name ?? product.modelo);
  const serie = asString(product.serie);
  const catalogoActual = catalogoLabel(product);
  const categoria = asString(product.categoria ?? product.category);
  const catalogoIdActual = asString(product.catalog ?? product.catalogo ?? product.catalogue);
  const categoriaIdActual = asString(product.category ?? product.categoria);
  const capacidad = asString(product.capacity);
  const descripcion = asString(product.description);
  const descripcionLarga = asString(product.longDescription);
  const specs = asStringArray(product.specs);
  const features = asStringArray(product.features);
  const isOutOfStock = asBoolean(product.isOutOfStock);
  const disableColors = asBoolean(product.disableColors);
  const disabledColors = asStringArray(product.disabledColors);
  const isFeatured = asBoolean(product.isFeatured);
  const precioInicial = getPrecioLocal(product);
  const precioUsdInicial = getPrecioUsdLocal(product);

  const primerImagen = Array.isArray(product.images)
    ? product.images[0]
    : undefined;
  const srcDeVista = (view: unknown): string => {
    if (view && typeof view === "object") {
      const src = (view as Record<string, unknown>).src;
      return typeof src === "string" ? src : "";
    }
    return "";
  };
  const imagenCarousel =
    (primerImagen && typeof primerImagen === "object"
      ? srcDeVista((primerImagen as Record<string, unknown>).carousel)
      : "") || "";
  const imagenProducto =
    (primerImagen && typeof primerImagen === "object"
      ? srcDeVista((primerImagen as Record<string, unknown>).product)
      : "") || imagenCarousel || "";

  const config = await loadCatalogConfig();

  const catalogoOptions = config.catalogs;
  const categoriaOptions = config.categories;

  const catalogoOptionsCompleto = catalogoOptions.some((c) => c.id === catalogoIdActual)
    ? catalogoOptions
    : catalogoIdActual
      ? [{ id: catalogoIdActual, label: catalogoActual }, ...catalogoOptions]
      : catalogoOptions;

  const catalogoSeleccionado = catalogoOptionsCompleto.some((c) => c.id === catalogoIdActual)
    ? catalogoIdActual
    : catalogoOptionsCompleto[0]?.id ?? "";

  const categoriaOptionsCompleto = (catalogId: string, current: string): { id: string; label: string }[] => {
    const lista = categoriaOptions.filter((c) => c.catalogId === catalogId);
    const opciones: { id: string; label: string }[] = [
      { id: "", label: SIN_CATEGORIA_LABEL },
      ...lista,
    ];
    if (current && !opciones.some((o) => o.id === current)) {
      opciones.push({ id: current, label: categoria });
    }
    return opciones;
  };

  const categoriaValida = (catalogId: string, current: string): string => {
    // "Sin categoría" se conserva: no auto-asignamos la primera categoría.
    if (!current) return "";
    const lista = categoriaOptions.filter((c) => c.catalogId === catalogId);
    if (lista.some((c) => c.id === current)) return current;
    // Valor personalizado ajeno a la config: se respeta.
    if (!categoriaOptions.some((c) => c.id === current)) return current;
    // Pertenecía a otro catálogo: cae al bucket "Sin categoría".
    return "";
  };

  const categoriaLabelFor = (value: string): string =>
    value === ""
      ? SIN_CATEGORIA_LABEL
      : categoriaOptions.find((c) => c.id === value)?.label ?? value;

  const catalogoDisplay = catalogoOptionsCompleto.find((c) => c.id === catalogoSeleccionado)?.label ?? catalogoActual;

  const categoriaSeleccionada = categoriaValida(catalogoSeleccionado, categoriaIdActual);
  const categoriaDisplay = categoriaLabelFor(categoriaSeleccionada);

  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "precio-dialog";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute(
      "aria-label",
      `Editar producto ${nombre || "sin nombre"}`,
    );

    let imagenCarouselSel = imagenCarousel;
    let imagenProductoSel = imagenProducto;
    let imagenCambiada = false;
    let dirty = false;
    const pendingImageBlobs: { carousel?: Blob; product?: Blob } = {};

    const marcarDirty = (): void => {
      dirty = true;
    };

    const revocarPreview = (url: string): void => {
      if (url.startsWith("blob:")) URL.revokeObjectURL(url);
    };
    let focusCarousel = { x: 50, y: 50 };
    let focusProduct = { x: 50, y: 50 };
    try {
      const focusDeVista = (view: unknown): { x: number; y: number } => {
        if (view && typeof view === "object") {
          const f = (view as Record<string, unknown>).focus;
          if (f && typeof f === "object") {
            const x = Number((f as Record<string, unknown>).x);
            const y = Number((f as Record<string, unknown>).y);
            if (Number.isFinite(x) && Number.isFinite(y)) {
              return { x: Math.min(100, Math.max(0, x)), y: Math.min(100, Math.max(0, y)) };
            }
          }
        }
        return { x: 50, y: 50 };
      };
      if (primerImagen && typeof primerImagen === "object") {
        const record = primerImagen as Record<string, unknown>;
        focusCarousel = focusDeVista(record.carousel);
        focusProduct = focusDeVista(record.product);
      }
    } catch {
      // valores por defecto
    }

    const textField = (
      id: string,
      label: string,
      value: string,
      maxLength: number,
      multiline = false,
    ): string => `
      <div class="precio-dialog__field" style="gap: 8px;">
        <label class="precio-dialog__label" for="${id}">${label}</label>
        ${multiline
        ? `<textarea id="${id}" class="editar-producto__textarea" maxlength="${maxLength}" rows="3" autocomplete="off">${escapeHtml(value)}</textarea>`
        : `<input id="${id}" class="editar-producto__input" type="text" maxlength="${maxLength}" value="${escapeHtml(value)}" autocomplete="off" />`
      }
      </div>`;

    const listField = (
      id: string,
      label: string,
      items: string[],
      placeholder: string,
    ): string => `
      <div class="precio-dialog__field" style="gap: 8px;">
        <label class="precio-dialog__label" for="${id}">${label}</label>
        <div class="editar-producto__list" data-list="${id}">
          ${items.length === 0
        ? `<div class="editar-producto__list-empty">Sin elementos. Agrega uno abajo.</div>`
        : items
          .map(
            (item, index) => `
                      <div class="editar-producto__list-item">
                        <input type="text" class="editar-producto__input" data-list-input="${id}" data-index="${index}" maxlength="300" value="${escapeHtml(item)}" placeholder="${placeholder}" autocomplete="off" />
                        <button type="button" class="editar-producto__list-remove" data-list-remove="${id}" data-index="${index}" aria-label="Quitar" title="Quitar">${renderIcon("close", { size: 13 })}</button>
                      </div>`,
          )
          .join("")
      }
        </div>
        <button type="button" class="btn btn--secondary btn--sm" data-list-add="${id}">
          ${renderIcon("add", { size: 13 })} Agregar
        </button>
      </div>`;

    const selectField = (
      id: string,
      label: string,
      options: { id: string; label: string }[],
      value: string,
      disabled = false,
    ): string => `
      <div class="precio-dialog__field" style="gap: 8px;">
        <label class="precio-dialog__label" for="${id}">${label}</label>
        <select id="${id}" class="editar-producto__select" ${disabled ? "disabled" : ""}>
          ${options
        .map(
          (option) =>
            `<option value="${escapeHtml(option.id)}"${option.id === value ? " selected" : ""}>${escapeHtml(option.label)}</option>`,
        )
        .join("")}
        </select>
      </div>`;

    const switchField = (
      id: string,
      label: string,
      hint: string,
      checked: boolean,
      tone: "danger" | "accent" | "warning" = "accent",
    ): string => `
      <div class="editar-producto__toggle">
        <div class="editar-producto__toggle-info">
          <p class="editar-producto__toggle-title">${label}</p>
          <p class="editar-producto__toggle-hint">${hint}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked="${checked ? "true" : "false"}"
          id="${id}"
          class="editar-producto__switch editar-producto__switch--${tone}${checked ? " is-on" : ""}"
        >
          <span class="editar-producto__switch-knob"></span>
        </button>
      </div>`;

    overlay.innerHTML = `
      <div class="precio-dialog__panel precio-dialog__panel--editar">
        <header class="precio-dialog__header">
          <div class="precio-dialog__icon" aria-hidden="true">${renderIcon("gear", { size: 20 })}</div>
          <div class="precio-dialog__head">
            <h3 class="precio-dialog__title">${esNuevo ? "Nuevo producto" : "Editar producto"}</h3>
            <p class="precio-dialog__product" title="${escapeHtml(product.id)}">${escapeHtml(esNuevo ? "Se creará al guardar" : product.id)}</p>
          </div>
          <button type="button" class="app-close-btn precio-dialog__close" data-editar-cancel aria-label="Cerrar" title="Cerrar">
            ${renderIcon("x", { size: 18 })}
          </button>
        </header>

        <div class="editar-producto__preview" data-preview>
          <span class="editar-producto__preview-name" data-preview-name>${escapeHtml(capitalizeFirst(nombre) || "Nombre del producto")}</span>
          <span class="editar-producto__preview-chip" data-preview-capacity>${escapeHtml(capacidad || "—")}</span>
          <span class="editar-producto__preview-chip" data-preview-catalog>${escapeHtml(catalogoDisplay)}</span>
          <span class="editar-producto__preview-chip" data-preview-category>${escapeHtml(categoriaDisplay)}</span>
        </div>

        <nav class="editar-producto__tabs" role="tablist" aria-label="Secciones del producto">
          ${[
        ["general", "General"],
        ["estado", "Estado y colores"],
        ["descripcion", "Descripción y ficha técnica"],
        ["variaciones", "Variaciones"],
      ]
        .map(
          ([id, label], i) => `
                <button
                  type="button"
                  class="editar-producto__tab ${i === 0 ? "is-active" : ""}"
                  role="tab"
                  aria-selected="${i === 0 ? "true" : "false"}"
                  data-editar-tab="${id}"
                >${label}</button>`,
        )
        .join("")}
        </nav>

        <div class="precio-dialog__body editar-producto__body">
          <section class="editar-producto__section is-active" data-editar-section="general" role="tabpanel">
            <div class="editar-producto__grid">
              ${textField("editar-nombre", "Nombre", nombre, 160)}
              ${textField("editar-serie", "Serie", serie, 120)}
              ${selectField("editar-catalogo", "Catálogo", catalogoOptionsCompleto, catalogoSeleccionado)}
              ${selectField("editar-categoria", "Categoría", categoriaOptionsCompleto(catalogoSeleccionado, categoriaIdActual), categoriaValida(catalogoSeleccionado, categoriaIdActual))}
              ${textField("editar-capacity", "Capacidad", capacidad, 120)}
              <div class="precio-dialog__field" style="gap: 8px;">
                <label class="precio-dialog__label" for="editar-precio">Precio (CLP)</label>
                <input id="editar-precio" class="editar-producto__input" type="text" inputmode="numeric" autocomplete="off" value="${precioInicial > 0 ? `$ ${precioInicial.toLocaleString("es-CL")}` : "$ 0"}" />
              </div>
              <div class="precio-dialog__field" style="gap: 8px;">
                <label class="precio-dialog__label" for="editar-precio-usd">Precio (USD)</label>
                <input id="editar-precio-usd" class="editar-producto__input" type="text" inputmode="decimal" autocomplete="off" value="${precioUsdInicial > 0 ? formatUsdInput(precioUsdInicial) : ""}" placeholder="0.00" />
              </div>
              <div class="editar-producto__image-field">
                <label class="precio-dialog__label">Imágenes del producto</label>
                <p class="editar-producto__image-help">Puedes usar una imagen distinta para el carrusel (inicio) y para la vista de productos. Se optimizan a WebP.</p>
                <div class="editar-producto__images-grid">
                  <div class="editar-producto__image-card" data-image-card-carousel ${imagenCarousel ? "" : "is-empty"}>
                    <span class="editar-producto__image-label">Carrusel · 5:2</span>
                    <div class="editar-producto__image-preview editar-producto__image-preview--carousel" data-image-preview-carousel ${imagenCarousel ? "" : "hidden"}>
                      <img src="${escapeHtml(imagenCarousel)}" alt="Vista carrusel" data-image-img-carousel />
                      <span class="editar-producto__image-focus-dot" data-focus-dot-carousel style="left:${focusCarousel.x}%;top:${focusCarousel.y}%"></span>
                      <div class="editar-producto__image-overlay">
                        <button type="button" class="editar-producto__image-action" data-editar-imagen-carousel>
                          ${renderIcon("box", { size: 14 })} Cambiar
                        </button>
                        <button type="button" class="editar-producto__image-action editar-producto__image-action--danger" data-editar-imagen-carousel-quitar>
                          ${renderIcon("close", { size: 14 })} Quitar
                        </button>
                      </div>
                    </div>
                    <button type="button" class="editar-producto__image-empty" data-image-empty-carousel ${imagenCarousel ? "hidden" : ""} data-editar-imagen-carousel>
                      <span class="editar-producto__image-empty-icon">${renderIcon("box", { size: 24 })}</span>
                      <span class="editar-producto__image-empty-title">+ Agregar carrusel</span>
                      <span class="editar-producto__image-empty-hint">Portada del inicio</span>
                    </button>
                  </div>
                  <div class="editar-producto__image-card" data-image-card-product ${imagenProducto ? "" : "is-empty"}>
                    <span class="editar-producto__image-label">Producto · 3:2</span>
                    <div class="editar-producto__image-preview" data-image-preview-product ${imagenProducto ? "" : "hidden"}>
                      <img src="${escapeHtml(imagenProducto)}" alt="Vista de producto" data-image-img-product />
                      <span class="editar-producto__image-focus-dot" data-focus-dot-product style="left:${focusProduct.x}%;top:${focusProduct.y}%"></span>
                      <div class="editar-producto__image-overlay">
                        <button type="button" class="editar-producto__image-action" data-editar-imagen-product>
                          ${renderIcon("box", { size: 14 })} Cambiar
                        </button>
                        <button type="button" class="editar-producto__image-action editar-producto__image-action--danger" data-editar-imagen-product-quitar>
                          ${renderIcon("close", { size: 14 })} Quitar
                        </button>
                      </div>
                    </div>
                    <button type="button" class="editar-producto__image-empty" data-image-empty-product ${imagenProducto ? "hidden" : ""} data-editar-imagen-product>
                      <span class="editar-producto__image-empty-icon">${renderIcon("box", { size: 24 })}</span>
                      <span class="editar-producto__image-empty-title">+ Agregar producto</span>
                      <span class="editar-producto__image-empty-hint">Catálogo y ficha</span>
                    </button>
                  </div>
                </div>
                <div class="product-image-save" data-image-save-bar hidden>
                  <span data-image-save-status role="status">Hay cambios de imagen sin guardar.</span>
                  <button type="button" class="btn btn--primary btn--sm" data-save-images>${esNuevo ? "Guardar al crear el producto" : "Guardar imágenes"}</button>
                </div>
                <input type="file" accept="image/*" class="editar-producto__image-input" data-image-input-carousel />
                <input type="file" accept="image/*" class="editar-producto__image-input" data-image-input-product />
              </div>
            </div>
          </section>

          <section class="editar-producto__section" data-editar-section="estado" role="tabpanel">
            <div class="editar-producto__grid">
              <div class="editar-producto__toggles">
                ${switchField("editar-out-of-stock", "Modo Agotado", isOutOfStock ? "El equipo figura con insignia de AGOTADO y no se puede cotizar." : "Marca el equipo como sin stock. Aparecerá con insignia de AGOTADO.", isOutOfStock, "danger")}
                ${switchField("editar-is-featured", "Destacar en Inicio", isFeatured ? "El equipo aparece de forma prioritaria en la sección destacada del Inicio." : "Marca este equipo para mostrarlo prioritariamente en la página de inicio.", isFeatured)}
              </div>
            </div>
            <h4 class="editar-producto__group-heading">Colores disponibles</h4>
            <div class="editar-producto__grid">
              <div class="editar-producto__toggles">
                ${switchField("editar-disable-colors", "Deshabilitar selección de colores", disableColors ? "Los clientes verán el equipo sin selector de color." : "Bloquea el selector de color en la ficha del producto.", disableColors)}
                <div class="editar-producto__swatches-hint" data-colores-deshabilitados ${disableColors ? "" : "hidden"}>
                  La selección de colores está deshabilitada para este producto (metálico).
                </div>
                <div class="editar-producto__swatches" data-swatches ${disableColors ? "hidden" : ""}>
                  ${PRODUCT_COLORS.map((color) => {
      const blocked = disabledColors.includes(color.id);
      return `
                    <button
                      type="button"
                      class="editar-producto__swatch${blocked ? " is-blocked" : ""}"
                      data-swatch="${color.id}"
                      aria-pressed="${blocked ? "true" : "false"}"
                      aria-label="Bloquear ${escapeHtml(color.name)}"
                      title="${escapeHtml(color.name)}"
                    >
                      <span class="editar-producto__swatch-dot" style="background:${color.hex}"></span>
                      <span class="editar-producto__swatch-name">${escapeHtml(color.name)}</span>
                      <span class="editar-producto__swatch-badge" data-swatch-badge>${blocked ? "Bloqueado" : ""}</span>
                    </button>`;
    }).join("")}
                </div>
              </div>
            </div>
          </section>

          <section class="editar-producto__section" data-editar-section="descripcion" role="tabpanel">
            <div class="editar-producto__grid">
              ${textField("editar-description", "Descripción corta", descripcion, 500, true)}
              ${textField("editar-long-description", "Descripción larga", descripcionLarga, 5000, true)}
            </div>
            <h4 class="editar-producto__group-heading">Ficha técnica</h4>
            <div class="editar-producto__grid">
              ${listField("editar-specs", "Especificaciones", specs, "Ej. 1.800 W de potencia")}
              ${listField("editar-features", "Características", features, "Ej. Fácil de limpiar")}
            </div>
          </section>

          <section class="editar-producto__section" data-editar-section="variaciones" role="tabpanel">
            <div class="editar-producto__grid">
              <div class="editar-producto__variaciones" data-variaciones-list></div>
              <button type="button" class="btn btn--secondary btn--sm" data-variaciones-add>
                ${renderIcon("add", { size: 13 })} Agregar variación
              </button>
            </div>
          </section>
        </div>

        <footer class="precio-dialog__footer">
          <button type="button" class="btn btn--secondary" data-editar-cancel>Cancelar</button>
          <button type="button" class="btn btn--primary" data-editar-ok>
            ${renderIcon("check", { size: 16 })} Guardar
          </button>
        </footer>
      </div>
    `;

    const switchState: Record<string, boolean> = {
      "editar-out-of-stock": isOutOfStock,
      "editar-disable-colors": disableColors,
      "editar-is-featured": isFeatured,
    };

    const blockedColors = new Set(disabledColors);

    const tabsNav = overlay.querySelector<HTMLElement>(".editar-producto__tabs");
    const tabsSlider = tabsNav ? createTabSlider(tabsNav) : null;
    overlay
      .querySelectorAll<HTMLButtonElement>("[data-editar-tab]")
      .forEach((tab) => {
        tab.addEventListener("click", () => {
          const id = tab.dataset.editarTab;
          if (!id) return;

          overlay
            .querySelectorAll<HTMLButtonElement>("[data-editar-tab]")
            .forEach((other) => {
              other.classList.toggle("is-active", other === tab);
              other.setAttribute(
                "aria-selected",
                other === tab ? "true" : "false",
              );
            });
          tabsSlider?.sync();
          overlay
            .querySelectorAll<HTMLElement>(".editar-producto__section")
            .forEach((section) => {
              section.classList.toggle(
                "is-active",
                section.dataset.editarSection === id,
              );
            });
        });
      });

    const editarPrecioInput = overlay.querySelector<HTMLInputElement>("#editar-precio");
    if (editarPrecioInput) {
      editarPrecioInput.addEventListener("input", () => {
        const rawDigits = editarPrecioInput.value.replace(/[^0-9]/g, "");
        if (!rawDigits) {
          editarPrecioInput.value = "";
        } else {
          const num = parseInt(rawDigits, 10);
          editarPrecioInput.value = isNaN(num) ? "" : num.toLocaleString("es-CL");
        }
      });
    }

    const editarPrecioUsdInput = overlay.querySelector<HTMLInputElement>("#editar-precio-usd");
    editarPrecioUsdInput?.addEventListener("input", () => {
      editarPrecioUsdInput.value = editarPrecioUsdInput.value.replace(/[^0-9.,]/g, "");
    });

    overlay
      .querySelectorAll<HTMLButtonElement>(".editar-producto__switch")
      .forEach((el) => {
        el.addEventListener("click", () => {
          marcarDirty();
          const id = el.id;
          switchState[id] = !switchState[id];
          el.classList.toggle("is-on", switchState[id]);
          el.setAttribute("aria-checked", switchState[id] ? "true" : "false");

          if (id === "editar-disable-colors") {
            const swatches = overlay.querySelector<HTMLElement>("[data-swatches]");
            const hint = overlay.querySelector<HTMLElement>("[data-colores-deshabilitados]");
            if (swatches) swatches.hidden = switchState[id];
            if (hint) hint.hidden = !switchState[id];
          }
        });
      });

    overlay
      .querySelectorAll<HTMLButtonElement>("[data-swatch]")
      .forEach((el) => {
        el.addEventListener("click", () => {
          const colorId = el.dataset.swatch;
          if (!colorId) return;
          marcarDirty();

          if (blockedColors.has(colorId)) {
            blockedColors.delete(colorId);
          } else {
            blockedColors.add(colorId);
          }

          const blocked = blockedColors.has(colorId);
          el.classList.toggle("is-blocked", blocked);
          el.setAttribute("aria-pressed", blocked ? "true" : "false");
          const badge = el.querySelector<HTMLElement>("[data-swatch-badge]");
          if (badge) badge.textContent = blocked ? "Bloqueado" : "";
        });
      });

    const actualizarPreviewImagen = (
      view: "carousel" | "product",
      src: string,
    ): void => {
      const preview = overlay.querySelector<HTMLElement>(`[data-image-preview-${view}]`);
      const card = overlay.querySelector<HTMLElement>(`[data-image-card-${view}]`);
      const empty = overlay.querySelector<HTMLButtonElement>(`[data-image-empty-${view}]`);
      const img = preview?.querySelector<HTMLElement>(`[data-image-img-${view}]`);
      const dot = overlay.querySelector<HTMLElement>(`[data-focus-dot-${view}]`);
      if (!preview) return;
      if (src) {
        preview.hidden = false;
        if (empty) empty.hidden = true;
        card?.classList.remove("is-empty");
        const imgEl = preview.querySelector<HTMLImageElement>("img");
        if (imgEl) imgEl.src = src;
        // Al subir una imagen nueva, re-aplica el foco actual (o el centro).
        if (img) {
          const focus = view === "carousel" ? focusCarousel : focusProduct;
          img.style.objectPosition = `${focus.x}% ${focus.y}%`;
        }
        if (dot) {
          const focus = view === "carousel" ? focusCarousel : focusProduct;
          dot.style.left = `${focus.x}%`;
          dot.style.top = `${focus.y}%`;
        }
      } else {
        preview.hidden = true;
        if (empty) empty.hidden = false;
        card?.classList.add("is-empty");
      }
    };

    const subirPendientes = async (): Promise<boolean> => {
      for (const view of ["carousel", "product"] as const) {
        const blob = pendingImageBlobs[view];
        if (!blob) continue;

        const result = await subirImagenPreparada(blob, view);
        if (!result) return false;

        const url = view === "carousel" ? result.carouselUrl : result.productUrl;
        if (view === "carousel") {
          revocarPreview(imagenCarouselSel);
          imagenCarouselSel = url;
        } else {
          revocarPreview(imagenProductoSel);
          imagenProductoSel = url;
        }
        delete pendingImageBlobs[view];
        actualizarPreviewImagen(view, url);
      }

      return true;
    };

    const bindImageUpload = (
      view: "carousel" | "product",
      inputSelector: string,
      buttonSelector: string,
    ): void => {
      const input = overlay.querySelector<HTMLInputElement>(inputSelector);
      const buttons = overlay.querySelectorAll<HTMLButtonElement>(buttonSelector);

      buttons.forEach((btn) => {
        btn.addEventListener("click", () => {
          // Click síncrono sobre el input persistente (gesto de usuario directo).
          input?.click();
        });
      });

      input?.addEventListener("change", () => {
        const file = input.files?.[0];
        input.value = "";
        if (!file) return;

        void (async () => {
          const prepared = await prepararImagenLocal(file, view);
          if (!prepared) return;

          if (view === "carousel") {
            revocarPreview(imagenCarouselSel);
            pendingImageBlobs.carousel = prepared.blob;
            imagenCarouselSel = prepared.previewUrl;
            markImagesDirty();
            actualizarPreviewImagen("carousel", imagenCarouselSel);
          } else {
            revocarPreview(imagenProductoSel);
            pendingImageBlobs.product = prepared.blob;
            imagenProductoSel = prepared.previewUrl;
            markImagesDirty();
            actualizarPreviewImagen("product", imagenProductoSel);
          }
        })();
      });
    };

    // Carrusel: botones "agregar" y "cambiar" abren el mismo input.
    bindImageUpload("carousel", "[data-image-input-carousel]", "[data-editar-imagen-carousel]");
    // Producto: botones "agregar" y "cambiar" abren el mismo input.
    bindImageUpload("product", "[data-image-input-product]", "[data-editar-imagen-product]");

    overlay
      .querySelector<HTMLButtonElement>("[data-editar-imagen-carousel-quitar]")
      ?.addEventListener("click", () => {
        revocarPreview(imagenCarouselSel);
        delete pendingImageBlobs.carousel;
        imagenCarouselSel = "";
        markImagesDirty();
        actualizarPreviewImagen("carousel", "");
      });

    overlay
      .querySelector<HTMLButtonElement>("[data-editar-imagen-product-quitar]")
      ?.addEventListener("click", () => {
        revocarPreview(imagenProductoSel);
        delete pendingImageBlobs.product;
        imagenProductoSel = "";
        markImagesDirty();
        actualizarPreviewImagen("product", "");
      });

    let imageRevision = 0;
    const markImagesDirty = (): void => {
      imagenCambiada = true;
      marcarDirty();
      imageRevision++;
      const bar = overlay.querySelector<HTMLElement>("[data-image-save-bar]");
      if (bar) bar.hidden = false;
      const status = overlay.querySelector<HTMLElement>("[data-image-save-status]");
      if (status) status.textContent = esNuevo ? "Las imágenes se guardarán al crear el producto." : "Hay cambios de imagen sin guardar.";
    };
    const saveImages = overlay.querySelector<HTMLButtonElement>("[data-save-images]")!;
    saveImages.disabled = esNuevo;
    saveImages.addEventListener("click", async () => {
      if (saveImages.disabled) return;
      saveImages.disabled = true;
      saveImages.textContent = "Guardando…";
      try {
        if (!(await subirPendientes())) {
          throw new Error("No se pudieron subir las imágenes.");
        }

        const revision = imageRevision;
        const images = imagenCarouselSel || imagenProductoSel ? [{
          carousel: { src: imagenCarouselSel || imagenProductoSel, focus: { ...focusCarousel } },
          product: { src: imagenProductoSel || imagenCarouselSel, focus: { ...focusProduct } },
        }] : [];
        const result = await actualizarProductoCatalogo(product.id, { images });
        if (!result.ok) throw new Error(result.error ?? "No se pudieron guardar las imágenes.");
        if (revision === imageRevision) {
          imagenCambiada = false;
          overlay.querySelector<HTMLElement>("[data-image-save-bar]")!.hidden = true;
        }
        showToast({
          title: "Imágenes guardadas",
          message: "Los cambios de imagen se sincronizaron.",
          tone: "success",
          icon: "check",
        });
      } catch (error) {
        showToast({ title: "No se pudieron guardar las imágenes", message: error instanceof Error ? error.message : String(error), tone: "error" });
      } finally {
        saveImages.disabled = false;
        saveImages.textContent = "Guardar imágenes";
      }
    });

    // Arrastrar la imagen para ajustar el encuadre (focus), como en la web.
    const bindFocusDrag = (view: "carousel" | "product"): void => {
      const preview = overlay.querySelector<HTMLElement>(`[data-image-preview-${view}]`);
      const img = overlay.querySelector<HTMLElement>(`[data-image-img-${view}]`);
      const dot = overlay.querySelector<HTMLElement>(`[data-focus-dot-${view}]`);
      if (!preview || !img || !dot) return;
      const state =
        view === "carousel"
          ? { get: () => focusCarousel, set: (f: { x: number; y: number }) => { focusCarousel = f; } }
          : { get: () => focusProduct, set: (f: { x: number; y: number }) => { focusProduct = f; } };

      const update = (clientX: number, clientY: number): void => {
        const rect = preview.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;
        const x = Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100));
        const y = Math.min(100, Math.max(0, ((clientY - rect.top) / rect.height) * 100));
        state.set({ x: Math.round(x), y: Math.round(y) });
        img.style.objectPosition = `${state.get().x}% ${state.get().y}%`;
        dot.style.left = `${state.get().x}%`;
        dot.style.top = `${state.get().y}%`;
        markImagesDirty();
      };

      img.setAttribute("draggable", "false");
      preview.addEventListener("dragstart", event => event.preventDefault());
      let dragging = false;
      preview.addEventListener("pointerdown", (event) => {
        if ((event.target as HTMLElement).closest("button")) return;
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        dragging = true;
        preview.setPointerCapture?.(event.pointerId);
        update(event.clientX, event.clientY);
      });
      preview.addEventListener("pointermove", (event) => {
        if (!dragging) return;
        update(event.clientX, event.clientY);
      });
      const endDrag = (): void => { dragging = false; };
      preview.addEventListener("pointerup", endDrag);
      preview.addEventListener("pointercancel", endDrag);
      preview.addEventListener("lostpointercapture", endDrag);
    };

    bindFocusDrag("carousel");
    bindFocusDrag("product");

    // Campos de lista dinámica (especificaciones y características)
    const renderList = (id: string, values: string[]): void => {
      const container = overlay.querySelector<HTMLElement>(`[data-list="${id}"]`);
      if (!container) return;
      container.innerHTML =
        values.length === 0
          ? `<div class="editar-producto__list-empty">Sin elementos. Agrega uno abajo.</div>`
          : values
            .map(
              (item, index) => `
                  <div class="editar-producto__list-item">
                    <input type="text" class="editar-producto__input" data-list-input="${id}" data-index="${index}" maxlength="300" value="${escapeHtml(item)}" autocomplete="off" />
                    <button type="button" class="editar-producto__list-remove" data-list-remove="${id}" data-index="${index}" aria-label="Quitar" title="Quitar">${renderIcon("close", { size: 13 })}</button>
                  </div>`,
            )
            .join("");
    };

    const listaEstados: Record<string, string[]> = {
      "editar-specs": [...specs],
      "editar-features": [...features],
    };

    // Variaciones: versiones del mismo equipo (misma serie) con precio distinto.
    const variacionesEstado: {
      id: string;
      name: string;
      description: string;
      price: number;
      priceUsd: number;
    }[] = getVariaciones(product).map((variacion) => ({
      id: variacion.id,
      name: variacion.name,
      description: variacion.description ?? "",
      price:
        typeof variacion.price === "number" && Number.isFinite(variacion.price)
          ? variacion.price
          : 0,
      priceUsd:
        typeof variacion.priceUsd === "number" && Number.isFinite(variacion.priceUsd)
          ? variacion.priceUsd
          : 0,
    }));

    const renderVariaciones = (): void => {
      const container = overlay.querySelector<HTMLElement>("[data-variaciones-list]");
      if (!container) return;
      container.innerHTML =
        variacionesEstado.length === 0
          ? `<div class="editar-producto__list-empty">Sin variaciones. Agrega una opción, por ejemplo “Con software” / “Sin software”.</div>`
          : variacionesEstado
              .map(
                (variacion, index) => `
                  <div class="editar-producto__variacion" data-variacion-row="${index}">
                    <div class="editar-producto__variacion-head">
                      <span class="editar-producto__variacion-title">Variación ${index + 1}</span>
                      <button
                        type="button"
                        class="editar-producto__list-remove"
                        data-variacion-remove
                        data-index="${index}"
                        aria-label="Quitar variación"
                        title="Quitar"
                      >${renderIcon("close", { size: 14 })}</button>
                    </div>
                    <div class="editar-producto__variacion-fields">
                      <input
                        type="text"
                        class="editar-producto__input"
                        data-variacion-input="name"
                        data-index="${index}"
                        maxlength="120"
                        value="${escapeHtml(variacion.name)}"
                        placeholder="Nombre (ej. Con software)"
                        autocomplete="off"
                      />
                      <div class="precio-dialog__input-wrap editar-producto__variacion-price">
                        <span class="precio-dialog__prefix">$</span>
                        <input
                          type="text"
                          class="editar-producto__input"
                          data-variacion-input="price"
                          data-index="${index}"
                          inputmode="numeric"
                          value="${
                            variacion.price > 0 ? variacion.price.toLocaleString("es-CL") : ""
                          }"
                          placeholder="Precio"
                          autocomplete="off"
                        />
                      </div>
                      <div class="precio-dialog__input-wrap editar-producto__variacion-price">
                        <span class="precio-dialog__prefix">US$</span>
                        <input
                          type="text"
                          class="editar-producto__input"
                          data-variacion-input="priceUsd"
                          data-index="${index}"
                          inputmode="decimal"
                          value="${
                            variacion.priceUsd > 0 ? formatUsdInput(variacion.priceUsd) : ""
                          }"
                          placeholder="Precio USD"
                          autocomplete="off"
                        />
                      </div>
                    </div>
                    <input
                      type="text"
                      class="editar-producto__input"
                      data-variacion-input="description"
                      data-index="${index}"
                      maxlength="300"
                      value="${escapeHtml(variacion.description ?? "")}"
                      placeholder="Descripción (opcional)"
                      autocomplete="off"
                    />
                  </div>`,
              )
              .join("");
    };

    overlay
      .querySelector<HTMLButtonElement>("[data-variaciones-add]")
      ?.addEventListener("click", () => {
        const id =
          typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `v-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        variacionesEstado.push({ id, name: "", description: "", price: 0, priceUsd: 0 });
        marcarDirty();
        renderVariaciones();
        const last = overlay.querySelector<HTMLInputElement>(
          `[data-variacion-row="${variacionesEstado.length - 1}"] [data-variacion-input="name"]`,
        );
        last?.focus();
      });

    overlay.addEventListener("click", (event) => {
      const removeBtn = (event.target as HTMLElement).closest<HTMLButtonElement>(
        "[data-variacion-remove]",
      );
      if (!removeBtn) return;
      const index = Number(removeBtn.dataset.index);
      if (!Number.isFinite(index)) return;
      variacionesEstado.splice(index, 1);
      marcarDirty();
      renderVariaciones();
    });

    overlay.addEventListener("input", (event) => {
      const input = (event.target as HTMLElement).closest<HTMLInputElement>(
        "[data-variacion-input]",
      );
      if (!input) return;
      const field = input.dataset.variacionInput as
        | "name"
        | "price"
        | "priceUsd"
        | "description";
      const index = Number(input.dataset.index);
      if (!Number.isFinite(index)) return;
      const variacion = variacionesEstado[index];
      if (!variacion) return;
      if (field === "name") {
        variacion.name = input.value;
      } else if (field === "description") {
        variacion.description = input.value;
      } else if (field === "price") {
        const digits = input.value.replace(/[^0-9]/g, "");
        if (!digits) {
          variacion.price = 0;
          input.value = "";
        } else {
          const num = parseInt(digits, 10);
          variacion.price = Number.isFinite(num) ? num : 0;
          input.value = num.toLocaleString("es-CL");
        }
      } else if (field === "priceUsd") {
        input.value = input.value.replace(/[^0-9.,]/g, "");
        variacion.priceUsd = parseUsdInput(input.value);
      }
    });

    overlay.querySelectorAll<HTMLButtonElement>("[data-list-add]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.listAdd;
        if (!id) return;
        const current = listaEstados[id] ?? [];
        current.push("");
        listaEstados[id] = current;
        renderList(id, current);
        const lastInput = overlay.querySelector<HTMLInputElement>(
          `[data-list="${id}"] [data-list-input]:last-child`,
        );
        lastInput?.focus();
      });
    });

    overlay.addEventListener("click", (event) => {
      const target = event.target as HTMLElement;
      const removeBtn = target.closest<HTMLButtonElement>("[data-list-remove]");
      if (!removeBtn) return;
      const id = removeBtn.dataset.listRemove;
      const index = Number(removeBtn.dataset.index);
      if (!id || !Number.isFinite(index)) return;
      const current = listaEstados[id] ?? [];
      current.splice(index, 1);
      listaEstados[id] = current;
      renderList(id, current);
    });

    overlay.addEventListener("input", (event) => {
      const target = event.target as HTMLInputElement;
      const input = target.closest<HTMLInputElement>("[data-list-input]");
      if (!input) return;
      const id = input.dataset.listInput;
      const index = Number(input.dataset.index);
      if (!id || !Number.isFinite(index)) return;
      const current = listaEstados[id] ?? [];
      current[index] = input.value;
      listaEstados[id] = current;
    });

    overlay
      .querySelectorAll<HTMLTextAreaElement>("textarea[maxlength]")
      .forEach((el) => {
        const counter = document.createElement("span");
        counter.className = "editar-producto__count";
        const update = (): void => {
          counter.textContent = `${el.value.length} / ${el.maxLength}`;
        };
        el.insertAdjacentElement("afterend", counter);
        el.addEventListener("input", update);
        update();
      });

    renderVariaciones();

    const okBtn = overlay.querySelector<HTMLButtonElement>("[data-editar-ok]")!;
    const cancelBtns = overlay.querySelectorAll<HTMLButtonElement>("[data-editar-cancel]");
    const getValor = (id: string): string =>
      (overlay.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(`#${id}`)
        ?.value ?? "").trim();
    const getList = (id: string): string[] =>
      (listaEstados[id] ?? [])
        .map((value) => value.trim())
        .filter(Boolean);

    const previewName = overlay.querySelector<HTMLElement>("[data-preview-name]");
    const previewCapacity = overlay.querySelector<HTMLElement>("[data-preview-capacity]");
    const previewCatalog = overlay.querySelector<HTMLElement>("[data-preview-catalog]");
    const previewCategory = overlay.querySelector<HTMLElement>("[data-preview-category]");
    overlay
      .querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")
      .forEach((input) => {
        input.addEventListener("input", () => {
          if (!previewName || !previewCapacity) return;
          if (input.id === "editar-nombre") {
            previewName.textContent = input.value.trim() || "Nombre del producto";
          }
          if (input.id === "editar-capacity") {
            previewCapacity.textContent = input.value.trim() || "—";
          }
        });
      });

    const catalogSelect = overlay.querySelector<HTMLSelectElement>("#editar-catalogo");
    const categorySelect = overlay.querySelector<HTMLSelectElement>("#editar-categoria");
    const renderCategorias = (catalogId: string, current: string): void => {
      if (!categorySelect) return;
      const lista = categoriaOptionsCompleto(catalogId, current);
      const next = categoriaValida(catalogId, current);
      categorySelect.innerHTML = lista
        .map(
          (option) =>
            `<option value="${escapeHtml(option.id)}"${option.id === next ? " selected" : ""}>${escapeHtml(option.label)}</option>`,
        )
        .join("");
    };
    catalogSelect?.addEventListener("change", () => {
      renderCategorias(catalogSelect.value, "");
      if (previewCatalog && previewCategory) {
        previewCatalog.textContent =
          catalogoOptionsCompleto.find((c) => c.id === catalogSelect.value)?.label ?? catalogSelect.value;
        previewCategory.textContent = categoriaLabelFor(categorySelect?.value ?? "");
      }
    });
    categorySelect?.addEventListener("change", () => {
      if (previewCategory) {
        previewCategory.textContent = categoriaLabelFor(categorySelect.value);
      }
    });

    let resolved = false;
    const cerrar = (value: ProductoUpdateLocal | null): void => {
      if (resolved) return;
      resolved = true;
      dirty = false;
      void animateModalOut(overlay, ".precio-dialog__panel").then(() => {
        revocarPreview(imagenCarouselSel);
        revocarPreview(imagenProductoSel);
        overlay.remove();
      });
      resolve(value);
    };

    const solicitarCerrar = async (): Promise<void> => {
      if (!dirty) {
        cerrar(null);
        return;
      }

      const confirmado = await showConfirmDialog({
        title: "¿Salir sin guardar?",
        layout: "compact",
        message:
          "El producto tiene cambios sin guardar. Si sales ahora, perderás lo que has editado.",
        confirmText: "Descartar",
        cancelText: "Seguir editando",
        tone: "danger",
      });

      if (confirmado) cerrar(null);
    };

    overlay.addEventListener("input", marcarDirty);
    overlay.addEventListener("change", marcarDirty);

    okBtn.addEventListener("click", async () => {
      if (okBtn.disabled) return;

      if (Object.keys(pendingImageBlobs).length > 0) {
        okBtn.disabled = true;
        try {
          if (!(await subirPendientes())) return;
        } finally {
          okBtn.disabled = false;
        }
      }

      const precioRaw = getValor("editar-precio");
      const precioNum = precioRaw
        ? Math.max(0, Number(precioRaw.replace(/[^0-9]/g, "")) || 0)
        : 0;
      const precioUsdRaw = getValor("editar-precio-usd");
      const precioUsdNum = precioUsdRaw ? parseUsdInput(precioUsdRaw) : 0;

      const updates: ProductoUpdateLocal = {
        name: getValor("editar-nombre") || undefined,
        serie: getValor("editar-serie") || undefined,
        catalog: getValor("editar-catalogo") || "",
        category: getValor("editar-categoria") || "",
        capacity: getValor("editar-capacity") || undefined,
        description: getValor("editar-description") || undefined,
        longDescription: getValor("editar-long-description") || "",
        specs: getList("editar-specs"),
        features: getList("editar-features"),
        isOutOfStock: switchState["editar-out-of-stock"],
        disableColors: switchState["editar-disable-colors"],
        isFeatured: switchState["editar-is-featured"],
        disabledColors: [...blockedColors],
        variaciones: variacionesEstado
          .map((variacion) => ({
            id: variacion.id,
            name: variacion.name.trim(),
            description: variacion.description.trim() || undefined,
            price:
              typeof variacion.price === "number" &&
              Number.isFinite(variacion.price) &&
              variacion.price > 0
                ? Math.round(variacion.price)
                : undefined,
            priceUsd:
              typeof variacion.priceUsd === "number" &&
              Number.isFinite(variacion.priceUsd) &&
              variacion.priceUsd > 0
                ? Math.round(variacion.priceUsd * 100) / 100
                : undefined,
          }))
          .filter((variacion) => variacion.name.length > 0),
      };

      if (precioNum > 0) {
        updates.listPrice = precioNum;
      }

      if (precioUsdNum > 0) {
        updates.priceUsd = precioUsdNum;
      }

      if (imagenCambiada) {
        if (imagenCarouselSel || imagenProductoSel) {
          const carouselSrc = imagenCarouselSel || imagenProductoSel;
          const productSrc = imagenProductoSel || imagenCarouselSel;
          updates.images = [
            {
              carousel: { src: carouselSrc, focus: { ...focusCarousel } },
              product: { src: productSrc, focus: { ...focusProduct } },
            },
          ];
        } else {
          updates.images = [];
        }
      }

      if (!updates.name && !updates.listPrice && !updates.catalog && !updates.category && !updates.capacity && !updates.specs?.length && !updates.features?.length) {
        cerrar(null);
        return;
      }

      cerrar(updates);
    });
    cancelBtns.forEach((btn) => btn.addEventListener("click", () => void solicitarCerrar()));
    let pressOnBackdrop = false;
    overlay.addEventListener("pointerdown", (event) => {
      pressOnBackdrop = event.target === overlay;
    });
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay && pressOnBackdrop) void solicitarCerrar();
    });
    overlay.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea").forEach((input) => {
      input.addEventListener("keydown", (ev: Event) => {
        const event = ev as KeyboardEvent;
        if (event.key === "Escape") {
          event.preventDefault();
          void solicitarCerrar();
          return;
        }
        // Enter guarda el producto, salvo en áreas de texto multilínea.
        if (event.key === "Enter" && !(input instanceof HTMLTextAreaElement)) {
          event.preventDefault();
          okBtn.click();
        }
      });
    });
    overlay.querySelector<HTMLInputElement>("#editar-nombre")?.focus();

    document.body.appendChild(overlay);
    animateModalIn(overlay, ".precio-dialog__panel");
  });
}

async function editarProducto(product: ProductoCatalogo): Promise<void> {
  const campos = await promptEditarProducto(product);
  if (campos === null) return;

  const result = await actualizarProductoCatalogo(product.id, campos);

  if (!result.ok) {
    showToast({
      title: "Error al actualizar",
      message: result.error ?? "No se pudo actualizar el producto.",
      tone: "error",
    });
  } else {
    showToast({
      title: "Producto actualizado",
      message: `${campos.name ?? product.name ?? "El producto"} quedó sincronizado.`,
      tone: "success",
      icon: "check",
    });
  }
}

/** Aplica un set de variaciones a uno o varios productos (PATCH por cada uno). */
async function agregarVariaciones(productos: ProductoCatalogo[]): Promise<void> {
  if (productos.length === 0) return;

  // Semilla: si todos los productos comparten las mismas variaciones, la usa;
  // si no, arranca vacío para que el usuario defina el set desde cero.
  const seed = productos[0];
  const variacionesSemilla = getVariaciones(seed).map((v) => ({
    id: v.id,
    name: v.name,
    description: v.description ?? "",
    price: typeof v.price === "number" && Number.isFinite(v.price) ? v.price : 0,
  }));
  const todasIguales = productos.every(
    (p) => JSON.stringify(getVariaciones(p).map((v) => v.name)) ===
      JSON.stringify(getVariaciones(seed).map((v) => v.name)),
  );

  const variaciones = await promptEditorVariaciones(
    productos,
    todasIguales ? variacionesSemilla : [],
  );
  if (variaciones === null) return;

  const resultado = await conLoader(
    (async () => {
      const results = await Promise.all(
        productos.map((product) =>
          actualizarProductoCatalogo(product.id, { variaciones }),
        ),
      );
      return { ok: results.every((r) => r.ok), failed: results.filter((r) => !r.ok) };
    })(),
    "Guardando variaciones…",
  );

  if (!resultado.ok) {
    showToast({
      title: "Error al guardar variaciones",
      message: resultado.failed[0]?.error ?? "No se pudieron guardar las variaciones.",
      tone: "error",
    });
  }
}

/** Modal grande tipo editor para capturar múltiples variaciones (nombre/precio/descripción). */
function promptEditorVariaciones(
  productos: ProductoCatalogo[],
  iniciales: { id: string; name: string; description: string; price: number; priceUsd?: number }[],
): Promise<ProductoVariacion[] | null> {
  return new Promise((resolve) => {
    const etiqueta = productos.length === 1
      ? `“${productos[0].name ?? productos[0].modelo ?? "producto"}”`
      : `${productos.length} productos seleccionados`;

    const overlay = document.createElement("div");
    overlay.className = "precio-dialog";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Agregar variaciones");

    const estado = iniciales.map((v) => ({ ...v }));

    const renderLista = (): void => {
      const cont = overlay.querySelector<HTMLElement>("[data-var-lista]");
      if (!cont) return;
      cont.innerHTML =
        estado.length === 0
          ? `<div class="variaciones-editor__empty">Sin variaciones. Agrega opciones como “Con software” / “Sin software”.</div>`
          : estado
              .map(
                (variacion, index) => `
                  <div class="variaciones-editor__row" data-var-fila="${index}">
                    <span class="variaciones-editor__index">${index + 1}</span>
                    <div class="variaciones-editor__fields">
                      <input type="text" class="variaciones-editor__input" data-var-input="name" data-index="${index}"
                        maxlength="120" value="${escapeHtml(variacion.name)}"
                        placeholder="Nombre (ej. Con software)" autocomplete="off" />
                      <div class="precio-dialog__input-wrap variaciones-editor__price">
                        <span class="precio-dialog__prefix">$</span>
                        <input type="text" class="precio-dialog__input" data-var-input="price" data-index="${index}"
                          inputmode="numeric"
                          value="${variacion.price > 0 ? variacion.price.toLocaleString("es-CL") : ""}"
                          placeholder="Precio" autocomplete="off" />
                      </div>
                      <div class="precio-dialog__input-wrap variaciones-editor__price">
                        <span class="precio-dialog__prefix">US$</span>
                        <input type="text" class="precio-dialog__input" data-var-input="priceUsd" data-index="${index}"
                          inputmode="decimal"
                          value="${(variacion.priceUsd ?? 0) > 0 ? formatUsdInput(variacion.priceUsd ?? 0) : ""}"
                          placeholder="Precio USD" autocomplete="off" />
                      </div>
                      <button type="button" class="variaciones-editor__remove" data-var-remove data-index="${index}"
                        aria-label="Quitar variación" title="Quitar">${renderIcon("close", { size: 15 })}</button>
                    </div>
                    <input type="text" class="variaciones-editor__input variaciones-editor__desc" data-var-input="description" data-index="${index}"
                      maxlength="300" value="${escapeHtml(variacion.description ?? "")}"
                      placeholder="Descripción (opcional)" autocomplete="off" />
                  </div>`,
              )
              .join("");
    };

    overlay.innerHTML = `
      <div class="precio-dialog__panel variaciones-editor">
        <header class="precio-dialog__header variaciones-editor__header">
          <div class="precio-dialog__head">
            <h3 class="precio-dialog__title">Variaciones</h3>
            <p class="precio-dialog__product" title="${escapeHtml(etiqueta)}">${escapeHtml(etiqueta)}</p>
          </div>
          <button type="button" class="app-close-btn precio-dialog__close" data-var-cancel aria-label="Cerrar" title="Cerrar">
            ${renderIcon("x", { size: 18 })}
          </button>
        </header>

        <div class="precio-dialog__body variaciones-editor__body">
          <div class="variaciones-editor__list" data-var-lista></div>
          <button type="button" class="variaciones-editor__add" data-var-add>
            ${renderIcon("add", { size: 14 })} Agregar variación
          </button>
        </div>

        <footer class="precio-dialog__footer variaciones-editor__footer">
          <button type="button" class="btn btn--secondary" data-var-cancel>Cancelar</button>
          <button type="button" class="btn btn--primary" data-var-ok>
            ${renderIcon("check", { size: 16 })} Guardar
          </button>
        </footer>
      </div>
    `;

    overlay.querySelector<HTMLButtonElement>("[data-var-add]")?.addEventListener("click", () => {
      const id =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `v-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      estado.push({ id, name: "", description: "", price: 0, priceUsd: 0 });
      renderLista();
      const ultima = overlay.querySelector<HTMLInputElement>(
        `[data-var-fila="${estado.length - 1}"] [data-var-input="name"]`,
      );
      ultima?.focus();
    });

    overlay.addEventListener("click", (event) => {
      const remove = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-var-remove]");
      if (remove) {
        const index = Number(remove.dataset.index);
        if (Number.isFinite(index)) {
          estado.splice(index, 1);
          renderLista();
        }
      }
    });

    overlay.addEventListener("input", (event) => {
      const input = (event.target as HTMLElement).closest<HTMLInputElement>("[data-var-input]");
      if (!input) return;
      const field = input.dataset.varInput as
        | "name"
        | "price"
        | "priceUsd"
        | "description";
      const index = Number(input.dataset.index);
      if (!Number.isFinite(index)) return;
      const variacion = estado[index];
      if (!variacion) return;
      if (field === "name") {
        variacion.name = input.value;
      } else if (field === "description") {
        variacion.description = input.value;
      } else if (field === "price") {
        const digits = input.value.replace(/[^0-9]/g, "");
        if (!digits) {
          variacion.price = 0;
          input.value = "";
        } else {
          const num = parseInt(digits, 10);
          variacion.price = Number.isFinite(num) ? num : 0;
          input.value = num.toLocaleString("es-CL");
        }
      } else if (field === "priceUsd") {
        input.value = input.value.replace(/[^0-9.,]/g, "");
        variacion.priceUsd = parseUsdInput(input.value);
      }
    });

    let resolved = false;
    let releaseTrap: (() => void) | null = null;
    const cerrar = (value: ProductoVariacion[] | null): void => {
      if (resolved) return;
      resolved = true;
      releaseTrap?.();
      releaseTrap = null;
      void animateModalOut(overlay, ".precio-dialog__panel").then(() => overlay.remove());
      document.removeEventListener("keydown", onKey);
      resolve(value);
    };

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        cerrar(null);
      }
    };
    document.addEventListener("keydown", onKey);

    overlay.querySelectorAll<HTMLButtonElement>("[data-var-cancel]").forEach((btn) =>
      btn.addEventListener("click", () => cerrar(null)),
    );

    overlay.querySelector<HTMLButtonElement>("[data-var-ok]")?.addEventListener("click", () => {
      const variaciones = estado
        .map((variacion) => ({
          id: variacion.id,
          name: variacion.name.trim(),
          description: variacion.description.trim() || undefined,
          price:
            typeof variacion.price === "number" &&
            Number.isFinite(variacion.price) &&
            variacion.price > 0
              ? Math.round(variacion.price)
              : undefined,
        }))
        .filter((variacion) => variacion.name.length > 0);

      if (variaciones.length === 0) {
        showToast({
          title: "Sin variaciones",
          message: "Agrega al menos una variación con nombre antes de guardar.",
          tone: "warning",
          icon: "information",
        });
        return;
      }

      cerrar(variaciones);
    });

    let pressOnBackdrop = false;
    overlay.addEventListener("pointerdown", (event) => {
      pressOnBackdrop = event.target === overlay;
    });
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay && pressOnBackdrop) cerrar(null);
    });

    document.body.appendChild(overlay);
    releaseTrap = trapFocus(overlay);
    animateModalIn(overlay, ".precio-dialog__panel");
    renderLista();
  });
}

async function nuevoProducto(): Promise<void> {
  const vacio: ProductoCatalogo = {
    id: "",
    name: "",
    modelo: "",
    serie: "",
    catalog: "",
    catalogo: "",
    category: "",
    categoria: "",
    capacity: "",
    description: "",
    longDescription: "",
    specs: [],
    features: [],
    isOutOfStock: false,
    disableColors: false,
    isFeatured: false,
    disabledColors: [],
    variaciones: [],
  };

  const campos = await promptEditarProducto(vacio, true);
  if (campos === null) return;

  if (!campos.name?.trim()) {
    showToast({
      title: "Falta el nombre",
      message: "El nombre del producto es obligatorio para crearlo.",
      tone: "warning",
    });
    return;
  }

  const result = await crearProductoCatalogo(campos);

  if (result.ok) {
    const sincronizaciones: Promise<PriceSyncResult>[] = [];
    if (result.id && campos.listPrice && campos.listPrice > 0) {
      sincronizaciones.push(setPrecioLocal(result.id, campos.listPrice));
    }
    if (result.id && campos.priceUsd && campos.priceUsd > 0) {
      sincronizaciones.push(setPrecioUsdLocal(result.id, campos.priceUsd));
    }

    const resultados = await Promise.all(sincronizaciones);
    const fallo = resultados.find((sync) => !sync.ok);

    if (fallo) {
      showToast({
        title: "Producto creado",
        message: `El precio quedó localmente y no se pudo sincronizar: ${fallo.error ?? "error desconocido"}.`,
        tone: "warning",
      });
    } else {
      showToast({
        title: "Producto creado",
        message: `${campos.name ?? "El producto"} quedó disponible en el catálogo.`,
        tone: "success",
        icon: "check",
      });
    }
  } else {
    showToast({
      title: "Error al crear",
      message: result.error ?? "No se pudo crear el producto.",
      tone: "error",
    });
  }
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
    if (!icon) return;
    icon.textContent = active
      ? sortDir === "asc"
        ? "▲"
        : "▼"
      : "";
  });
}

async function drawProductos(productos: ProductoCatalogo[]): Promise<void> {
  const panel = document.getElementById("productos-root");
  const filtros = document.getElementById("productos-filtros");
  if (!panel) return;

  if (productos.length === 0) {
    panel.innerHTML = `
      <div class="empty-state">
        <div class="empty-state__icon" aria-hidden="true">${renderIcon("information", { size: 26 })}</div>
        <h2 class="empty-state__title">Catálogo vacío</h2>
        <p class="empty-state__text">No se encontraron productos en Firestore. Sincroniza el catálogo desde la web.</p>
      </div>`;
    return;
  }

  const actualizarClear = (input: HTMLInputElement): void => {
    const clearBtn = input
      .closest(".search-field")
      ?.querySelector<HTMLButtonElement>(`[data-clear="${input.id}"]`);
    if (!clearBtn) return;
    clearBtn.classList.toggle("is-visible", input.value.length > 0);
  };

  const filtrosEl = filtros ?? panel;
  if (filtrosEl && !filtrosEl.querySelector(".filtros-select-group")) {
    const categoriaOptions = await loadCategoriaOptions();
    const catalogoOptions = await loadCatalogoOptions();
    categoriasCache = categoriaOptions;

    const categoriaOptionsFor = (): SelectFieldOption[] => {
      const opciones = catalogoFiltro
        ? categoriaOptions.filter((c) => c.catalogId === catalogoFiltro)
        : categoriaOptions;
      return [
        { value: "", label: "Todas las categorías" },
        ...opciones.map((c) => ({ value: c.id, label: c.label })),
        { value: SIN_CATEGORIA_FILTER, label: SIN_CATEGORIA_LABEL },
      ];
    };

    const catalogoField: SelectField = createSelectField({
      options: [
        { value: "", label: "Todos los catálogos" },
        ...catalogoOptions.map((c) => ({
          value: c.id,
          label: c.label,
        })),
      ],
      value: catalogoFiltro,
      ariaLabel: "Filtrar por catálogo",
      placeholder: "Todos los catálogos",
      onChange: (value) => {
        catalogoFiltro = value;

        if (catalogoFiltro && categoriaFiltro !== SIN_CATEGORIA_FILTER) {
          const valida = categoriaOptions.some(
            (c) => c.id === categoriaFiltro && c.catalogId === catalogoFiltro,
          );
          if (categoriaFiltro && !valida) {
            categoriaFiltro = "";
          }
        }

        categoriaField.setOptions(categoriaOptionsFor());
        categoriaField.setValue(categoriaFiltro, true);
        void updateRows(panel, getCatalogo());
      },
    });

    const categoriaField: SelectField = createSelectField({
      options: categoriaOptionsFor(),
      value: categoriaFiltro,
      ariaLabel: "Filtrar por categoría",
      placeholder: "Todas las categorías",
      onChange: (value) => {
        categoriaFiltro = value;
        void updateRows(panel, getCatalogo());
      },
    });

    const selectGroup = document.createElement("div");
    selectGroup.className = "filtros-select-group";
    for (const [label, field] of [["Catálogo", catalogoField], ["Categoría", categoriaField]] as const) {
      const wrapper = document.createElement("div");
      wrapper.className = "productos-filter-field";
      const caption = document.createElement("span");
      caption.className = "productos-filter-label";
      caption.textContent = label;
      wrapper.append(caption, field.root);
      selectGroup.append(wrapper);
    }

    filtrosEl.innerHTML = "";
    filtrosEl.append(selectGroup);
  }

  const input = document.getElementById("productos-search") as HTMLInputElement | null;
  if (input && !input.dataset.wired) {
    input.dataset.wired = "true";
    input.value = searchQuery;
    input.addEventListener("input", () => {
      searchQuery = input.value;
      void updateRows(panel, getCatalogo());
      actualizarClear(input);
    });

    const clearBtn = document.querySelector<HTMLButtonElement>('[data-clear="productos-search"]');
    clearBtn?.addEventListener("click", () => {
      input.value = "";
      searchQuery = "";
      void updateRows(panel, getCatalogo());
      actualizarClear(input);
      input.focus();
    });
    actualizarClear(input);
  }

  if (!panel.querySelector(".data-table-wrap")) {

    panel.innerHTML = `
      <div class="data-table-wrap">
        <table class="data-table">
          <thead><tr>
            <th><button type="button" class="data-table__sort" data-sort="serie">Serie<span class="data-table__sort-icon" aria-hidden="true"></span></button></th>
            <th><button type="button" class="data-table__sort" data-sort="catalogo">Catálogo<span class="data-table__sort-icon" aria-hidden="true"></span></button></th>
            <th><button type="button" class="data-table__sort" data-sort="categoria">Categoría<span class="data-table__sort-icon" aria-hidden="true"></span></button></th>
            <th><button type="button" class="data-table__sort" data-sort="nombre">Nombre<span class="data-table__sort-icon" aria-hidden="true"></span></button></th>
            <th class="product-price-th"><button type="button" class="data-table__sort" data-sort="precio"><span>Precio</span><span class="data-table__sort-icon" aria-hidden="true"></span></button></th>
          </tr></thead>
          <tbody></tbody>
        </table>
      </div>`;

    panel.querySelectorAll<HTMLButtonElement>("[data-sort]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.sort as SortKey;
        if (sortKey === key) {
          sortDir = sortDir === "asc" ? "desc" : "asc";
        } else {
          sortKey = key;
          sortDir = "asc";
        }
        updateSortHeaders(panel);
        void updateRows(panel, getCatalogo());
      });
    });
  }

  updateSortHeaders(panel);
  void updateRows(panel, productos);
}

async function renderProductos(): Promise<void> {
  const panel = document.getElementById("productos-root");
  if (!panel) return;

  const productos = getCatalogo();

  if (!hasLoaded && productos.length === 0) {
    panel.innerHTML = `
      ${renderLoadingState("Cargando catálogo…")}`;

    try {
      await loadCatalogo();
    } catch {
      // loadCatalogo emite igual; si falla, se muestra el estado vacío
    }
    hasLoaded = true;
    if (getCatalogo().length === 0) {
      await drawProductos([]);
    }
    return;
  }

  await drawProductos(productos);
}

async function subirPrecios(): Promise<void> {
  if (syncing) return;
  syncing = true;

  const btn = document.querySelector<HTMLButtonElement>('[data-action="sync-precios"]');
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Sincronizando…";
  }

  try {
    const result = await syncAllPreciosToServer();
    // `subirPrecios` también se ejecuta al abrir Productos: si no hay precios
    // pendientes, no se muestra ningún aviso.
    if (result.total === 0) return;
    if (result.ok) {
      showToast({
        title: "Precios sincronizados",
        message: `${result.total} precio(s) subidos a Firebase. Cualquier instalación los tendrá.`,
        tone: "success",
      });
    } else {
      showToast({
        title: "Sincronización parcial",
        message: `${result.total - result.failed.length} de ${result.total} subidos. Error de ejemplo: ${result.failed[0]?.reason ?? "desconocido"}.`,
        tone: "warning",
      });
    }
  } catch (error) {
    showToast({
      title: "No se pudieron subir los precios",
      message: error instanceof Error ? error.message : String(error),
      tone: "error",
    });
  } finally {
    syncing = false;
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = `${renderIcon("refresh", { size: 16 })} Sincronizar precios`;
    }
  }
}

export function initProductosView(): void {
  startCatalogoLive();
  subscribeCatalogo(() => void renderProductos());
  void renderProductos();
  void subirPrecios();

  document
    .querySelector<HTMLButtonElement>('[data-action="sync-precios"]')
    ?.addEventListener("click", () => void subirPrecios());

  document
    .querySelector<HTMLButtonElement>('[data-action="nuevo-producto"]')
    ?.addEventListener("click", () => void nuevoProducto());

  const moreBtn = document.getElementById("productos-more-btn");
  moreBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    const rect = moreBtn.getBoundingClientRect();
    openContextMenu({
      x: rect.left,
      y: rect.bottom + 6,
      items: [
        {
          icon: "box",
          label: "Importar productos (Excel)",
          onClick: () => importarExcel(),
        },
        {
          icon: "box",
          label: "Importar productos (JSON)",
          onClick: () => importarJson(),
        },
        {
          icon: "fileText",
          label: "Exportar catálogo (JSON)",
          onClick: () => void exportarJson(),
        },
        { separator: true },
        {
          icon: "database",
          label: "Exportar a Excel",
          onClick: () => void exportarExcel(),
        },
        {
          icon: "fileText",
          label: "Exportar como PDF",
          onClick: () => void exportarPdf(),
        },
      ],
    });
  });
}
