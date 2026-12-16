import { animate } from "motion";

let loaderEl: HTMLElement | null = null;
let refCount = 0;

let topLoaderEl: HTMLElement | null = null;
let topRefCount = 0;

/** Muestra un overlay con spinner centrado (sin recuadro ni texto). */
export function mostrarLoader(_mensaje?: string): void {
  refCount += 1;

  if (loaderEl) {
    return;
  }

  loaderEl = document.createElement("div");
  loaderEl.className = "app-loader";
  loaderEl.setAttribute("role", "status");
  loaderEl.setAttribute("aria-live", "polite");
  loaderEl.innerHTML = `
    <span class="app-loader__spinner" aria-hidden="true"></span>`;

  document.body.appendChild(loaderEl);
  animate(
    loaderEl,
    { opacity: [0, 1] },
    { duration: 0.16, ease: [0.16, 1, 0.3, 1] },
  );
}

/** Oculta el overlay (solo si no hay más loaders activos). */
export function ocultarLoader(): void {
  refCount = Math.max(0, refCount - 1);

  if (refCount === 0 && loaderEl) {
    const el = loaderEl;
    animate(
      el,
      { opacity: 0 },
      { duration: 0.14, ease: [0.16, 1, 0.3, 1] },
    );
    window.setTimeout(() => {
      el.remove();
    }, 160);
    loaderEl = null;
  }
}

/**
 * Ejecuta una promesa mostrando el loader solo si tarda más de ~200 ms
 * (en un PC rápido la operación termina al instante y no se muestra nada).
 */
export async function conLoader<T>(
  promise: Promise<T> | (() => Promise<T>),
  mensaje?: string,
): Promise<T> {
  let shown = false;
  const timer = window.setTimeout(() => {
    mostrarLoader(mensaje);
    shown = true;
  }, 200);

  try {
    return await (typeof promise === "function" ? promise() : promise);
  } finally {
    window.clearTimeout(timer);
    if (shown) {
      ocultarLoader();
    }
  }
}

/** Muestra una barra fina arriba indicando que se están actualizando datos. */
export function mostrarTopLoader(): void {
  topRefCount += 1;
  if (topLoaderEl) return;

  topLoaderEl = document.createElement("div");
  topLoaderEl.className = "top-loader";
  topLoaderEl.setAttribute("role", "status");
  topLoaderEl.setAttribute("aria-label", "Actualizando datos");
  topLoaderEl.innerHTML =
    '<span class="top-loader__bar" aria-hidden="true"></span>';

  document.body.appendChild(topLoaderEl);
  void topLoaderEl.offsetWidth;
  animate(
    topLoaderEl,
    { opacity: [0, 1] },
    { duration: 0.16, ease: [0.16, 1, 0.3, 1] },
  );
}

/** Oculta la barra superior (solo si no hay más refrescos activos). */
export function ocultarTopLoader(): void {
  topRefCount = Math.max(0, topRefCount - 1);

  if (topRefCount === 0 && topLoaderEl) {
    const el = topLoaderEl;
    topLoaderEl = null;
    animate(
      el,
      { opacity: 0 },
      { duration: 0.16, ease: [0.16, 1, 0.3, 1] },
    );
    window.setTimeout(() => el.remove(), 200);
  }
}

/** Ejecuta una promesa mostrando la barra superior mientras dure. */
export async function conTopLoader<T>(
  promise: Promise<T> | (() => Promise<T>),
): Promise<T> {
  mostrarTopLoader();
  try {
    return await (typeof promise === "function" ? promise() : promise);
  } finally {
    ocultarTopLoader();
  }
}
