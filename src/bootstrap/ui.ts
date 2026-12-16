import { initConexionesView } from "../ui/conexiones-view";
import { initGlobalContextMenu } from "../ui/global-context-menu";
import { mountIcons } from "../ui/icons";
import { initKeyboardShortcuts } from "../ui/keyboard-shortcuts";
import { initMiddleDelete } from "../ui/middle-delete";
import { initMultiSelect } from "../ui/multi-select";
import { initNuevaCotizacion } from "../ui/nueva-cotizacion";
import { initOfflineBanner } from "../ui/offline-banner";
import { initOperadorIndicator } from "../ui/operador-select-modal";
import { initOTView } from "../ui/ot-view";
import { initProductosView } from "../ui/productos-view";
import { initSidebar } from "../ui/sidebar";
import { initSolicitudesViews } from "../ui/solicitudes-view";
import { initDashboardView } from "../ui/dashboard-view";
import { initDatePickerGlobal } from "../ui/date-picker";
import { initSelectGlobal } from "../ui/select-dropdown";
import { initTheme } from "../ui/theme";
import { initClientesView } from "../ui/clientes-view";
import { isDevEnvironment } from "../lib/dev-mode";

/** Elementos de interfaz que deben existir antes de hidratar los datos. */
function setupSearchInputs(): void {
  document.addEventListener("input", (e) => {
    const target = e.target as HTMLElement | null;
    if (target?.classList.contains("search-input")) {
      const field = target.closest<HTMLElement>(".search-field");
      if (field) {
        const input = target as HTMLInputElement;
        field.classList.toggle("has-value", input.value.trim().length > 0);
      }
    }
  });

  document.addEventListener("click", (e) => {
    const target = e.target as HTMLElement | null;
    const field = target?.closest<HTMLElement>(".search-field");
    if (field) {
      const input = field.querySelector<HTMLInputElement>(".search-input");
      if (input && document.activeElement !== input) {
        input.focus();
      }
    }
  });
}

/** Tema, iconos, navegación y vistas base. */
export function initUi(): void {
  initTheme();
  mountIcons();
  setupSearchInputs();
  initDatePickerGlobal();
  initSelectGlobal();
  initSidebar();
  initConexionesView();
  initSolicitudesViews();
  initDashboardView();
}

/** Vistas e interacciones que dependen de los datos locales ya hidratados. */
export async function initUiViews(): Promise<void> {
  initNuevaCotizacion();
  initOTView();
  initClientesView();
  initProductosView();
  initGlobalContextMenu();
  initMiddleDelete();
  initMultiSelect();
  initKeyboardShortcuts();
  initOfflineBanner();
  initOperadorIndicator();

  if (isDevEnvironment()) {
    const { initDevTools } = await import("../ui/dev-tools");
    initDevTools();
  }
}
