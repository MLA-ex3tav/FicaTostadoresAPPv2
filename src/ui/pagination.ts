/**
 * Paginación reutilizable para las listas de la app.
 * Cada vista usa una clave propia para recordar su página actual.
 */

export const PAGE_SIZE = 30;

const pageState = new Map<string, number>();

/** Página actual de una vista (1-based). */
export function getPage(key: string): number {
  return pageState.get(key) ?? 1;
}

/** Fuerza la página a 1 (al buscar/filtrar o al refrescar la lista). */
export function resetPage(key: string): void {
  pageState.delete(key);
}

/** Fija la página actual (1-based), por ejemplo para mostrar una fila concreta. */
export function setPage(key: string, page: number): void {
  if (!Number.isFinite(page)) return;
  pageState.set(key, Math.max(1, Math.floor(page)));
}

/** Número total de páginas dado un conteo. */
export function totalPagesOf(count: number): number {
  return Math.max(1, Math.ceil(count / PAGE_SIZE));
}

/** Devuelve el slice de items correspondiente a la página actual de `key`. */
export function pageSlice<T>(key: string, items: T[]): T[] {
  const pages = totalPagesOf(items.length);
  const page = Math.min(getPage(key), pages);
  pageState.set(key, page);
  const start = (page - 1) * PAGE_SIZE;
  return items.slice(start, start + PAGE_SIZE);
}

function paginationHtml(
  page: number,
  pages: number,
): string {
  const ellipsis = `<span class="pagination__ellipsis" aria-hidden="true">…</span>`;

  let numbers = "";
  const start = Math.max(1, Math.min(page - 2, pages - 4));
  const end = Math.min(pages, start + 4);
  for (let p = start; p <= end; p++) {
    numbers += `<button type="button" class="pagination__num${p === page ? " is-active" : ""}" data-page="${p}" aria-label="Página ${p}" ${p === page ? 'aria-current="page"' : ""}>${p}</button>`;
  }
  if (start > 1) numbers = `<button type="button" class="pagination__num" data-page="1" aria-label="Página 1">1</button>${start > 2 ? ellipsis : ""}${numbers}`;
  if (end < pages) numbers += `${end < pages - 1 ? ellipsis : ""}<button type="button" class="pagination__num" data-page="${pages}" aria-label="Página ${pages}">${pages}</button>`;

  return `
    <div class="pagination" role="navigation" aria-label="Paginación">
      <div class="pagination__controls">
        <button type="button" class="pagination__arrow" data-page="${page - 1}" aria-label="Página anterior" ${page <= 1 ? "disabled" : ""}>‹</button>
        ${numbers}
        <button type="button" class="pagination__arrow" data-page="${page + 1}" aria-label="Página siguiente" ${page >= pages ? "disabled" : ""}>›</button>
      </div>
    </div>
  `;
}

/**
 * Renderiza los controles de paginación dentro de `container`.
 * `onNavigate` se llama tras cambiar de página (la vista re-renderiza su lista).
 */
export function renderPagination(
  container: HTMLElement,
  key: string,
  total: number,
  onNavigate: () => void,
): void {
  const pages = totalPagesOf(total);
  const page = Math.min(getPage(key), pages);
  pageState.set(key, page);

  if (pages <= 1) {
    container.innerHTML = "";
    return;
  }

  container.innerHTML = paginationHtml(page, pages);

  container.querySelectorAll<HTMLButtonElement>("[data-page]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = Number(btn.dataset.page);
      if (!Number.isFinite(target) || target < 1 || target > pages) return;
      if (target === page) return;
      pageState.set(key, target);
      onNavigate();
    });
  });
}