// Vigila la web y, si está caída, relanza o hace rollback automático en Vercel
// al último despliegue sano anterior. Lo ejecuta vigilar-web.yml.
import { pathToFileURL } from "node:url";

const HOST = process.env.WEB_HOST || "ficatostadores.vercel.app";
const PING = process.env.PING_URL || `https://${HOST}/api/electron/ping`;
const HOME = process.env.HOME_URL || `https://${HOST}/`;
const API = process.env.VERCEL_API || "https://api.vercel.com";
const PAUSA_MS = Number(process.env.PAUSA_MS || 45_000);
const TOKEN = process.env.VERCEL_TOKEN;
const ALERT_WEBHOOK_URL = process.env.ALERT_WEBHOOK_URL || "";

export const FALLOS = 4; // seguidos, unos 2 minutos: descarta cortes breves
export const ESPERA_MS = 25 * 60_000; // tiempo para que un deploy termine y se note
export const VENTANA_DEPLOY_RECIENTE_MS = 2 * 60 * 60_000; // 2 horas tras publicar
export const MAXIMO_POR_DIA = 3; // si no se arregla con esto, el problema es otro

/** Caída = no responde, error interno o ruta perdida. Un 401 o 429 no lo es. */
export function esCaidaStatus(status) {
  return status === 404 || status >= 500;
}

async function comprobarUrl(url, etiqueta) {
  try {
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    console.log(`${etiqueta}: ${res.status}`);
    return esCaidaStatus(res.status);
  } catch (error) {
    console.log(`${etiqueta}: sin respuesta (${error.name})`);
    return true;
  }
}

async function caida() {
  const [pingCaido, homeCaido] = await Promise.all([
    comprobarUrl(PING, "Ping API"),
    comprobarUrl(HOME, "Inicio web"),
  ]);
  return pingCaido || homeCaido;
}

/**
 * Decide qué acción tomar cuando la web está caída:
 * - "esperar": hay un deploy en curso o demasiado reciente.
 * - "abortar": ya se agotó el límite diario de rescates.
 * - "rollback": el deploy actual es reciente (< 2h) o ya falló un redeploy previo
 *   y existe una versión anterior READY distinta.
 * - "redeploy": relanza la misma versión (corte transitorio de runtime).
 */
export function elegirAccionRescate({
  deploy,
  deployments,
  ahora = Date.now(),
  esperaMs = ESPERA_MS,
  maximoPorDia = MAXIMO_POR_DIA,
  ventanaRecienteMs = VENTANA_DEPLOY_RECIENTE_MS,
}) {
  const enCurso = deployments.some((d) =>
    ["BUILDING", "INITIALIZING", "QUEUED"].includes(d.state),
  );
  if (enCurso || deployments.some((d) => ahora - d.created < esperaMs)) {
    return {
      accion: "esperar",
      motivo: "Hay una publicación en curso o recién hecha: se espera a la próxima revisión.",
    };
  }

  const rescates24h = deployments.filter(
    (d) => d.meta?.rescate === "1" && ahora - d.created < 24 * 60 * 60_000,
  ).length;
  if (rescates24h >= maximoPorDia) {
    return {
      accion: "abortar",
      motivo: `Ya se intentó rescatar ${maximoPorDia} veces en 24 horas y sigue caída. Revisa Vercel.`,
    };
  }

  const commitActual = deploy.meta?.githubCommitSha || null;
  const ordenados = [...deployments].sort((a, b) => (b.created || 0) - (a.created || 0));
  const anteriorSano = ordenados.find((d) => {
    const id = d.uid || d.id;
    if (!id || id === deploy.id) return false;
    if (d.state !== "READY") return false;
    if (d.meta?.rescate === "1" && d.meta?.action !== "rollback") return false;
    if (commitActual && d.meta?.githubCommitSha && d.meta.githubCommitSha === commitActual) {
      return false;
    }
    return true;
  });

  const creadoActual =
    typeof deploy.createdAt === "number"
      ? deploy.createdAt
      : typeof deploy.created === "number"
        ? deploy.created
        : null;
  const esDeployReciente =
    creadoActual !== null && ahora - creadoActual < ventanaRecienteMs;
  const yaSeRelanzo = deploy.meta?.rescate === "1";

  if (anteriorSano && (esDeployReciente || yaSeRelanzo)) {
    const targetId = anteriorSano.uid || anteriorSano.id;
    return {
      accion: "rollback",
      targetId,
      motivo: yaSeRelanzo
        ? `El redeploy anterior no recuperó la web; se hace rollback a ${targetId}.`
        : `El despliegue actual (${deploy.id}) es reciente y falló; se hace rollback a ${targetId}.`,
    };
  }

  return {
    accion: "redeploy",
    targetId: deploy.id,
    motivo: `Se relanza la versión actual (${deploy.id}) para recuperar la web.`,
  };
}

async function notificarWebhook(evento, detalle) {
  if (!ALERT_WEBHOOK_URL) return;
  try {
    await fetch(ALERT_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: `[Fica Vigilar Web] ${evento}: ${detalle}`,
        host: HOST,
        evento,
        detalle,
        timestamp: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    console.warn(`No se pudo enviar alerta webhook: ${error.message}`);
  }
}

async function vercel(ruta, consulta = {}, cuerpo) {
  const res = await fetch(`${API}${ruta}?${new URLSearchParams(consulta)}`, {
    method: cuerpo ? "POST" : "GET",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: cuerpo && JSON.stringify(cuerpo),
    signal: AbortSignal.timeout(20_000),
  });
  const datos = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw Object.assign(
      new Error(`Vercel ${res.status}: ${datos.error?.message ?? "sin detalle"}`),
      { status: res.status },
    );
  }
  return datos;
}

/** Equipo y deploy que hoy atiende el dominio. */
async function enLinea() {
  const { teams } = await vercel("/v2/teams", { limit: 50 });
  for (const { id: teamId } of teams) {
    try {
      return { teamId, deploy: await vercel(`/v13/deployments/${HOST}`, { teamId }) };
    } catch (error) {
      if (error.status !== 403 && error.status !== 404) throw error;
    }
  }
  throw new Error(`La clave de Vercel no tiene acceso a ${HOST}.`);
}

export async function vigilar() {
  if (!TOKEN) throw new Error("Falta el secreto VERCEL_TOKEN.");

  if (process.env.SOLO_COMPROBAR === "true") {
    const { deploy } = await enLinea();
    console.log(`Clave correcta. En línea: ${deploy.id} (${deploy.readyState}). No se publicó nada.`);
    return;
  }

  for (let i = 0; i < FALLOS; i += 1) {
    if (i > 0) await new Promise((listo) => setTimeout(listo, PAUSA_MS));
    if (!(await caida())) return;
  }

  const { teamId, deploy } = await enLinea();
  if (deploy.target !== "production") throw new Error("El dominio no apunta a producción.");

  const ahora = Date.now();
  const { deployments } = await vercel("/v6/deployments", {
    teamId,
    projectId: deploy.projectId,
    target: "production",
    since: ahora - 7 * 24 * 60 * 60_000,
    limit: 50,
  });

  const decision = elegirAccionRescate({ deploy, deployments, ahora });

  if (decision.accion === "esperar") {
    console.log(decision.motivo);
    return;
  }

  if (decision.accion === "abortar") {
    await notificarWebhook("FALLO_CRITICO", decision.motivo);
    throw new Error(decision.motivo);
  }

  const meta =
    decision.accion === "rollback"
      ? { action: "rollback", rescate: "1", rollback_from: deploy.id }
      : { action: "redeploy", rescate: "1" };

  const nuevo = await vercel(
    "/v13/deployments",
    { forceNew: 1, teamId },
    {
      deploymentId: decision.targetId,
      name: deploy.name,
      target: "production",
      meta,
    },
  );
  console.log(`${decision.motivo} Nuevo deploy: ${nuevo.id}`);
  await notificarWebhook(
    decision.accion === "rollback" ? "ROLLBACK_AUTOMATICO" : "REDEPLOY_AUTOMATICO",
    `${decision.motivo} Nuevo deploy: ${nuevo.id}`,
  );
}

const isDirectRun =
  typeof process !== "undefined" &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  vigilar().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
