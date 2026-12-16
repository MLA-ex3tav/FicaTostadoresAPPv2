/**
 * Render por lotes (chunks) para listas grandes.
 * Inserta las filas cediendo al hilo principal entre cada lote, así cargar
 * una sección no congela la interfaz. Si se inicia una renderización nueva
 * sobre el mismo `<tbody>`, la anterior se cancela.
 */

import { animate } from "motion";

const generations = new WeakMap<HTMLElement, number>();

/** Posición actual del contenido principal, antes de reemplazar una lista. */
export function scrollActualContenido(): number {
  return document.querySelector<HTMLElement>(".content")?.scrollTop ?? 0;
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

/**
 * Inserta las filas HTML en `tbody` por lotes.
 * @param rows Arreglo de `<tr>…</tr>` (uno por elemento).
 * @param chunkSize Filas por lote antes de ceder al hilo principal.
 * @returns `true` si completó, `false` si otra renderización la reemplazó.
 */
export async function renderRowsChunked(
  tbody: HTMLTableSectionElement,
  rows: string[],
  chunkSize = 50,
  scrollTopGuard?: number,
): Promise<boolean> {
  const gen = (generations.get(tbody) ?? 0) + 1;
  generations.set(tbody, gen);

  const container = tbody.closest<HTMLElement>(".content, .cotizacion-modal__body, [class*='content']");
  // El llamador pudo reemplazar el esqueleto de la tabla antes de entrar aquí,
  // lo que reinicia scrollTop. `scrollTopGuard` conserva la posición previa.
  const savedScrollTop =
    typeof scrollTopGuard === "number"
      ? scrollTopGuard
      : container?.scrollTop ?? 0;

  tbody.innerHTML = "";

  if (rows.length === 0) return true;

  const fragment = document.createDocumentFragment();
  for (let index = 0; index < rows.length; index++) {
    // Si otro render tomó el control del tbody, se descarta el trabajo pendiente.
    if (generations.get(tbody) !== gen) return false;

    const template = document.createElement("template");
    template.innerHTML = rows[index].trim();
    const node = template.content.firstElementChild;
    if (node) {
      fragment.appendChild(node);
    }

    if (fragment.childElementCount >= chunkSize) {
      tbody.appendChild(fragment);
      if (container && savedScrollTop > 0) {
        container.scrollTop = savedScrollTop;
      }
      await nextFrame();
    }
  }

  if (fragment.childElementCount > 0) {
    tbody.appendChild(fragment);
  }

  if (container && savedScrollTop > 0) {
    container.scrollTop = savedScrollTop;
  }

  if (rows.length <= 200) {
    animate(
      tbody,
      { opacity: [0.4, 1] },
      { duration: 0.3, ease: [0.16, 1, 0.3, 1] },
    );
  }

  return true;
}
