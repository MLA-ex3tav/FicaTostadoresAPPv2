import { closeOtEditorModal, isOtEditorDirty, requestCloseOtEditor } from "../ui/ot-editor-modal";
import { getLastView, navigateTo, onNavigate, setBeforeNavigate } from "../ui/sidebar";
import { runAjustes } from "../ui/ajustes-view";
import { runCatalogos } from "../ui/catalogos-view";
import { refreshSolicitudes } from "../services/solicitudes";

/**
 * Conecta la navegación con las vistas: cierra modales abiertos, refresca la
 * sección que lo necesita y reabre la última sección visitada.
 */
export function initNavigation(): void {
  setBeforeNavigate(async () => {
    if (!isOtEditorDirty()) return true;
    return requestCloseOtEditor();
  });

  onNavigate((viewId) => {
    closeOtEditorModal();

    if (viewId === "ajustes") {
      void runAjustes();
    }

    if (viewId === "catalogos") {
      void runCatalogos();
    }

    if (
      viewId === "cotizaciones" ||
      viewId === "soporte" ||
      viewId === "ot" ||
      viewId === "dashboard"
    ) {
      void refreshSolicitudes({ silent: true, skipIfFreshMs: 60_000 });
    }
  });

  navigateTo(getLastView(), { force: true });
}
