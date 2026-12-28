import "./catalogo-editor.css";
import "./soporte-create.css";
import { animateModalIn, animateModalOut } from "./motion";
import { renderIcon } from "./icons";
import { showToast } from "./toast";
import { upsertLocalSolicitud } from "../services/solicitudes";
import { crearSolicitudSoporteApp } from "../lib/web-api";
import { navigateTo } from "./sidebar";
import { getNetworkState } from "../lib/network";
import { enqueueOp } from "../lib/offline-queue";
import { isValidEmail } from "../lib/email-format";
import { showConfirmDialog } from "./confirm-dialog";
import { trapFocus } from "./focus-trap";

const CATEGORIAS = [
  { id: "falla_operativa", label: "Falla / dejó de funcionar" },
  { id: "mantenimiento", label: "Mantenimiento preventivo" },
  { id: "repuestos", label: "Repuestos" },
  { id: "instalacion", label: "Instalación o puesta en marcha" },
  { id: "otro", label: "Otro" },
];

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char,
  );
}

/** Formulario para crear una solicitud de soporte técnico desde APPv2. */
export function openSoporteCreateModal(): void {
  const idempotencyKey = crypto.randomUUID();
  let dirty = false;
  const overlay = document.createElement("div");
  overlay.className = "precio-dialog catalogo-editor soporte-create";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Nueva solicitud de soporte técnico");

  overlay.innerHTML = `
    <div class="precio-dialog__panel">
      <header class="precio-dialog__header">
        <div class="precio-dialog__head">
          <h3 class="precio-dialog__title">Nueva solicitud de soporte</h3>
          <p class="precio-dialog__product">Registra el problema del equipo. Quedará en Soporte técnico.</p>
        </div>
        <button type="button" class="app-close-btn precio-dialog__close" data-close aria-label="Cerrar" title="Cerrar">
          ${renderIcon("x", { size: 18 })}
        </button>
      </header>

      <div class="precio-dialog__body soporte-create__body">
        <div class="soporte-create__grid">
          <label class="soporte-create__field">
            <span class="soporte-create__label">Nombre o razón social *</span>
            <input class="editar-producto__input" type="text" data-field="name" placeholder="Ej. Juan Pérez" maxlength="120" autocomplete="off" />
          </label>

          <label class="soporte-create__field">
            <span class="soporte-create__label">Teléfono *</span>
            <input class="editar-producto__input" type="tel" data-field="phone" placeholder="+56 9 1234 5678" maxlength="32" autocomplete="off" />
          </label>

          <label class="soporte-create__field">
            <span class="soporte-create__label">E-mail</span>
            <input class="editar-producto__input" type="email" data-field="email" placeholder="cliente@correo.cl" maxlength="200" autocomplete="off" spellcheck="false" />
          </label>

          <label class="soporte-create__field">
            <span class="soporte-create__label">Equipo / modelo *</span>
            <input class="editar-producto__input" type="text" data-field="equipmentModel" placeholder="Ej. TLC-5" maxlength="200" autocomplete="off" />
          </label>

          <label class="soporte-create__field">
            <span class="soporte-create__label">Tipo de solicitud *</span>
            <select class="form-input" data-field="issueCategory">
              ${CATEGORIAS.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.label)}</option>`).join("")}
            </select>
          </label>

          <label class="soporte-create__field">
            <span class="soporte-create__label">Ubicación del equipo</span>
            <input class="editar-producto__input" type="text" data-field="equipmentLocation" placeholder="Ciudad, comuna o dirección" maxlength="300" autocomplete="off" />
          </label>

          <label class="soporte-create__field soporte-create__field--wide">
            <span class="soporte-create__label">Descripción del problema *</span>
            <textarea class="form-input soporte-create__textarea" data-field="issueDescription" rows="4" maxlength="2000" placeholder="Describe qué ocurre, desde cuándo y qué se ha revisado…"></textarea>
          </label>
        </div>
      </div>

      <footer class="precio-dialog__footer">
        <button type="button" class="btn btn--secondary" data-close>Cancelar</button>
        <button type="button" class="btn btn--primary" data-submit>
          ${renderIcon("check", { size: 16 })} Crear solicitud
        </button>
      </footer>
    </div>
  `;

  let releaseTrap: (() => void) | null = null;
  const close = (): void => {
    releaseTrap?.();
    releaseTrap = null;
    void animateModalOut(overlay, ".precio-dialog__panel").then(() => overlay.remove());
    document.removeEventListener("keydown", onKey);
  };

  const solicitarCerrar = async (): Promise<void> => {
    if (!dirty) {
      close();
      return;
    }

    const confirmado = await showConfirmDialog({
      title: "¿Salir sin guardar?",
      layout: "compact",
      message:
        "La solicitud tiene datos sin guardar. Si sales ahora, perderás lo que has escrito.",
      confirmText: "Descartar",
      cancelText: "Seguir editando",
      tone: "danger",
    });

    if (confirmado) close();
  };

  const onKey = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      void solicitarCerrar();
    }
  };

  overlay.querySelectorAll("[data-close]").forEach((btn) =>
    btn.addEventListener("click", () => void solicitarCerrar()),
  );
  overlay.addEventListener("input", () => {
    dirty = true;
  });
  overlay.addEventListener("change", () => {
    dirty = true;
  });
  document.addEventListener("keydown", onKey);

  let backdrop = false;
  overlay.addEventListener("pointerdown", (event) => {
    backdrop = event.target === overlay;
  });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay && backdrop) void solicitarCerrar();
  });

  const field = (name: string): string =>
    overlay.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      `[data-field="${name}"]`,
    )?.value.trim() ?? "";

  const submitBtn = overlay.querySelector<HTMLButtonElement>("[data-submit]");

  const submit = async (): Promise<void> => {
    const name = field("name");
    const phone = field("phone");
    const email = field("email");
    const equipmentModel = field("equipmentModel");
    const issueDescription = field("issueDescription");
    const issueCategory = field("issueCategory") || "otro";
    const equipmentLocation = field("equipmentLocation") || null;

    if (!name || !phone || !equipmentModel || !issueDescription) {
      showToast({
        title: "Faltan datos",
        message: "Completa nombre, teléfono, equipo y descripción del problema.",
        tone: "warning",
      });
      return;
    }

    if (phone.replace(/\D/g, "").length < 8) {
      overlay.querySelector<HTMLInputElement>('[data-field="phone"]')?.focus();
      showToast({
        title: "Teléfono inválido",
        message: "Ingresa un teléfono de contacto válido.",
        tone: "warning",
      });
      return;
    }

    if (email && !isValidEmail(email)) {
      overlay.querySelector<HTMLInputElement>('[data-field="email"]')?.focus();
      showToast({
        title: "Correo inválido",
        message: "Revisa el correo del cliente (ejemplo: nombre@dominio.cl).",
        tone: "warning",
      });
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Creando…";
    }

    const payload = {
      name,
      phone,
      email: email || null,
      equipmentModel,
      issueCategory,
      issueDescription,
      equipmentLocation,
      idempotencyKey,
    };
    const tempId = `SOP-LOCAL-${Date.now()}`;

    const finalizar = (id: string, message: string, queued: boolean): void => {
      upsertLocalSolicitud({
        id,
        source: "app",
        clientName: name,
        clientPhone: phone,
        clientEmail: email || null,
        equipmentModel,
        issueCategory,
        issueDescription,
        equipmentLocation,
        estado: "abierta",
        createdAt: new Date().toISOString(),
        ...(queued ? { pendienteSync: true } : {}),
      });
      close();
      showToast({
        title: queued ? "Solicitud guardada sin conexión" : "Solicitud creada",
        message,
        tone: queued ? "info" : "success",
        icon: queued ? "information" : "check",
      });
      navigateTo("soporte");
    };

    if (getNetworkState() === "offline") {
      await enqueueOp("crear_soporte", { ...payload, localId: tempId });
      finalizar(
        tempId,
        "Se enviará automáticamente cuando se recupere la conexión.",
        true,
      );
      return;
    }

    const result = await crearSolicitudSoporteApp(payload);

    if (!result.ok && result.status === null) {
      await enqueueOp("crear_soporte", { ...payload, localId: tempId });
      finalizar(
        tempId,
        "La web no respondió; la solicitud se enviará al reconectar.",
        true,
      );
      return;
    }

    if (!result.ok) {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = `${renderIcon("check", { size: 16 })} Crear solicitud`;
      }
      showToast({
        title: "No se pudo crear la solicitud",
        message: result.error ?? "Revisa los datos e inténtalo de nuevo.",
        tone: "error",
      });
      return;
    }

    finalizar(
      result.data?.id ?? crypto.randomUUID(),
      "Quedó registrada en Soporte técnico · Creadas en la app.",
      false,
    );
  };

  submitBtn?.addEventListener("click", () => void submit());

  document.body.appendChild(overlay);
  releaseTrap = trapFocus(overlay);
  animateModalIn(overlay, ".precio-dialog__panel");
  setTimeout(() => {
    overlay.querySelector<HTMLInputElement>('[data-field="name"]')?.focus();
  }, 80);
}
