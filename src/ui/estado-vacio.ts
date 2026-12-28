import { renderIcon, type IconName } from "./icons";

const esc = (value: string): string =>
  value.replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!,
  );

interface EstadoVacio {
  titulo: string;
  texto?: string;
  icono?: IconName;
  accion?: {
    texto: string;
    /** Selector del botón que ya hace esto en la pantalla (la barra, el menú…). */
    pulsa: string;
    /** Crear algo va en naranja; limpiar o cambiar de sección, no. */
    primaria?: boolean;
  };
}

/** Pantalla sin nada que mostrar: dice por qué y deja a mano qué hacer. */
export function htmlVacio({ titulo, texto, icono = "information", accion }: EstadoVacio): string {
  return `
    <div class="empty-state">
      <div class="empty-state__icon" aria-hidden="true">${renderIcon(icono, { size: 26 })}</div>
      <h2 class="empty-state__title">${esc(titulo)}</h2>
      ${texto ? `<p class="empty-state__text">${esc(texto)}</p>` : ""}
      ${
        accion
          ? `<div class="empty-state__actions"><button type="button" class="btn btn--${accion.primaria ? "primary" : "secondary"}" data-pulsa="${esc(accion.pulsa)}">${esc(accion.texto)}</button></div>`
          : ""
      }
    </div>`;
}

/** Búsqueda sin resultados; `campo` es el id del buscador. */
export function htmlSinResultados(texto: string, campo: string): string {
  return htmlVacio({
    titulo: "Sin resultados",
    texto,
    icono: "search",
    accion: { texto: "Limpiar búsqueda", pulsa: `[data-clear="${campo}"]` },
  });
}

if (typeof document !== "undefined") {
  document.addEventListener("click", (event) => {
    const boton = (event.target as HTMLElement | null)?.closest?.<HTMLElement>("[data-pulsa]");
    if (boton?.dataset.pulsa) document.querySelector<HTMLElement>(boton.dataset.pulsa)?.click();
  });
}
