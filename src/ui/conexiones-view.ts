import {
  initialChecks,
  runConnectionChecks,
  summarizeChecks,
  type CheckStatus,
  type ConnectionCheck,
} from "../lib/connections";
import { getNetworkState, onNetworkChange } from "../lib/network";
import { clearRejectedOps, listRejectedOps, pendingCount } from "../lib/offline-queue";
import { renderIcon } from "./icons";
import { showToast } from "./toast";
import { pageSlice, renderPagination } from "./pagination";

const PANEL_ID = "conexiones-list";

const CONEXIONES_PAG_KEY = "conexiones";

let running = false;
let lastRunAt: number | null = null;
let lastChecks: ConnectionCheck[] | null = null;
let progressChecks: ConnectionCheck[] | null = null;

function escapeHtml(value: string): string {
  const entities: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };

  return value.replace(/[&<>"']/g, (char) => entities[char] ?? char);
}

function statusLabel(status: CheckStatus): string {
  switch (status) {
    case "ok":
      return "Operativo";
    case "warn":
      return "Atención";
    case "error":
      return "Error";
    case "checking":
      return "Comprobando…";
  }
}

function statusTextClass(status: CheckStatus): string {
  switch (status) {
    case "ok":
      return "status-text status-text--done";
    case "warn":
      return "status-text status-text--pending";
    case "error":
      return "status-text status-text--error";
    case "checking":
      return "status-text status-text--progress";
  }
}

function renderCheckRow(check: ConnectionCheck): string {
  const latency =
    check.latencyMs !== null
      ? `<span class="conn-latency">${check.latencyMs} ms</span>`
      : "";

  return `
    <div class="conn-row">
      <span class="conn-row__icon" aria-hidden="true">${renderIcon(check.icon, { size: 20 })}</span>
      <div class="conn-row__body">
        <span class="conn-row__label">${escapeHtml(check.label)}</span>
        <span class="conn-row__detail">${escapeHtml(check.detail)}</span>
      </div>
      <div class="conn-row__meta">
        <span class="${statusTextClass(check.status)}">${statusLabel(check.status)}</span>
        ${latency}
      </div>
    </div>
  `;
}

function setButtonsLoading(isLoading: boolean): void {
  const btns = document.querySelectorAll<HTMLButtonElement>(
    '[data-action="reintentar-conexiones"]',
  );
  btns.forEach((btn) => {
    btn.disabled = isLoading;
    btn.innerHTML = `${renderIcon("refresh", { size: 16, className: isLoading ? "spin-icon" : "" })} ${isLoading ? "Comprobando…" : "Reintentar conexiones"}`;
  });
}

function renderChecks(checks: ConnectionCheck[]): void {
  const panel = document.getElementById(PANEL_ID);
  if (!panel) return;

  const updated = lastRunAt
    ? `Última comprobación: ${new Date(lastRunAt).toLocaleTimeString()}`
    : "Comprobando por primera vez…";

  const pageChecks = pageSlice(CONEXIONES_PAG_KEY, checks);

  panel.innerHTML = `
    <div class="conn-list">
      ${pageChecks.map(renderCheckRow).join("")}
    </div>
    <div class="pagination-anchor" data-conexiones-pager></div>
    <div class="conn-updated">${updated} · Usa «Reintentar conexiones» para actualizar.</div>
    <div class="conn-updated" data-conn-queue></div>
  `;

  const pagerEl = panel.querySelector<HTMLElement>("[data-conexiones-pager]");
  if (pagerEl) {
    renderPagination(pagerEl, CONEXIONES_PAG_KEY, checks.length, () => {
      if (lastChecks) renderChecks(lastChecks);
    });
  }

  void renderColaInfo(panel);
}

/** Estado de la cola offline: pendientes y operaciones rechazadas. */
async function renderColaInfo(panel: HTMLElement): Promise<void> {
  const host = panel.querySelector<HTMLElement>("[data-conn-queue]");
  if (!host) return;

  try {
    const [pendientes, rechazadas] = await Promise.all([
      pendingCount(),
      listRejectedOps(),
    ]);

    if (pendientes === 0 && rechazadas.length === 0) {
      host.textContent = "Cambios pendientes: ninguno.";
      return;
    }

    const partes: string[] = [];
    if (pendientes > 0) {
      partes.push(
        `${pendientes} cambio(s) esperando conexión; se envían solos al reconectar`,
      );
    }
    if (rechazadas.length > 0) {
      const ultimo = rechazadas[rechazadas.length - 1];
      partes.push(
        `${rechazadas.length} rechazado(s) por el servidor (${ultimo.error})`,
      );
    }

    host.innerHTML = `<span>${partes.join(" · ")}.</span>${
      rechazadas.length > 0
        ? ' <button type="button" class="text-link" data-conn-queue-clear>Limpiar registro</button>'
        : ""
    }`;

    host
      .querySelector<HTMLButtonElement>("[data-conn-queue-clear]")
      ?.addEventListener("click", async () => {
        const total = await clearRejectedOps();
        showToast({
          title: "Registro limpiado",
          message: `${total} operación(es) rechazada(s) olvidadas.`,
          tone: "info",
        });
        void renderColaInfo(panel);
      });
  } catch {
    host.textContent = "";
  }
}

function setSidebarChecking(): void {
  const iconEl = document.getElementById("conn-status-icon");

  if (iconEl) {
    iconEl.dataset.status = "checking";
    iconEl.title = "Comprobando conexiones…";
  }
}

function updateSidebarStatus(checks: ConnectionCheck[]): void {
  const overall = summarizeChecks(checks);
  const iconEl = document.getElementById("conn-status-icon");

  if (iconEl) {
    iconEl.dataset.status = overall;
    iconEl.title =
      overall === "ok"
        ? "Conexiones operativas"
        : overall === "warn"
          ? "Conexión parcial · Ver conexiones en Ajustes"
          : "Sin conexión · Ver conexiones en Ajustes";
  }
}

export async function runConexiones(options: { force?: boolean } = {}): Promise<void> {
  if (running || (lastChecks && !options.force)) return;

  running = true;
  setButtonsLoading(true);
  setSidebarChecking();

  try {
    // Cada comprobación actualiza su propia fila (sin loader global).
    const checks = await runConnectionChecks((partial) => {
      progressChecks = partial;
      renderChecks(partial);
    });
    lastRunAt = Date.now();
    lastChecks = checks;
    renderChecks(checks);
    updateSidebarStatus(checks);
  } finally {
    progressChecks = null;
    running = false;
    setButtonsLoading(false);
  }
}

/**
 * Vuelve a pintar el estado actual de las conexiones en su panel dentro de
 * Ajustes. Si nunca se han comprobado, muestra el estado inicial "Comprobando…".
 */
export function mountConexionesList(): void {
  renderChecks(progressChecks ?? lastChecks ?? initialChecks());
  setButtonsLoading(running);
}

/** Ejecuta un reintento manual de todas las conexiones con notificación de estado. */
export async function reintentarConexiones(): Promise<void> {
  if (running) return;

  showToast({
    title: "Comprobando conexiones",
    message: "Verificando estado de red y servicios web…",
    tone: "info",
    icon: "refresh",
    durationMs: 3000,
  });

  await runConexiones({ force: true });

  if (lastChecks) {
    const overall = summarizeChecks(lastChecks);
    if (overall === "ok") {
      showToast({
        title: "Conexiones operativas",
        message: "Todos los servicios responden correctamente.",
        tone: "success",
        icon: "check",
      });
    } else if (overall === "warn") {
      showToast({
        title: "Conexión parcial",
        message: "Algunos servicios tienen advertencias o latencia alta.",
        tone: "warning",
        icon: "information",
      });
    } else {
      showToast({
        title: "Problemas de conexión",
        message: "Uno o más servicios reportaron error.",
        tone: "error",
        icon: "close",
      });
    }
  }
}

/** Mantiene vivo el estado de la red local en la lista de comprobaciones. */
function applyRedStatus(): void {
  if (!lastChecks) return;

  const index = lastChecks.findIndex((check) => check.id === "red");
  if (index < 0) return;

  const red = getNetworkState();
  lastChecks[index] = {
    ...lastChecks[index],
    status: red === "online" ? "ok" : red === "degraded" ? "warn" : "error",
    detail:
      red === "online"
        ? "Conectado a la red"
        : red === "degraded"
          ? "Red disponible, servicio web con problemas"
          : "Sin conexión de red",
  };
  renderChecks([...lastChecks]);
  updateSidebarStatus([...lastChecks]);
}

export function initConexionesView(): void {
  // Delegación a nivel de documento: el botón de reintento vive dentro de la
  // sección Ajustes y se vuelve a renderizar cada vez que se cambia de pestaña.
  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest('[data-action="reintentar-conexiones"]')) {
      void reintentarConexiones();
    }
  });

  onNetworkChange(() => applyRedStatus());
}
