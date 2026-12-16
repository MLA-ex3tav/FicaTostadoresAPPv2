import {
  actualizarProductoCatalogo,
  getPrecioLocal,
  getPrecioUsdLocal,
  getPrecioUsdVariacion,
  getPrecioVariacion,
  getVariaciones,
  setPrecioLocal,
  setPrecioUsdLocal,
  type ProductoCatalogo,
  type ProductoVariacion,
  type PriceSyncResult,
} from "../services/catalog";
import { showConfirmDialog } from "./confirm-dialog";
import { renderIcon } from "./icons";
import { animateModalIn, animateModalOut } from "./motion";
import {
  escapeHtml,
  formatPrecio,
  formatPrecioUsd,
  formatUsdInput,
  parseUsdInput,
} from "./productos-format";
import { showToast } from "./toast";

export async function editarPrecio(product: ProductoCatalogo): Promise<void> {
  const actual = getPrecioLocal(product);
  const actualUsd = getPrecioUsdLocal(product);
  const nuevo = await promptNuevoPrecio(
    actual,
    actualUsd,
    product.name ?? product.modelo ?? "Producto",
  );
  if (nuevo === null) return;

  if (nuevo.price <= 0) {
    const confirmado = await showConfirmDialog({
      title: "Precio en cero",
      message:
        "El producto quedará sin precio. ¿Guardar de todos modos? Podrás cambiarlo después.",
      confirmText: "Guardar en cero",
      cancelText: "Cancelar",
      tone: "warning",
    });
    if (!confirmado) return;
  }

  const sincronizaciones: Promise<PriceSyncResult>[] = [];
  if (nuevo.price !== actual) {
    sincronizaciones.push(setPrecioLocal(product.id, nuevo.price));
  }
  if (nuevo.priceUsd !== actualUsd) {
    sincronizaciones.push(setPrecioUsdLocal(product.id, nuevo.priceUsd));
  }

  if (sincronizaciones.length === 0) {
    showToast({
      title: "Sin cambios",
      message: "El precio quedó igual.",
      tone: "info",
      icon: "information",
    });
    return;
  }

  const resultados = await Promise.all(sincronizaciones);
  const fallo = resultados.find((resultado) => !resultado.ok);

  if (fallo) {
    showToast({
      title: "Precio guardado localmente",
      message: `No se pudo sincronizar con la web: ${fallo.error ?? "error desconocido"}. Puedes reintentar con “Sincronizar precios”.`,
      tone: "warning",
      icon: "information",
      durationMs: 9000,
    });
    return;
  }

  showToast({
    title: "Precio actualizado",
    message: `${product.name ?? product.modelo ?? "Producto"} → ${formatPrecio(nuevo.price)} / ${formatPrecioUsd(nuevo.priceUsd)}. Sincronizado con Firebase.`,
    tone: "success",
    icon: "gear",
  });
}

export async function editarPreciosVariaciones(product: ProductoCatalogo): Promise<void> {
  const variaciones = getVariaciones(product);
  if (variaciones.length === 0) {
    void editarPrecio(product);
    return;
  }

  const nombreProducto = product.name ?? product.modelo ?? "Producto";
  const precios = await promptNuevosPreciosVariaciones(nombreProducto, variaciones, product);
  if (precios === null) return;

  const variacionesActualizadas = variaciones.map((entry) => {
    const preciosEntry = precios.get(entry.id);
    if (!preciosEntry) return entry;
    return {
      ...entry,
      price: preciosEntry.price,
      priceUsd: preciosEntry.priceUsd,
    };
  });

  const res = await actualizarProductoCatalogo(product.id, {
    variaciones: variacionesActualizadas,
  });

  if (!res.ok) {
    showToast({
      title: "No se pudo actualizar",
      message: res.error ?? "Ocurrió un error al guardar los precios.",
      tone: "error",
      icon: "gear",
    });
  } else {
    showToast({
      title: "Precios de variaciones actualizados",
      message: `${nombreProducto} quedó sincronizado.`,
      tone: "success",
      icon: "check",
    });
  }
}


function promptNuevoPrecio(
  actual: number,
  actualUsd: number,
  productName: string,
): Promise<{ price: number; priceUsd: number } | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "precio-dialog precio-editor";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", `Editar precio de ${productName}`);

    overlay.innerHTML = `
      <div class="precio-dialog__panel">
        <header class="precio-dialog__header">
          <div class="precio-dialog__icon" aria-hidden="true">${renderIcon("gear", { size: 20 })}</div>
          <div class="precio-dialog__head">
            <h3 class="precio-dialog__title">Editar precio</h3>
            <p class="precio-dialog__product">${escapeHtml(productName)}</p>
          </div>
          <button type="button" class="app-close-btn precio-dialog__close" data-precio-cancel aria-label="Cerrar" title="Cerrar">
            ${renderIcon("x", { size: 18 })}
          </button>
        </header>

        <div class="precio-dialog__body">
          <div class="precio-dialog__current">
            <span class="precio-dialog__current-label">Precio actual</span>
            <span class="precio-dialog__current-value">${formatPrecio(actual)} · ${formatPrecioUsd(actualUsd)}</span>
          </div>

          <div class="precio-dialog__field">
            <label class="precio-dialog__label" for="precio-nuevo-input">Nuevo precio CLP</label>
            <div class="precio-dialog__input-wrap">
              <span class="precio-dialog__prefix">$</span>
              <input
                id="precio-nuevo-input"
                class="precio-dialog__input"
                type="text"
                value="${actual > 0 ? actual.toLocaleString("es-CL") : ""}"
                inputmode="numeric"
                placeholder="0"
                autocomplete="off"
              />
            </div>
            <div class="precio-dialog__preview" data-precio-preview aria-live="polite">Sin cambios respecto al precio actual</div>
          </div>

          <div class="precio-dialog__field">
            <label class="precio-dialog__label" for="precio-usd-input">Nuevo precio USD</label>
            <div class="precio-dialog__input-wrap">
              <span class="precio-dialog__prefix">US$</span>
              <input
                id="precio-usd-input"
                class="precio-dialog__input"
                type="text"
                value="${actualUsd > 0 ? formatUsdInput(actualUsd) : ""}"
                inputmode="decimal"
                placeholder="0.00"
                autocomplete="off"
              />
            </div>
          </div>

          <div class="precio-editor__quick-label">Ajustar sobre el precio CLP actual</div>
          <div class="precio-dialog__chips">
            <button type="button" class="chip" data-chip="0.95" title="Bajar 5%">−5%</button>
            <button type="button" class="chip" data-chip="1.05" title="Subir 5%">+5%</button>
            <button type="button" class="chip" data-chip="1.10" title="Subir 10%">+10%</button>
            <button type="button" class="chip" data-chip="1.15" title="Subir 15%">+15%</button>
            <button type="button" class="chip" data-chip="1.25" title="Subir 25%">+25%</button>
          </div>
        </div>

        <footer class="precio-dialog__footer">
          <button type="button" class="btn btn--secondary" data-precio-cancel>Cancelar</button>
          <button type="button" class="btn btn--primary" data-precio-ok>
            ${renderIcon("check", { size: 16 })} Guardar
          </button>
        </footer>
      </div>
    `;

    const okBtn = overlay.querySelector<HTMLButtonElement>("[data-precio-ok]")!;
    const cancelBtns = overlay.querySelectorAll<HTMLButtonElement>("[data-precio-cancel]");
    const input = overlay.querySelector<HTMLInputElement>("#precio-nuevo-input")!;
    const inputUsd = overlay.querySelector<HTMLInputElement>("#precio-usd-input")!;
    const preview = overlay.querySelector<HTMLDivElement>("[data-precio-preview]")!;

    const parseValue = (): number => {
      const raw = Number(String(input.value).replace(/[^0-9]/g, ""));
      return Number.isFinite(raw) ? Math.max(0, raw) : 0;
    };

    const parseValueUsd = (): number => parseUsdInput(inputUsd.value);

    const updatePreview = (): void => {
      const difference = parseValue() - actual;
      preview.textContent = difference === 0
        ? "Sin cambios respecto al precio actual"
        : `${difference > 0 ? "Aumento" : "Reducción"} de ${formatPrecio(Math.abs(difference))} respecto al precio actual`;
    };

    const formatInputValue = (): void => {
      const rawDigits = input.value.replace(/[^0-9]/g, "");
      if (!rawDigits) {
        input.value = "";
      } else {
        const num = parseInt(rawDigits, 10);
        input.value = isNaN(num) ? "" : num.toLocaleString("es-CL");
      }
      updatePreview();
    };

    let resolved = false;
    const cerrar = (value: { price: number; priceUsd: number } | null): void => {
      if (resolved) return;
      resolved = true;
      void animateModalOut(overlay, ".precio-dialog__panel").then(() => overlay.remove());
      resolve(value);
    };

    const confirmar = (): void =>
      cerrar({ price: parseValue(), priceUsd: parseValueUsd() });

    okBtn.addEventListener("click", confirmar);
    cancelBtns.forEach((btn) => btn.addEventListener("click", () => cerrar(null)));
    let pressOnBackdrop = false;
    overlay.addEventListener("pointerdown", (event) => {
      pressOnBackdrop = event.target === overlay;
    });
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay && pressOnBackdrop) cerrar(null);
    });
    input.addEventListener("input", formatInputValue);
    inputUsd.addEventListener("input", () => {
      inputUsd.value = inputUsd.value.replace(/[^0-9.,]/g, "");
    });
    [input, inputUsd].forEach((field) => {
      field.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          confirmar();
        } else if (event.key === "Escape") {
          event.preventDefault();
          cerrar(null);
        }
      });
    });

    overlay.querySelectorAll<HTMLButtonElement>("[data-chip]").forEach((chip) => {
      chip.addEventListener("click", () => {
        const factor = Number(chip.dataset.chip);
        if (!Number.isFinite(factor) || factor <= 0) return;
        const val = Math.max(0, Math.round(actual * factor));
        input.value = val > 0 ? val.toLocaleString("es-CL") : "0";
        updatePreview();
        input.focus();
        input.select();
      });
    });

    document.body.appendChild(overlay);
    animateModalIn(overlay, ".precio-dialog__panel");
    input.focus();
    input.select();
  });
}

function promptNuevosPreciosVariaciones(
  productName: string,
  variaciones: ProductoVariacion[],
  product: ProductoCatalogo,
): Promise<Map<string, { price: number; priceUsd: number }> | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "precio-dialog precio-editor";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", `Editar precios de ${productName}`);

    const fields = variaciones
      .map((variacion, index) => {
        const actual = getPrecioVariacion(product, variacion.id);
        const actualUsd = getPrecioUsdVariacion(product, variacion.id);
        return `
          <div class="precio-dialog__field" data-variacion-price-field>
            <label class="precio-dialog__label" for="precio-variacion-${index}">${escapeHtml(variacion.name)}</label>
            <div class="precio-dialog__input-wrap">
              <span class="precio-dialog__prefix">$</span>
              <input
                id="precio-variacion-${index}"
                class="precio-dialog__input"
                data-variacion-price-input="${escapeHtml(variacion.id)}"
                type="text"
                value="${actual > 0 ? actual.toLocaleString("es-CL") : ""}"
                inputmode="numeric"
                placeholder="0"
                autocomplete="off"
              />
            </div>
            <div class="precio-dialog__input-wrap">
              <span class="precio-dialog__prefix">US$</span>
              <input
                id="precio-variacion-usd-${index}"
                class="precio-dialog__input"
                data-variacion-price-usd-input="${escapeHtml(variacion.id)}"
                type="text"
                value="${actualUsd > 0 ? formatUsdInput(actualUsd) : ""}"
                inputmode="decimal"
                placeholder="0.00"
                autocomplete="off"
              />
            </div>
            <div class="precio-dialog__preview" data-variacion-price-preview="${escapeHtml(variacion.id)}">${formatPrecio(actual)}${actualUsd > 0 ? ` · ${formatPrecioUsd(actualUsd)}` : ""}</div>
          </div>`;
      })
      .join("");

    overlay.innerHTML = `
      <div class="precio-dialog__panel precio-dialog__panel--variaciones">
        <header class="precio-dialog__header">
          <div class="precio-dialog__icon" aria-hidden="true">${renderIcon("gear", { size: 20 })}</div>
          <div class="precio-dialog__head">
            <h3 class="precio-dialog__title">Precios de variaciones</h3>
            <p class="precio-dialog__product">${escapeHtml(productName)}</p>
          </div>
          <button type="button" class="app-close-btn precio-dialog__close" data-precio-cancel aria-label="Cerrar" title="Cerrar">
            ${renderIcon("x", { size: 18 })}
          </button>
        </header>

        <div class="precio-dialog__body precio-dialog__body--variaciones">
          ${fields}
        </div>

        <footer class="precio-dialog__footer">
          <button type="button" class="btn btn--secondary" data-precio-cancel>Cancelar</button>
          <button type="button" class="btn btn--primary" data-precio-ok>
            ${renderIcon("check", { size: 16 })} Guardar
          </button>
        </footer>
      </div>
    `;

    const okBtn = overlay.querySelector<HTMLButtonElement>("[data-precio-ok]")!;
    const cancelBtns = overlay.querySelectorAll<HTMLButtonElement>("[data-precio-cancel]");

    const updatePreview = (id: string): void => {
      const preview = overlay.querySelector<HTMLDivElement>(
        `[data-variacion-price-preview="${id}"]`,
      );
      const clpInput = overlay.querySelector<HTMLInputElement>(
        `[data-variacion-price-input="${id}"]`,
      );
      const usdInput = overlay.querySelector<HTMLInputElement>(
        `[data-variacion-price-usd-input="${id}"]`,
      );
      const raw = Number(String(clpInput?.value ?? "").replace(/[^0-9]/g, ""));
      const num = Number.isFinite(raw) ? Math.max(0, raw) : 0;
      const usd = parseUsdInput(usdInput?.value ?? "");
      if (preview) {
        preview.textContent = `${formatPrecio(num)}${usd > 0 ? ` · ${formatPrecioUsd(usd)}` : ""}`;
      }
    };

    overlay.querySelectorAll<HTMLInputElement>("[data-variacion-price-input]").forEach((input) => {
      const formatInput = (): void => {
        const rawDigits = input.value.replace(/[^0-9]/g, "");
        if (!rawDigits) {
          input.value = "";
        } else {
          const num = parseInt(rawDigits, 10);
          input.value = isNaN(num) ? "" : num.toLocaleString("es-CL");
        }
        updatePreview(input.dataset.variacionPriceInput ?? "");
      };
      input.addEventListener("input", formatInput);
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          okBtn.click();
        }
      });
    });

    overlay.querySelectorAll<HTMLInputElement>("[data-variacion-price-usd-input]").forEach((input) => {
      input.addEventListener("input", () => {
        input.value = input.value.replace(/[^0-9.,]/g, "");
        updatePreview(input.dataset.variacionPriceUsdInput ?? "");
      });
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          okBtn.click();
        }
      });
    });

    let resolved = false;
    const cerrar = (value: Map<string, { price: number; priceUsd: number }> | null): void => {
      if (resolved) return;
      resolved = true;
      void animateModalOut(overlay, ".precio-dialog__panel").then(() => overlay.remove());
      resolve(value);
    };

    okBtn.addEventListener("click", () => {
      const precios = new Map<string, { price: number; priceUsd: number }>();
      overlay
        .querySelectorAll<HTMLInputElement>("[data-variacion-price-input]")
        .forEach((input) => {
          const id = input.dataset.variacionPriceInput ?? "";
          const raw = Number(String(input.value).replace(/[^0-9]/g, ""));
          const usdInput = overlay.querySelector<HTMLInputElement>(
            `[data-variacion-price-usd-input="${id}"]`,
          );
          precios.set(id, {
            price: Number.isFinite(raw) ? Math.max(0, raw) : 0,
            priceUsd: parseUsdInput(usdInput?.value ?? ""),
          });
        });
      cerrar(precios);
    });
    cancelBtns.forEach((btn) => btn.addEventListener("click", () => cerrar(null)));
    let pressOnBackdrop = false;
    overlay.addEventListener("pointerdown", (event) => {
      pressOnBackdrop = event.target === overlay;
    });
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay && pressOnBackdrop) cerrar(null);
    });
    overlay.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        cerrar(null);
      }
    });

    document.body.appendChild(overlay);
    animateModalIn(overlay, ".precio-dialog__panel");
    const first = overlay.querySelector<HTMLInputElement>("[data-variacion-price-input]");
    first?.focus();
    first?.select();
  });
}