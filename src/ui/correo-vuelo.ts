import "./correo-vuelo.css";
import { renderIcon } from "./icons";

/** Lo mínimo que se ve «Enviando…», para que no parpadee si responde al tiro. */
const MINIMO_ENVIANDO_MS = 700;
/** Despegue más un momento para leer a quién se envió. */
const ENVIADO_MS = 2800;
/** Caída más un momento para ver la cruz. */
const FALLIDO_MS = 1900;

type Fase = "enviando" | "enviado" | "fallido";

const esperar = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

let capa: HTMLElement | null = null;
let secuencia = 0;
let enviando = false;

/** Al caer no lleva texto: el aviso ya dice que no salió, por qué y qué hacer. */
function titulo(fase: Fase, cantidad: number): string {
  const varios = cantidad > 1;
  if (fase === "enviando") return varios ? `Enviando ${cantidad} correos…` : "Enviando correo…";
  if (fase === "enviado") return varios ? "Correos enviados" : "Correo enviado";
  return "";
}

function dibujar(fase: Fase, destino: string, cantidad: number): void {
  if (!capa) {
    capa = document.createElement("div");
    capa.className = "correo-vuelo";
    capa.setAttribute("role", "status");
    document.body.append(capa);
  }

  let escena = capa.querySelector<HTMLElement>(".correo-vuelo__escena");
  if (!escena || fase === "enviando") {
    // Dos capas con ritmos distintos (x, y): juntas dibujan una curva.
    capa.innerHTML = `
      <div class="correo-vuelo__escena">
        <span class="correo-vuelo__pista" aria-hidden="true">
          <span class="correo-vuelo__x"><span class="correo-vuelo__y">
            <svg class="correo-vuelo__avion" viewBox="0 0 64 64" width="64" height="64">
              <g class="correo-vuelo__estela"><path d="M20 46 8 58M13 41 4 50M27 53l-9 9" /></g>
              <path class="correo-vuelo__ala" d="M60 5 4 27l19 10z" />
              <path class="correo-vuelo__pliegue" d="M60 5 23 37l2 17 8-11z" />
              <path class="correo-vuelo__cuerpo" d="M60 5 28 40l20 13z" />
            </svg>
          </span></span>
        </span>
        <span class="correo-vuelo__titulo"></span>
        <span class="correo-vuelo__destino"></span>
      </div>`;
    escena = capa.querySelector<HTMLElement>(".correo-vuelo__escena")!;
  }

  escena.className = `correo-vuelo__escena correo-vuelo__escena--${fase}`;
  escena.querySelector(".correo-vuelo__titulo")!.textContent = titulo(fase, cantidad);
  escena.querySelector(".correo-vuelo__destino")!.textContent = fase === "fallido" ? "" : destino;
  if (fase !== "enviando") {
    const marca =
      fase === "enviado"
        ? `<span class="correo-vuelo__visto">${renderIcon("check", { size: 40 })}</span>`
        : `<span class="correo-vuelo__visto correo-vuelo__visto--error">${renderIcon("x", { size: 40 })}</span>`;
    escena.querySelector(".correo-vuelo__pista")!.insertAdjacentHTML("beforeend", marca);
  }
}

/**
 * Envía un correo mostrando el avión de papel. Solo despega cuando el envío se
 * confirma. Si falla (lanza, o responde `ok: false`) se cae y quien llama
 * informa el error.
 */
export async function enviarConAvion<T>(
  destino: string,
  enviar: () => Promise<T>,
  cantidad = 1,
): Promise<T> {
  // Con un correo en camino, el avión es de ese: el otro no lo interrumpe.
  if (enviando || typeof document === "undefined") return enviar();

  const id = ++secuencia;
  enviando = true;
  dibujar("enviando", destino, cantidad);

  const [resultado] = await Promise.allSettled([enviar(), esperar(MINIMO_ENVIANDO_MS)]);
  enviando = false;

  const salio =
    resultado.status === "fulfilled" && (resultado.value as { ok?: boolean } | undefined)?.ok !== false;
  dibujar(salio ? "enviado" : "fallido", destino, cantidad);
  void esperar(salio ? ENVIADO_MS : FALLIDO_MS).then(() => {
    if (id === secuencia) capa?.replaceChildren();
  });

  if (resultado.status === "rejected") throw resultado.reason;
  return resultado.value;
}
