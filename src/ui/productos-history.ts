import { animate } from "motion";
import { getPrecioLocal, setPrecioLocal, type ProductoCatalogo } from "../services/catalog";
import { getProductHistory, type CambioHistorico, type ProductHistoryEntry } from "../services/product-history";
import { showConfirmDialog } from "./confirm-dialog";
import { renderIcon } from "./icons";
import { showToast } from "./toast";
import { escapeHtml, formatPrecio } from "./productos-format";

function formatFechaHistorial(ts: number): string {
  try {
    return new Intl.DateTimeFormat("es-CL", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString("es-CL");
  }
}

function formatoCampo(cambio: CambioHistorico): string {
  if (cambio.tipo === "precio") {
    const anterior = Number(cambio.anterior);
    const nuevo = Number(cambio.nuevo);
    return `${Number.isFinite(anterior) ? formatPrecio(anterior) : "—"} → ${
      Number.isFinite(nuevo) ? formatPrecio(nuevo) : "—"
    }`;
  }
  return `${cambio.anterior ?? "—"} → ${cambio.nuevo ?? "—"}`;
}

function etiquetaTipo(tipo: ProductHistoryEntry["tipo"]): string {
  switch (tipo) {
    case "precio":
      return "Precio";
    case "restauracion":
      return "Precio restaurado";
    case "edicion":
      return "Edición";
  }
}

/** Restaura el precio anterior de una entrada del historial. */
async function restaurarPrecioDesdeHistorial(
  product: ProductoCatalogo,
  entry: ProductHistoryEntry,
): Promise<void> {
  const cambioPrecio = entry.cambios.find((cambio) => cambio.campo === "precio");
  const valorAnterior = Number(cambioPrecio?.anterior);
  if (!cambioPrecio || !Number.isFinite(valorAnterior)) return;

  const nombre = product.name ?? product.modelo ?? "Producto";
  const confirmado = await showConfirmDialog({
    title: "Restaurar precio",
    message: `¿Volver el precio de “${nombre}” a ${formatPrecio(valorAnterior)}? Se guardará como una nueva entrada en el historial y se sincronizará con Firebase.`,
    confirmText: "Restaurar",
    cancelText: "Cancelar",
    tone: "info",
    icon: "history",
  });
  if (!confirmado) return;

  const sync = await setPrecioLocal(product.id, valorAnterior, "restauracion");

  if (!sync.ok) {
    showToast({
      title: "Precio restaurado en este equipo",
      message: `No se pudo sincronizar con la web: ${sync.error ?? "error desconocido"}. Reintenta con “Sincronizar precios”.`,
      tone: "warning",
      icon: "history",
      durationMs: 9000,
    });
    return;
  }

  showToast({
    title: "Precio restaurado",
    message: `${nombre} → ${formatPrecio(valorAnterior)}. Sincronizado con Firebase.`,
    tone: "success",
    icon: "history",
  });
}

function renderEntradaHistorial(entry: ProductHistoryEntry): string {
  const cambios = entry.cambios
    .map(
      (cambio) => `
        <div class="producto-historial__campo">
          <span class="producto-historial__campo-label">${escapeHtml(cambio.etiqueta)}</span>
          <span class="producto-historial__campo-valores">${escapeHtml(formatoCampo(cambio))}</span>
        </div>`,
    )
    .join("");

  const esPrecio = entry.cambios.some((cambio) => cambio.campo === "precio");
  const badge = `producto-historial__badge producto-historial__badge--${entry.tipo}`;

  return `
    <article class="producto-historial__item">
      <div class="producto-historial__item-head">
        <span class="${badge}">${escapeHtml(etiquetaTipo(entry.tipo))}</span>
        <span class="producto-historial__item-fecha">${formatFechaHistorial(entry.ts)}</span>
      </div>
      <div class="producto-historial__campos">${cambios}</div>
      ${
        esPrecio
          ? `<button type="button" class="btn btn--secondary btn--sm producto-historial__restaurar" data-restaurar="${entry.ts}">
              ${renderIcon("history", { size: 13 })} Restaurar este precio
            </button>`
          : ""
      }
    </article>`;
}

export function abrirHistorialProducto(product: ProductoCatalogo): void {
  const nombre = product.name ?? product.modelo ?? "Producto";

  const overlay = document.createElement("div");
  overlay.className = "producto-historial";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", `Historial de ${nombre}`);

  const panel = document.createElement("div");
  panel.className = "producto-historial__panel";

  const close = (): void => {
    animate(
      overlay,
      { opacity: 0 },
      { duration: 0.14, ease: [0.16, 1, 0.3, 1] },
    );
    const panelEl = overlay.querySelector<HTMLElement>(".producto-historial__panel");
    if (panelEl) {
      animate(
        panelEl,
        { opacity: 0, scale: 0.98 },
        { duration: 0.14, ease: [0.16, 1, 0.3, 1] },
      );
    }
    window.setTimeout(() => overlay.remove(), 150);
    document.removeEventListener("keydown", handleKey);
  };
  const handleKey = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  };

  overlay.appendChild(panel);

  const renderList = async (): Promise<void> => {
    const historial = await getProductHistory(product.id);
    const precioActual = getPrecioLocal(product);

    const entradas = historial
      .map((entry) => renderEntradaHistorial(entry))
      .join("");

    panel.innerHTML = `
      <header class="producto-historial__header">
        <div class="producto-historial__icon" aria-hidden="true">${renderIcon("history", { size: 22 })}</div>
        <div class="producto-historial__head">
          <h3 class="producto-historial__title">Historial de ${escapeHtml(nombre)}</h3>
          <p class="producto-historial__subtitle" title="${escapeHtml(product.id)}">
            ${historial.length} cambio(s) · Precio actual: ${formatPrecio(precioActual)}
          </p>
        </div>
        <button type="button" class="app-close-btn producto-historial__close" data-close aria-label="Cerrar" title="Cerrar">
          ${renderIcon("x", { size: 18 })}
        </button>
      </header>
      <div class="producto-historial__list">
        ${
          entradas
            ? entradas
            : `<div class="empty-state">
                <div class="empty-state__icon" aria-hidden="true">${renderIcon("information", { size: 26 })}</div>
                <h2 class="empty-state__title">Sin historial</h2>
                <p class="empty-state__text">Los cambios de nombre, precio, catálogo o categoría que hagas desde este panel quedarán registrados aquí.</p>
              </div>`
        }
      </div>
    `;

    panel.querySelector("[data-close]")?.addEventListener("click", close);

    panel.querySelectorAll<HTMLButtonElement>("[data-restaurar]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const ts = Number(btn.dataset.restaurar);
        const entry = historial.find((item) => item.ts === ts);
        if (!entry) return;
        void restaurarPrecioDesdeHistorial(product, entry).then(() => {
          void renderList();
        });
      });
    });
  };

  let pressOnBackdrop = false;
  overlay.addEventListener("pointerdown", (event) => {
    pressOnBackdrop = event.target === overlay;
  });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay && pressOnBackdrop) close();
  });
  document.addEventListener("keydown", handleKey);

  document.body.appendChild(overlay);
  animate(
    overlay,
    { opacity: [0, 1] },
    { duration: 0.2, ease: [0.16, 1, 0.3, 1] },
  );
  animate(
    panel,
    { opacity: [0, 1], scale: [0.98, 1] },
    { duration: 0.24, ease: [0.16, 1, 0.3, 1] },
  );
  void renderList();
}
