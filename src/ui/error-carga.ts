import { mensajeErrorCarga } from "../lib/error-texto";
import { refreshSolicitudes, type SolicitudesState } from "../services/solicitudes";
import { renderIcon } from "./icons";

const esc = (value: string): string =>
  value.replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!,
  );

type EstadoCarga = Pick<SolicitudesState, "error" | "refreshing" | "lastSuccessfulSyncAt">;

function botonReintentar(state: EstadoCarga): string {
  return `<button type="button" class="btn btn--secondary btn--sm" data-reintentar-carga ${state.refreshing ? "disabled" : ""}>
    ${renderIcon("refresh", { size: 14 })} ${state.refreshing ? "Reintentando…" : "Reintentar"}
  </button>`;
}

/** Panel completo: falló la carga y no hay nada guardado que mostrar. */
export function htmlErrorCarga(titulo: string, state: EstadoCarga): string {
  return `
    <div class="empty-state" role="alert">
      <div class="empty-state__icon" aria-hidden="true">${renderIcon("alertCircle", { size: 26 })}</div>
      <h2 class="empty-state__title">${esc(titulo)}</h2>
      <p class="empty-state__text">${esc(mensajeErrorCarga(state.error))}</p>
      <div class="empty-state__actions">${botonReintentar(state)}</div>
    </div>`;
}

/** Línea de aviso: hay datos, pero no son los últimos. */
export function htmlDatosDesactualizados(state: EstadoCarga): string {
  if (!state.error) return "";
  const hora = state.lastSuccessfulSyncAt
    ? new Date(state.lastSuccessfulSyncAt).toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit", hour12: false })
    : "";
  return `
    <div class="aviso-carga" role="status">
      <span class="aviso-carga__icono" aria-hidden="true">${renderIcon("alertCircle", { size: 16 })}</span>
      <span class="aviso-carga__texto"><strong>${hora ? `Datos de las ${esc(hora)}` : "Datos guardados en este equipo"}.</strong> ${esc(mensajeErrorCarga(state.error))}</span>
      ${botonReintentar(state)}
    </div>`;
}

if (typeof document !== "undefined") {
  document.addEventListener("click", (event) => {
    const boton = (event.target as HTMLElement | null)?.closest?.<HTMLButtonElement>("[data-reintentar-carga]");
    if (!boton || boton.disabled) return;
    boton.disabled = true;
    void refreshSolicitudes();
  });
}
