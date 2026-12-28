// Vigila la web y, si está caída, vuelve a publicar en Vercel la misma versión
// que está en línea (como `vercel redeploy`). Lo ejecuta vigilar-web.yml.
const HOST = process.env.WEB_HOST || "ficatostadores.vercel.app";
const PING = process.env.PING_URL || `https://${HOST}/api/electron/ping`;
const API = process.env.VERCEL_API || "https://api.vercel.com";
const PAUSA_MS = Number(process.env.PAUSA_MS || 45_000);
const TOKEN = process.env.VERCEL_TOKEN;

const FALLOS = 4; // seguidos, unos 2 minutos: descarta cortes breves
const ESPERA_MS = 25 * 60_000; // tiempo para que un deploy termine y se note
const MAXIMO_POR_DIA = 3; // si no se arregla con esto, el problema es otro

/** Caída = no responde, error interno o API perdida. Un 401 o 429 no lo es. */
async function caida() {
  try {
    const res = await fetch(PING, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    console.log(`Ping: ${res.status}`);
    return res.status === 404 || res.status >= 500;
  } catch (error) {
    console.log(`Ping: sin respuesta (${error.name})`);
    return true;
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
    throw Object.assign(new Error(`Vercel ${res.status}: ${datos.error?.message ?? "sin detalle"}`), { status: res.status });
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

async function vigilar() {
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
    since: ahora - 24 * 60 * 60_000,
    limit: 50,
  });
  const enCurso = deployments.some((d) => ["BUILDING", "INITIALIZING", "QUEUED"].includes(d.state));
  if (enCurso || deployments.some((d) => ahora - d.created < ESPERA_MS)) {
    console.log("Hay una publicación en curso o recién hecha: se espera a la próxima revisión.");
    return;
  }
  if (deployments.filter((d) => d.meta?.rescate === "1").length >= MAXIMO_POR_DIA) {
    throw new Error(`Ya se relanzó ${MAXIMO_POR_DIA} veces en 24 horas y sigue caída. Revisa Vercel.`);
  }

  const nuevo = await vercel("/v13/deployments", { forceNew: 1, teamId }, {
    deploymentId: deploy.id,
    name: deploy.name,
    target: "production",
    meta: { action: "redeploy", rescate: "1" },
  });
  console.log(`Web relanzada: ${nuevo.id}`);
}

vigilar().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
