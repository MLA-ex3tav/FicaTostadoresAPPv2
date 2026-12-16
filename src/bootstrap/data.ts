import { hydrateCatalogoSnapshot } from "../services/catalog";
import { hydrateSolicitudesSnapshot } from "../services/solicitudes";

/**
 * Carga la copia local antes de montar las vistas interactivas: así la UI
 * muestra datos desde el primer render aunque la web/Firebase no responda.
 */
export async function hydrateLocalData(): Promise<void> {
  await Promise.allSettled([
    hydrateSolicitudesSnapshot(),
    hydrateCatalogoSnapshot(),
  ]);
}
