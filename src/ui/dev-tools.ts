import { makeDevButtonDraggable } from "./dev-button-drag";
import { renderIcon } from "./icons";
/**
 * Panel flotante de herramientas de desarrollo (solo en `import.meta.env.DEV`).
 * Permite activar el backend simulado y elegir qué error de Firebase inyectar.
 */

import {
  DEV_ERRORS,
  getDevModeConfig,
  isDevEnvironment,
  setDevModeConfig,
  subscribeDevMode,
  type DevErrorMode,
  type DevModeConfig,
} from "../lib/dev-mode";

let mounted = false;

import "./dev-tools.css";

function errorOptions(): string {
  return [
    `<option value="none">Sin errores (todo OK)</option>`,
    `<option value="random">Aleatorio según probabilidad</option>`,
    ...DEV_ERRORS.map((entry) => `<option value="${entry.key}">${entry.label}</option>`),
  ].join("");
}

export function initDevTools(): void {
  if (!isDevEnvironment() || mounted) return;
  if (document.getElementById("dev-tools")) return;
  mounted = true;

  const root = document.createElement("div");
  root.id = "dev-tools";
  root.className = "devtools devtools--desktop";
  root.innerHTML = `
    <button type="button" class="devtools__fab" data-fab aria-expanded="false" aria-controls="dev-tools-panel" title="Herramientas de desarrollo (modo dev)">DEV</button>
    <div class="devtools__panel" id="dev-tools-panel" data-panel role="region" aria-label="Herramientas de desarrollo" hidden>
      <div class="devtools__head">
        <div><span class="devtools__eyebrow">ENTORNO DE PRUEBAS</span><strong>Herramientas DEV</strong></div>
        <button title="Cerrar" type="button" class="devtools__close" data-close aria-label="Cerrar">${renderIcon("x", { size: 18 })}</button>
      </div>
      <nav class="devtools__nav" role="tablist" aria-label="Secciones de herramientas DEV">
        <button type="button" role="tab" data-dev-tab="datos" aria-selected="true" class="is-active">Datos</button>
        <button type="button" role="tab" data-dev-tab="pruebas" aria-selected="false">Pruebas</button>
        <button type="button" role="tab" data-dev-tab="errores" aria-selected="false">Errores</button>
        <button type="button" role="tab" data-dev-tab="sistema" aria-selected="false">Sistema</button>
      </nav>

      <section class="devtools__panel-section" data-dev-panel="datos" role="tabpanel">
        <div class="devtools__row">
          <span>Backend simulado <span class="devtools__badge is-off" data-badge>OFF</span></span>
          <input type="checkbox" data-enabled aria-label="Backend simulado" />
        </div>
        <p class="devtools__hint">Los datos simulados se guardan en este dispositivo. Cambiar de entorno recarga la app.</p>

        <p class="devtools__section-label">Datos reales</p>
        <div class="devtools__quick">
          <button type="button" data-snapshot><span>Usar datos reales</span><small>Crea una copia privada en este PC</small></button>
        </div>
        <p class="devtools__hint" data-source>La copia se descarga una vez. Tus cambios locales no se envían a la base de datos. Actualizar datos reales sí consulta la web y consume lecturas de Firebase.</p>

        <p class="devtools__section-label">Crear registros de prueba</p>
        <div class="devtools__quick">
          <button type="button" data-create="cotizacion"><span>＋ Crear cotización</span><small>Cotización normal lista para revisar</small></button>
          <button type="button" data-create="ot"><span>＋ Crear OT</span><small>Orden de trabajo en estado por iniciar</small></button>
          <button type="button" data-create="mantencion"><span>＋ Crear cotización de mantención</span><small>Modo mantención, sin precios de productos</small></button>
          <button type="button" data-create="soporte"><span>＋ Crear solicitud de soporte técnico</span><small>Equipo y falla incluidos</small></button>
        </div>
        <p class="devtools__feedback" data-feedback role="status" aria-live="polite">Activa la simulación para crear registros de prueba.</p>
      </section>

      <section class="devtools__panel-section" data-dev-panel="pruebas" role="tabpanel" hidden>
        <p class="devtools__section-label">Interfaz y avisos</p>
        <div class="devtools__quick">
          <button type="button" data-test="loading"><span>Probar pantalla de carga</span><small>Logo y spinner de inicio durante 4 s</small></button>
          <button type="button" data-test="update"><span>Probar actualización disponible</span><small>Modal de nueva versión con descarga simulada</small></button>
          <button type="button" data-test="toast"><span>Probar notificación interna</span><small>Toast dentro de la aplicación</small></button>
          <button type="button" data-test="native"><span>Probar notificación externa</span><small>Aviso nativo del sistema (Windows)</small></button>
          <button type="button" data-test="correo"><span>Probar envío de correo</span><small>Animación del avión, sin enviar nada</small></button>
          <button type="button" data-test="correos"><span>Probar envío de varios correos</span><small>Simula 3 clientes a la vez</small></button>
          <button type="button" data-test="correo-falla"><span>Probar correo que falla</span><small>El avión se cae; al reintentar, sale bien</small></button>
        </div>
      </section>

      <section class="devtools__panel-section" data-dev-panel="errores" role="tabpanel" hidden>
        <p class="devtools__section-label">Simulación de fallos</p>
        <label class="devtools__field">
          <span>Error a inyectar (simula fallos de Firebase)</span>
          <select data-error>${errorOptions()}</select>
        </label>
        <label class="devtools__field">
          <span>Probabilidad aleatoria: <b data-rate-val>30%</b></span>
          <input type="range" min="0" max="100" step="5" data-rate />
        </label>
        <label class="devtools__field">
          <span>Latencia simulada (ms)</span>
          <input type="number" min="0" step="50" data-latency value="0" />
        </label>
      </section>

      <section class="devtools__panel-section" data-dev-panel="sistema" role="tabpanel" hidden>
        <p class="devtools__section-label">Estado y mantenimiento</p>
        <div class="devtools__stats" data-stats>—</div>
        <div class="devtools__actions">
          <button type="button" class="devtools__btn" data-reset>Datos demo</button>
          <button type="button" class="devtools__btn" data-clear>Vaciar</button>
          <button type="button" class="devtools__btn is-primary" data-reload>Recargar</button>
        </div>
      </section>
    </div>
  `;
  document.body.appendChild(root);

  const fab = root.querySelector<HTMLButtonElement>("[data-fab]")!;
  makeDevButtonDraggable(fab);
  const panel = root.querySelector<HTMLElement>("[data-panel]")!;
  const enabled = root.querySelector<HTMLInputElement>("[data-enabled]")!;
  const errorSel = root.querySelector<HTMLSelectElement>("[data-error]")!;
  const rate = root.querySelector<HTMLInputElement>("[data-rate]")!;
  const rateVal = root.querySelector<HTMLElement>("[data-rate-val]")!;
  const latency = root.querySelector<HTMLInputElement>("[data-latency]")!;
  const badge = root.querySelector<HTMLElement>("[data-badge]")!;
  const stats = root.querySelector<HTMLElement>("[data-stats]")!;

  const tabButtons = Array.from(root.querySelectorAll<HTMLButtonElement>("[data-dev-tab]"));
  const tabPanels = Array.from(root.querySelectorAll<HTMLElement>("[data-dev-panel]"));
  const activateTab = (id: string): void => {
    tabButtons.forEach((btn) => {
      const active = btn.dataset.devTab === id;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
      btn.tabIndex = active ? 0 : -1;
    });
    tabPanels.forEach((section) => {
      section.hidden = section.dataset.devPanel !== id;
    });
  };
  tabButtons.forEach((btn) => {
    btn.addEventListener("click", () => activateTab(btn.dataset.devTab ?? "datos"));
  });
  activateTab("datos");

  const render = (config: DevModeConfig): void => {
    enabled.checked = config.enabled;
    errorSel.value = config.error;
    rate.value = String(Math.round(config.errorRate * 100));
    rateVal.textContent = `${Math.round(config.errorRate * 100)}%`;
    latency.value = String(config.latencyMs);
    badge.textContent = config.enabled ? "ON" : "OFF";
    badge.className = `devtools__badge ${config.enabled ? "is-on" : "is-off"}`;
    root.classList.toggle("devtools--on", config.enabled);
    fab.textContent = config.enabled ? "DEV · LOCAL" : "DEV";
    const snapshotButton = root.querySelector<HTMLButtonElement>("[data-snapshot]")!;
    snapshotButton.disabled = !config.enabled;
    snapshotButton.querySelector("span")!.textContent = config.source === "snapshot" ? "Actualizar datos reales" : "Usar datos reales";
    snapshotButton.querySelector("small")!.textContent = config.source === "snapshot"
      ? "Reemplaza la copia local por los datos actuales"
      : "Crea una copia privada en este PC";
    root.querySelector<HTMLElement>("[data-source]")!.textContent = config.source === "snapshot"
      ? "Estás trabajando en tu copia privada. Crear, editar y eliminar solo afecta este PC. No se sincroniza con producción."
      : "La copia se descarga una vez. Tus cambios locales no se envían a la base de datos.";
    root.querySelectorAll<HTMLButtonElement>("[data-create]").forEach((button) => { button.disabled = !config.enabled; });
    errorSel.disabled = !config.enabled;
    rate.disabled = !config.enabled || config.error !== "random";
    latency.disabled = !config.enabled;
    root.querySelector<HTMLElement>("[data-feedback]")!.textContent = config.enabled
      ? "Un clic agrega un registro local, sin enviar datos reales."
      : "Activa la simulación para crear registros de prueba.";
  };

  const refreshStats = (): void => {
    void import("../lib/dev-backend").then(({ getDevStoreStats }) => {
      const s = getDevStoreStats();
      stats.textContent = `Perfiles: ${s.operadores} · Solicitudes: ${s.solicitudes} · Productos: ${s.productos} · Gmail: ${s.gmailConfigurado ? "sí" : "no"}`;
    });
  };

  fab.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    fab.setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden) refreshStats();
  });
  root.querySelector("[data-close]")?.addEventListener("click", () => {
    panel.hidden = true;
    fab.setAttribute("aria-expanded", "false");
    fab.focus();
  });

  enabled.addEventListener("change", () => {
    setDevModeConfig({ enabled: enabled.checked });
    window.location.reload();
  });
  errorSel.addEventListener("change", () => {
    setDevModeConfig({ error: errorSel.value as DevErrorMode });
  });
  rate.addEventListener("input", () => {
    rateVal.textContent = `${rate.value}%`;
    setDevModeConfig({ errorRate: Number(rate.value) / 100 });
  });
  latency.addEventListener("change", () => {
    const value = Math.max(0, Number(latency.value) || 0);
    latency.value = String(value);
    setDevModeConfig({ latencyMs: value });
  });

  root.querySelector("[data-reset]")?.addEventListener("click", () => {
    if (getDevModeConfig().source === "snapshot") {
      setDevModeConfig({ source: "demo" });
      window.location.reload();
      return;
    }
    void import("../lib/dev-backend").then(({ resetDevStore }) => {
      resetDevStore();
      refreshStats();
    });
  });
  root.querySelector("[data-clear]")?.addEventListener("click", () => {
    void import("../lib/dev-backend").then(({ clearDevStore }) => {
      clearDevStore();
      refreshStats();
    });
  });
  root.querySelector("[data-reload]")?.addEventListener("click", () => {
    window.location.reload();
  });

  root.querySelector<HTMLButtonElement>("[data-snapshot]")!.addEventListener("click", async () => {
    const button = root.querySelector<HTMLButtonElement>("[data-snapshot]")!;
    const feedback = root.querySelector<HTMLElement>("[data-feedback]")!;
    const force = getDevModeConfig().source === "snapshot";
    const confirmado = window.confirm(
      force
        ? "Se reemplazará la copia local con los datos reales actuales y se consumirán lecturas de Firebase. Se perderán los cambios de prueba de este PC. ¿Continuar?"
        : "Se leerán datos reales de la web y se consumirán lecturas de Firebase para crear la copia local. ¿Continuar?",
    );
    if (!confirmado) return;
    button.disabled = true;
    enabled.disabled = true;
    feedback.textContent = force
      ? "Actualizando la copia con los datos reales actuales…"
      : "Leyendo los datos reales para crear tu copia local…";
    try {
      const { prepareDevSnapshot } = await import("../lib/dev-snapshot");
      await prepareDevSnapshot({ force });
      setDevModeConfig({ source: "snapshot" });
      window.location.reload();
    } catch (error) {
      feedback.textContent = error instanceof Error
        ? error.message
        : force ? "No se pudo actualizar la copia local." : "No se pudo crear la copia local.";
      button.disabled = false;
      enabled.disabled = false;
    }
  });

  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { panel.hidden = true; fab.setAttribute("aria-expanded", "false"); fab.focus(); }
  });
  root.querySelectorAll<HTMLButtonElement>("[data-create]").forEach((button) => {
    button.addEventListener("click", async () => {
      const feedback = root.querySelector<HTMLElement>("[data-feedback]")!;
      button.disabled = true;
      try {
        const { createDevSolicitud } = await import("../lib/dev-backend");
        const tipo = button.dataset.create as "cotizacion" | "soporte" | "mantencion" | "ot";
        createDevSolicitud(tipo);
        refreshStats();
        feedback.textContent =
          tipo === "soporte"
            ? "Solicitud de soporte creada."
            : tipo === "mantencion"
              ? "Cotización de mantención creada."
              : tipo === "ot"
                ? "Orden de trabajo creada."
                : "Cotización de prueba creada.";
        const { refreshSolicitudes } = await import("../services/solicitudes");
        await refreshSolicitudes();
      } catch {
        feedback.textContent = "No se pudo completar la acción. Revisa la simulación y vuelve a intentar.";
      } finally { button.disabled = !enabled.checked; }
    });
  });

  const probarCarga = (): void => {
    const splash = document.getElementById("app-splash");
    if (!splash) return;
    splash.classList.remove("is-hidden");
    const continueBtn = splash.querySelector<HTMLButtonElement>(".app-splash__continue");
    if (continueBtn) continueBtn.hidden = true;
    window.setTimeout(() => splash.classList.add("is-hidden"), 4000);
  };

  const probarActualizacion = (): void => {
    void import("./update-modal").then(({ openUpdateModal }) => {
      const currentVersion =
        document.querySelector(".app-version-badge")?.textContent?.trim().replace(/^v/i, "") || "1.0.0";
      const handle = openUpdateModal({
        version: "9.9.9",
        currentVersion,
        changelog:
          "Prueba de actualización desde el panel DEV.\n• Nueva pantalla de carga\n• Avisos internos y externos\n• Mejoras de rendimiento y correcciones",
        onInstall: () => {
          const total = 24 * 1024 * 1024;
          let downloaded = 0;
          const timer = window.setInterval(() => {
            downloaded = Math.min(total, downloaded + total / 16);
            handle.setProgress(downloaded, total);
            if (downloaded < total) return;
            window.clearInterval(timer);
            handle.close();
            void import("./toast").then(({ showToast }) => {
              showToast({
                title: "Descarga simulada completada",
                message: "Así se verá el aviso al terminar una actualización real.",
                tone: "success",
                icon: "check",
              });
            });
          }, 220);
        },
      });
    });
  };

  const probarToast = (): void => {
    void import("./toast").then(({ showToast }) => {
      showToast({
        title: "Nueva cotización",
        message: "Notificación interna de prueba — Cliente de ejemplo — Tostador 1 kg.",
        tone: "info",
        icon: "fileText",
        durationMs: 8000,
      });
    });
  };

  const probarNotificacionNativa = (): void => {
    const respaldo = (mensaje: string): void => {
      void import("./toast").then(({ showToast }) => {
        showToast({
          title: "Notificación externa no disponible",
          message: mensaje,
          tone: "warning",
          icon: "alertCircle",
          durationMs: 8000,
        });
      });
    };

    void (async () => {
      try {
        const { isPermissionGranted, requestPermission, sendNotification } = await import(
          "@tauri-apps/plugin-notification"
        );
        let granted = await isPermissionGranted();
        if (!granted) granted = (await requestPermission()) === "granted";
        if (!granted) {
          respaldo("El sistema no otorgó permiso para mostrar notificaciones nativas.");
          return;
        }
        sendNotification({
          title: "Fica Tostadores",
          body: "Notificación externa de prueba desde el panel DEV.",
        });
      } catch {
        respaldo("Abre la app de escritorio (Tauri) para probar el aviso nativo del sistema.");
      }
    })();
  };

  /** Mismo avión y avisos que un envío real, sin mandar nada. */
  const probarCorreo = (cantidad = 1, falla = false): void => {
    void Promise.all([import("./correo-vuelo"), import("./toast")]).then(async ([{ enviarConAvion }, { showToast }]) => {
      const { ok } = await enviarConAvion(
        cantidad > 1 ? `A ${cantidad} clientes` : "cliente@ejemplo.cl",
        () => new Promise<{ ok: boolean }>((resolve) => window.setTimeout(() => resolve({ ok: !falla }), 1800)),
        cantidad,
      );
      if (ok) return;
      showToast({
        title: "Correo no enviado",
        message: "Cliente de ejemplo: error simulado.",
        tone: "error",
        durationMs: 0,
        actions: [{ label: "Reintentar", primary: true, onClick: () => probarCorreo(cantidad) }],
      });
    });
  };

  root.querySelectorAll<HTMLButtonElement>("[data-test]").forEach((button) => {
    button.addEventListener("click", () => {
      switch (button.dataset.test) {
        case "loading":
          probarCarga();
          break;
        case "update":
          probarActualizacion();
          break;
        case "toast":
          probarToast();
          break;
        case "native":
          probarNotificacionNativa();
          break;
        case "correo":
          probarCorreo();
          break;
        case "correos":
          probarCorreo(3);
          break;
        case "correo-falla":
          probarCorreo(1, true);
          break;
      }
    });
  });

  subscribeDevMode(render);
  refreshStats();
}
